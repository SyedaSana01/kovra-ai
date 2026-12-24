from __future__ import annotations

import time
from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.db.models import EvaluationItem, EvaluationResult, EvaluationRun, UsageLog
from app.services.llm import get_llm_provider
from app.services.rag import _tokenize_terms, build_rag_messages, retrieve_chunks

logger = get_logger("kovra.evaluation")


def _compute_overlap_ratio(source_text: str, reference_text: str) -> float:
    src = set(_tokenize_terms(source_text))
    ref = set(_tokenize_terms(reference_text))
    if not ref:
        return 0.0
    return round(len(src & ref) / len(ref), 4)


def compute_retrieval_metrics(
    retrieved_titles: list[str],
    expected_titles: list[str],
) -> tuple[float | None, float | None, float | None]:
    """Compute (Precision@K, Recall@K, MRR) against expected ground-truth document titles."""
    if not expected_titles:
        return None, None, None
    expected_norm = {t.lower().strip() for t in expected_titles if t.strip()}
    if not expected_norm:
        return None, None, None

    ret_norm = [t.lower().strip() for t in retrieved_titles]
    if not ret_norm:
        return 0.0, 0.0, 0.0

    relevant_hits = sum(1 for t in ret_norm if any(exp in t or t in exp for exp in expected_norm))
    matched_expected = sum(1 for exp in expected_norm if any(exp in t or t in exp for t in ret_norm))

    first_relevant_rank: int | None = None
    for rank, t in enumerate(ret_norm, start=1):
        if any(exp in t or t in exp for exp in expected_norm):
            first_relevant_rank = rank
            break
    mrr = round(1.0 / first_relevant_rank, 4) if first_relevant_rank is not None else 0.0

    precision = round(relevant_hits / len(ret_norm), 4)
    recall = round(matched_expected / len(expected_norm), 4)
    return precision, recall, mrr


def compute_faithfulness(answer: str, context_texts: list[str]) -> float:
    """Measure lexical grounding of answer claims against retrieved context passages."""
    if not answer.strip() or not context_texts:
        return 0.0
    context_joined = " ".join(context_texts)
    return _compute_overlap_ratio(context_joined, answer)


def compute_context_relevance(question: str, context_texts: list[str]) -> float:
    if not question.strip() or not context_texts:
        return 0.0
    scores = [_compute_overlap_ratio(ctx, question) for ctx in context_texts]
    return round(sum(scores) / len(scores), 4)


def compute_answer_relevance(question: str, answer: str, expected_answer: str | None) -> float:
    if not answer.strip():
        return 0.0
    if expected_answer and expected_answer.strip():
        exp_score = _compute_overlap_ratio(answer, expected_answer)
        q_score = _compute_overlap_ratio(answer, question)
        return round(0.7 * exp_score + 0.3 * q_score, 4)
    return _compute_overlap_ratio(answer, question)


EVAL_METHODOLOGY = {
    "precision_at_k": "Fraction of top-K retrieved chunks matching at least one expected source document title.",
    "recall_at_k": "Fraction of expected ground-truth source documents retrieved within top-K results.",
    "mrr": "Mean Reciprocal Rank: 1 / rank of the first relevant source document (0 if not retrieved in top-K).",
    "context_relevance": "Mean stop-word-filtered question-term overlap across retrieved context passages.",
    "answer_relevance": "Weighted term overlap: 0.7 × expected answer coverage + 0.3 × question term alignment.",
    "faithfulness": "Fraction of non-stop-word terms in the generated answer present in the retrieved context (lexical grounding proxy; pair with human review or LLM-as-judge for semantic factuality).",
}


async def execute_evaluation_run(session: AsyncSession, run_id: UUID) -> EvaluationRun:
    run = await session.get(EvaluationRun, run_id)
    if run is None:
        raise ValueError(f"Evaluation run {run_id} not found")

    run.status = "RUNNING"
    run.error_message = None
    await session.commit()

    llm = get_llm_provider()
    generate_answers = bool((run.config or {}).get("generate_answers", True))

    try:
        items = (
            await session.execute(
                select(EvaluationItem).where(EvaluationItem.dataset_id == run.dataset_id)
            )
        ).scalars().all()
        if not items:
            raise ValueError("Evaluation dataset contains no test questions.")

        precisions: list[float] = []
        recalls: list[float] = []
        mrrs: list[float] = []
        ctx_rels: list[float] = []
        ans_rels: list[float] = []
        faiths: list[float] = []
        latencies: list[int] = []
        total_tokens = 0
        total_cost = Decimal("0.000000")

        for item in items:
            t0 = time.monotonic()
            error_msg = None
            generated_answer = ""
            in_tok = 0
            out_tok = 0
            item_cost = Decimal("0.000000")

            hits, _, _, _ = await retrieve_chunks(
                session,
                run.workspace_id,
                item.question,
                mode=run.retrieval_mode,
                collection_id=run.collection_id,
                top_k=run.top_k,
                rerank=True,
            )
            retrieved_titles = [h.document_title for h in hits]
            ctx_texts = [h.content for h in hits]

            if generate_answers and llm.is_llm_configured():
                try:
                    msgs, _ = build_rag_messages(item.question, hits)
                    gen = await llm.generate(msgs, model=run.llm_model)
                    generated_answer = gen.content
                    in_tok = gen.input_tokens
                    out_tok = gen.output_tokens
                    item_cost = gen.estimated_cost_usd
                    run.llm_model = gen.model
                except Exception as exc:
                    error_msg = str(exc)[:300]
            elif generate_answers and not llm.is_llm_configured():
                error_msg = "LLM provider not configured; retrieval-only metrics computed."

            latency_ms = int((time.monotonic() - t0) * 1000)
            precision, recall, mrr = compute_retrieval_metrics(
                retrieved_titles, list(item.expected_document_titles or [])
            )
            ctx_rel = compute_context_relevance(item.question, ctx_texts)
            ans_rel = compute_answer_relevance(item.question, generated_answer, item.expected_answer) if generated_answer else None
            faith = compute_faithfulness(generated_answer, ctx_texts) if generated_answer else None

            if precision is not None:
                precisions.append(precision)
            if recall is not None:
                recalls.append(recall)
            if mrr is not None:
                mrrs.append(mrr)
            ctx_rels.append(ctx_rel)
            if ans_rel is not None:
                ans_rels.append(ans_rel)
            if faith is not None:
                faiths.append(faith)
            latencies.append(latency_ms)
            total_tokens += in_tok + out_tok
            total_cost += item_cost

            session.add(
                EvaluationResult(
                    workspace_id=run.workspace_id,
                    run_id=run.id,
                    item_id=item.id,
                    question=item.question,
                    expected_answer=item.expected_answer,
                    generated_answer=generated_answer,
                    retrieved_sources=[
                        {
                            "document_id": str(h.document_id),
                            "document_title": h.document_title,
                            "page_number": h.page_number,
                            "score": h.score,
                        }
                        for h in hits
                    ],
                    retrieval_precision=precision,
                    retrieval_recall=recall,
                    mrr=mrr,
                    context_relevance=ctx_rel,
                    answer_relevance=ans_rel,
                    faithfulness=faith,
                    latency_ms=latency_ms,
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    estimated_cost_usd=item_cost,
                    error_message=error_msg,
                )
            )

        avg = lambda vals: round(sum(vals) / len(vals), 4) if vals else None
        run.avg_precision = avg(precisions)
        run.avg_recall = avg(recalls)
        run.avg_mrr = avg(mrrs)
        run.avg_context_relevance = avg(ctx_rels)
        run.avg_answer_relevance = avg(ans_rels)
        run.avg_faithfulness = avg(faiths)
        run.avg_latency_ms = round(sum(latencies) / len(latencies), 1) if latencies else None
        run.total_tokens = total_tokens
        run.estimated_cost_usd = total_cost
        run.status = "COMPLETED"
        run.completed_at = datetime.now(timezone.utc)

        session.add(
            UsageLog(
                workspace_id=run.workspace_id,
                user_id=run.created_by,
                event_type="evaluation",
                model=run.llm_model,
                provider="openai",
                input_tokens=total_tokens,
                output_tokens=0,
                total_tokens=total_tokens,
                estimated_cost_usd=total_cost,
                latency_ms=int(sum(latencies)),
                status="success",
                metadata_={"run_id": str(run.id), "items": len(items), "mode": run.retrieval_mode},
            )
        )
        await session.commit()
        await session.refresh(run)
        return run

    except Exception as exc:
        await session.rollback()
        failed = await session.get(EvaluationRun, run_id)
        if failed:
            failed.status = "FAILED"
            failed.error_message = str(exc)[:800]
            await session.commit()
            await session.refresh(failed)
            return failed
        raise
