from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import WorkspaceContext, get_workspace_context, require_roles
from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError
from app.db.models import EvaluationDataset, EvaluationItem, EvaluationResult, EvaluationRun
from app.db.session import get_db, get_session_factory
from app.schemas.schemas import (
    EvalDatasetCreateRequest,
    EvalDatasetResponse,
    EvalItemInput,
    EvalItemResponse,
    EvalResultResponse,
    EvalRunCreateRequest,
    EvalRunResponse,
)
from app.services.evaluation import EVAL_METHODOLOGY, execute_evaluation_run

router = APIRouter(prefix="/evaluations", tags=["Evaluations"])


@router.get("/methodology")
async def get_evaluation_methodology():
    return {"metrics": EVAL_METHODOLOGY}


async def _run_eval_bg(run_id: UUID) -> None:
    factory = get_session_factory()
    async with factory() as session:
        await execute_evaluation_run(session, run_id)


@router.get("/datasets", response_model=list[EvalDatasetResponse])
async def list_datasets(
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    datasets = (
        await session.execute(
            select(EvaluationDataset)
            .where(EvaluationDataset.workspace_id == ctx.workspace.id)
            .order_by(EvaluationDataset.created_at.desc())
        )
    ).scalars().all()
    results: list[EvalDatasetResponse] = []
    for ds in datasets:
        cnt = int(
            (
                await session.execute(
                    select(func.count(EvaluationItem.id)).where(EvaluationItem.dataset_id == ds.id)
                )
            ).scalar_one()
        )
        results.append(
            EvalDatasetResponse(
                id=ds.id,
                workspace_id=ds.workspace_id,
                name=ds.name,
                description=ds.description,
                item_count=cnt,
                created_at=ds.created_at,
            )
        )
    return results


@router.post("/datasets", response_model=EvalDatasetResponse, status_code=status.HTTP_201_CREATED)
async def create_dataset(
    payload: EvalDatasetCreateRequest,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    existing = (
        await session.execute(
            select(EvaluationDataset).where(
                EvaluationDataset.workspace_id == ctx.workspace.id,
                EvaluationDataset.name == payload.name.strip(),
            )
        )
    ).scalar_one_or_none()
    if existing:
        raise ConflictError("An evaluation dataset with this name already exists")

    ds = EvaluationDataset(
        workspace_id=ctx.workspace.id,
        name=payload.name.strip(),
        description=payload.description.strip(),
        created_by=ctx.user.id,
    )
    session.add(ds)
    await session.flush()

    for item in payload.items:
        session.add(
            EvaluationItem(
                workspace_id=ctx.workspace.id,
                dataset_id=ds.id,
                question=item.question.strip(),
                expected_answer=item.expected_answer,
                expected_document_titles=item.expected_document_titles,
            )
        )
    await session.commit()
    await session.refresh(ds)

    return EvalDatasetResponse(
        id=ds.id,
        workspace_id=ds.workspace_id,
        name=ds.name,
        description=ds.description,
        item_count=len(payload.items),
        created_at=ds.created_at,
    )


@router.get("/datasets/{dataset_id}/items", response_model=list[EvalItemResponse])
async def list_dataset_items(
    dataset_id: UUID,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    ds = await session.get(EvaluationDataset, dataset_id)
    if not ds or ds.workspace_id != ctx.workspace.id:
        raise NotFoundError("Evaluation dataset not found")
    items = (
        await session.execute(
            select(EvaluationItem).where(EvaluationItem.dataset_id == dataset_id)
        )
    ).scalars().all()
    return [EvalItemResponse.model_validate(i) for i in items]


@router.post("/datasets/{dataset_id}/items", response_model=EvalItemResponse, status_code=status.HTTP_201_CREATED)
async def add_dataset_item(
    dataset_id: UUID,
    payload: EvalItemInput,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    ds = await session.get(EvaluationDataset, dataset_id)
    if not ds or ds.workspace_id != ctx.workspace.id:
        raise NotFoundError("Evaluation dataset not found")
    item = EvaluationItem(
        workspace_id=ctx.workspace.id,
        dataset_id=ds.id,
        question=payload.question.strip(),
        expected_answer=payload.expected_answer,
        expected_document_titles=payload.expected_document_titles,
    )
    session.add(item)
    await session.commit()
    await session.refresh(item)
    return EvalItemResponse.model_validate(item)


@router.get("/runs", response_model=list[EvalRunResponse])
async def list_runs(
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    runs = (
        await session.execute(
            select(EvaluationRun)
            .where(EvaluationRun.workspace_id == ctx.workspace.id)
            .order_by(EvaluationRun.created_at.desc())
            .limit(50)
        )
    ).scalars().all()
    return [EvalRunResponse.model_validate(r) for r in runs]


@router.get("/runs/{run_id}", response_model=EvalRunResponse)
async def get_run_detail(
    run_id: UUID,
    ctx: WorkspaceContext = Depends(get_workspace_context),
    session: AsyncSession = Depends(get_db),
):
    run = await session.get(EvaluationRun, run_id)
    if not run or run.workspace_id != ctx.workspace.id:
        raise NotFoundError("Evaluation run not found")
    results = (
        await session.execute(
            select(EvaluationResult).where(EvaluationResult.run_id == run_id)
        )
    ).scalars().all()
    resp = EvalRunResponse.model_validate(run)
    resp.results = [EvalResultResponse.model_validate(r) for r in results]
    return resp


@router.post("/runs", response_model=EvalRunResponse, status_code=status.HTTP_201_CREATED)
async def start_evaluation_run(
    payload: EvalRunCreateRequest,
    background_tasks: BackgroundTasks,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor"])),
    session: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    ds = await session.get(EvaluationDataset, payload.dataset_id)
    if not ds or ds.workspace_id != ctx.workspace.id:
        raise NotFoundError("Evaluation dataset not found")

    run = EvaluationRun(
        workspace_id=ctx.workspace.id,
        dataset_id=ds.id,
        collection_id=payload.collection_id,
        name=payload.name.strip(),
        status="PENDING",
        retrieval_mode=payload.retrieval_mode,
        top_k=payload.top_k,
        llm_model=ctx.workspace.default_llm_model or settings.llm_model,
        embedding_model=ctx.workspace.default_embedding_model or settings.embedding_model,
        config={"generate_answers": payload.generate_answers},
        created_by=ctx.user.id,
    )
    session.add(run)
    await session.commit()
    await session.refresh(run)

    background_tasks.add_task(_run_eval_bg, run.id)
    return EvalRunResponse.model_validate(run)
