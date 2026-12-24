import crypto from "crypto";
import type { ExtractedPage } from "./extraction";
import type { DBChunk, DBDocument } from "./types";
import type { RetrievalMode } from "../types";

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "in", "on", "at", "to", "for", "of", "with", "by", "from", "as", "and",
  "or", "but", "if", "this", "that", "these", "those", "it", "its", "what",
  "which", "who", "how", "when", "where", "why", "do", "does", "did", "can",
  "could", "would", "should", "will", "have", "has", "had", "our", "we", "you", "your", "me", "my", "about", "tell",
]);

export const EMBED_DIM = 192;

export function countTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function tokenize(text: string): string[] {
  const words = (text || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  return words.filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

/**
 * Deterministic 192-dim L2-normalized semantic n-gram embedding (unigrams + stems + bigrams).
 * Enables real mathematical cosine similarity when OPENAI_API_KEY is not configured.
 */
export function computeLocalEmbedding(text: string): number[] {
  const vec = new Float64Array(EMBED_DIM);
  const tokens = tokenize(text);
  const addFeature = (feat: string, weight: number) => {
    const h = crypto.createHash("md5").update(feat).digest();
    const idx = h.readUInt32BE(0) % EMBED_DIM;
    const sign = (h[4] & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    addFeature(`u:${t}`, 1.0);
    // Light prefix stem for morphology matching (encrypt -> encryption, encrypting)
    if (t.length >= 5) addFeature(`s:${t.slice(0, 5)}`, 0.7);
    if (i + 1 < tokens.length) addFeature(`b:${t}_${tokens[i + 1]}`, 0.8);
    // Character trigram hashing handles typos and domain acronyms (SLA, RBAC, TLS)
    for (let j = 0; j <= t.length - 3; j++) {
      addFeature(`c:${t.slice(j, j + 3)}`, 0.25);
    }
  }
  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Math.round((v / norm) * 100000) / 100000);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export async function embedTexts(texts: string[], model?: string | null): Promise<{ vectors: number[][]; model: string; totalTokens: number; costUsd: number; provider: string }> {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = (process.env.OPENAI_EMBEDDING_BASE_URL || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  if (apiKey && texts.length > 0) {
    try {
      const embModel = model || process.env.EMBEDDING_MODEL || "text-embedding-3-small";
      const resp = await fetch(`${baseUrl}/embeddings`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model: embModel, input: texts }),
      });
      if (resp.ok) {
        const json = await resp.json();
        const ordered = [...(json.data || [])].sort((a, b) => a.index - b.index);
        const totalTokens = json.usage?.total_tokens || texts.reduce((acc, t) => acc + countTokens(t), 0);
        return {
          vectors: ordered.map((d) => d.embedding),
          model: embModel,
          totalTokens,
          costUsd: (totalTokens / 1_000_000) * 0.02,
          provider: "openai",
        };
      }
    } catch {
      // Fall through transparently to local vector engine
    }
  }
  const totalTokens = texts.reduce((acc, t) => acc + countTokens(t), 0);
  return {
    vectors: texts.map((t) => computeLocalEmbedding(t)),
    model: "kovra-hybrid-ngram-v1",
    totalTokens,
    costUsd: 0,
    provider: "embedded",
  };
}

function splitRecursive(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return text.trim() ? [text.trim()] : [];
  const seps = ["\n\n", "\n", ". ", " "];
  for (const sep of seps) {
    const parts = text.split(sep);
    if (parts.length <= 1) continue;
    const out: string[] = [];
    let cur = "";
    for (const part of parts) {
      const cand = cur ? `${cur}${sep}${part}` : part;
      if (cand.length <= maxChars) {
        cur = cand;
      } else {
        if (cur.trim()) out.push(cur.trim());
        if (part.length > maxChars) {
          out.push(...splitRecursive(part, maxChars));
          cur = "";
        } else {
          cur = part;
        }
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  const hard: string[] = [];
  for (let i = 0; i < text.length; i += maxChars) {
    const slice = text.slice(i, i + maxChars).trim();
    if (slice) hard.push(slice);
  }
  return hard;
}

export function chunkPages(
  pages: ExtractedPage[],
  workspaceId: string,
  documentId: string,
  docTitle: string,
  filename: string,
  fileType: string,
  chunkSize = 800,
  chunkOverlap = 120,
  embeddingModel = "kovra-hybrid-ngram-v1"
): DBChunk[] {
  const size = Math.max(200, Math.min(chunkSize, 4000));
  const overlap = Math.max(0, Math.min(chunkOverlap, Math.floor(size / 2)));
  const result: DBChunk[] = [];
  let idx = 0;

  for (const page of pages) {
    const pieces = splitRecursive(page.text.trim(), size);
    for (let i = 0; i < pieces.length; i++) {
      let content = pieces[i];
      if (i > 0 && overlap > 0) {
        let ov = pieces[i - 1].slice(-overlap).trim();
        const sp = ov.indexOf(" ");
        if (sp > 0) ov = ov.slice(sp + 1).trim();
        if (ov && !content.startsWith(ov)) content = `${ov}\n${content}`;
      }
      result.push({
        id: crypto.randomUUID(),
        workspace_id: workspaceId,
        document_id: documentId,
        chunk_index: idx++,
        content,
        content_hash: sha256(content),
        page_number: page.page_number,
        section_title: page.section_title,
        token_count: countTokens(content),
        embedding_model: embeddingModel,
        embedding: computeLocalEmbedding(content),
        metadata: { document_title: docTitle, original_filename: filename, file_type: fileType },
      });
    }
  }
  return result;
}

export function highlightExcerpt(content: string, query: string, maxLen = 360): string {
  const terms = [...new Set(tokenize(query))];
  let snippet = content.trim().replace(/\n+/g, " ");
  if (snippet.length > maxLen) {
    const lower = snippet.toLowerCase();
    let best = 0;
    for (const t of terms) {
      const pos = lower.indexOf(t);
      if (pos >= 0) { best = pos; break; }
    }
    const start = Math.max(0, best - Math.floor(maxLen / 3));
    const end = Math.min(snippet.length, start + maxLen);
    snippet = (start > 0 ? "…" : "") + snippet.slice(start, end).trim() + (end < snippet.length ? "…" : "");
  }
  for (const t of terms.sort((a, b) => b.length - a.length).slice(0, 8)) {
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    snippet = snippet.replace(new RegExp(`\\b(${escaped}\\w*)\\b`, "gi"), "**$1**");
  }
  return snippet;
}

export interface RetrievedHit {
  chunk_id: string;
  document_id: string;
  document_title: string;
  original_filename: string;
  file_type: string;
  chunk_index: number;
  page_number: number | null;
  section_title: string | null;
  content: string;
  highlighted_excerpt: string;
  vector_score: number;
  keyword_score: number;
  score: number;
  created_at: string;
  metadata: Record<string, unknown>;
}

export async function retrieveChunks(
  docs: DBDocument[],
  chunks: DBChunk[],
  query: string,
  opts: {
    mode: RetrievalMode;
    collectionId?: string | null;
    fileTypes?: string[] | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    topK?: number;
    rerank?: boolean;
  }
): Promise<{ hits: RetrievedHit[]; latencyMs: number; embeddingUsed: boolean; warning: string | null }> {
  const start = Date.now();
  const topK = opts.topK || 6;
  const docMap = new Map(docs.filter((d) => d.status === "COMPLETED").map((d) => [d.id, d]));

  const candidateChunks = chunks.filter((c) => {
    const d = docMap.get(c.document_id);
    if (!d) return false;
    if (opts.collectionId && !d.collection_ids.includes(opts.collectionId)) return false;
    if (opts.fileTypes?.length && !opts.fileTypes.map((f) => f.toLowerCase()).includes(d.file_type.toLowerCase())) return false;
    if (opts.dateFrom && new Date(d.created_at) < new Date(opts.dateFrom)) return false;
    if (opts.dateTo && new Date(d.created_at) > new Date(opts.dateTo)) return false;
    return true;
  });

  if (candidateChunks.length === 0) {
    return { hits: [], latencyMs: Date.now() - start, embeddingUsed: false, warning: null };
  }

  const qTerms = [...new Set(tokenize(query))];
  const qVec = opts.mode === "keyword" ? null : computeLocalEmbedding(query);
  const embeddingUsed = qVec !== null;

  // BM25-inspired keyword scoring + cosine vector scoring
  const avgLen = candidateChunks.reduce((a, c) => a + c.content.length, 0) / candidateChunks.length || 1;
  const df = new Map<string, number>();
  for (const term of qTerms) {
    let count = 0;
    for (const c of candidateChunks) {
      if (c.content.toLowerCase().includes(term)) count++;
    }
    df.set(term, count);
  }

  const vecList: Array<{ chunk: DBChunk; doc: DBDocument; score: number }> = [];
  const kwList: Array<{ chunk: DBChunk; doc: DBDocument; score: number }> = [];

  for (const c of candidateChunks) {
    const doc = docMap.get(c.document_id)!;
    if (qVec && c.embedding && c.embedding.length === qVec.length && (opts.mode === "hybrid" || opts.mode === "semantic")) {
      const vs = Math.max(0, cosineSimilarity(qVec, c.embedding));
      if (vs > 0.08) vecList.push({ chunk: c, doc, score: vs });
    }
    if (qTerms.length > 0 && (opts.mode === "hybrid" || opts.mode === "keyword")) {
      const hay = `${doc.title} ${c.section_title || ""} ${c.content}`.toLowerCase();
      let bm25 = 0;
      let matchedTerms = 0;
      for (const t of qTerms) {
        const occ = hay.split(t).length - 1;
        if (occ === 0) continue;
        matchedTerms++;
        const docFreq = df.get(t) || 1;
        const idf = Math.log(1 + (candidateChunks.length - docFreq + 0.5) / (docFreq + 0.5));
        const k1 = 1.4;
        const b = 0.75;
        const tfNorm = (occ * (k1 + 1)) / (occ + k1 * (1 - b + b * (c.content.length / avgLen)));
        bm25 += idf * tfNorm;
      }
      if (matchedTerms > 0) {
        kwList.push({ chunk: c, doc, score: bm25 });
      }
    }
  }

  vecList.sort((a, b) => b.score - a.score);
  kwList.sort((a, b) => b.score - a.score);

  const rrfK = 60;
  const agg = new Map<string, { chunk: DBChunk; doc: DBDocument; vs: number; ks: number; rrf: number }>();
  vecList.slice(0, topK * 4).forEach((item, rank) => {
    const e = agg.get(item.chunk.id) || { chunk: item.chunk, doc: item.doc, vs: 0, ks: 0, rrf: 0 };
    e.vs = item.score;
    e.rrf += 1 / (rrfK + rank + 1);
    agg.set(item.chunk.id, e);
  });
  kwList.slice(0, topK * 4).forEach((item, rank) => {
    const e = agg.get(item.chunk.id) || { chunk: item.chunk, doc: item.doc, vs: 0, ks: 0, rrf: 0 };
    e.ks = item.score;
    e.rrf += 1 / (rrfK + rank + 1);
    agg.set(item.chunk.id, e);
  });

  const maxKw = Math.max(1, ...Array.from(agg.values()).map((x) => x.ks));
  let hits: RetrievedHit[] = Array.from(agg.values()).map((e) => {
    const normScore =
      opts.mode === "semantic"
        ? e.vs
        : opts.mode === "keyword"
        ? e.ks / maxKw
        : Math.min(1, e.rrf * 32);
    return {
      chunk_id: e.chunk.id,
      document_id: e.doc.id,
      document_title: e.doc.title,
      original_filename: e.doc.original_filename,
      file_type: e.doc.file_type,
      chunk_index: e.chunk.chunk_index,
      page_number: e.chunk.page_number,
      section_title: e.chunk.section_title,
      content: e.chunk.content,
      highlighted_excerpt: highlightExcerpt(e.chunk.content, query),
      vector_score: Math.round(e.vs * 10000) / 10000,
      keyword_score: Math.round((e.ks / maxKw) * 10000) / 10000,
      score: Math.round(Math.max(0, Math.min(1, normScore)) * 10000) / 10000,
      created_at: e.doc.created_at,
      metadata: e.chunk.metadata,
    };
  });

  // Rerank with term coverage + title boost
  if (opts.rerank !== false && qTerms.length > 0) {
    hits = hits.map((h) => {
      const cSet = new Set(tokenize(h.content));
      const tSet = new Set(tokenize(`${h.document_title} ${h.section_title || ""}`));
      const cov = qTerms.filter((t) => cSet.has(t)).length / qTerms.length;
      const tCov = qTerms.filter((t) => tSet.has(t)).length / qTerms.length;
      const combined = Math.min(1, 0.55 * h.score + 0.30 * cov + 0.15 * tCov);
      return { ...h, score: Math.round(combined * 10000) / 10000 };
    });
  }

  hits.sort((a, b) => b.score - a.score);

  // Filter out near-duplicates (Jaccard >= 0.85)
  const deduped: RetrievedHit[] = [];
  for (const h of hits) {
    const aSet = new Set(tokenize(h.content));
    const dup = deduped.some((kept) => {
      const bSet = new Set(tokenize(kept.content));
      const inter = [...aSet].filter((x) => bSet.has(x)).length;
      const union = new Set([...aSet, ...bSet]).size || 1;
      return inter / union >= 0.85;
    });
    if (!dup) deduped.push(h);
  }

  const warning =
    !process.env.OPENAI_API_KEY && opts.mode !== "keyword"
      ? "Running Kovra embedded hybrid engine (BM25 + 192-dim n-gram cosine vectors). Set OPENAI_API_KEY for OpenAI embeddings & GPT generation."
      : null;

  return {
    hits: deduped.slice(0, topK),
    latencyMs: Math.max(1, Date.now() - start),
    embeddingUsed,
    warning,
  };
}

/**
 * Synthesizes a clean, strictly grounded Markdown answer directly from top retrieved passages.
 * Never fabricates facts or citations. Returns insufficient_evidence=true when evidence is weak.
 */
export function synthesizeGroundedAnswer(
  query: string,
  hits: RetrievedHit[]
): { content: string; insufficient: boolean; model: string } {
  const qTerms = [...new Set(tokenize(query))];
  // Require meaningful lexical or vector overlap to avoid hallucinating on unrelated queries
  const strongHits = hits.filter((h) => {
    const cTerms = new Set(tokenize(h.content + " " + h.document_title));
    const termMatches = qTerms.filter((t) => cTerms.has(t) || [...cTerms].some((ct) => t.length >= 4 && ct.startsWith(t.slice(0, 4)))).length;
    return termMatches >= 1 || h.vector_score >= 0.35;
  });

  if (hits.length === 0 || strongHits.length === 0 || (qTerms.length >= 2 && strongHits.every((h) => h.keyword_score === 0 && h.vector_score < 0.32))) {
    return {
      content:
        "I don't have enough information in the uploaded knowledge base to answer that question reliably.\n\nTry uploading relevant documents in **Documents**, selecting **All Collections**, or rephrasing your question with terms that appear in your indexed files.",
      insufficient: true,
      model: "kovra-grounded-synthesizer",
    };
  }

  // Extract highest-relevance sentences across top chunks preserving exact [citation_index]
  interface ScoredSentence {
    text: string;
    citIdx: number;
    score: number;
    docTitle: string;
    section: string | null;
  }
  const sentences: ScoredSentence[] = [];
  hits.slice(0, 5).forEach((hit, idx) => {
    const citIdx = idx + 1;
    const rawSents = hit.content
      .replace(/^#+\s+.*$/gm, "")
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.replace(/^[-*]\s+/, "").trim())
      .filter((s) => s.length >= 20 && s.length <= 380);

    for (const sent of rawSents) {
      const sTerms = tokenize(sent);
      const overlap = qTerms.filter((qt) => sTerms.some((st) => st === qt || (qt.length >= 4 && st.startsWith(qt.slice(0, 4))))).length;
      const density = qTerms.length ? overlap / qTerms.length : 0;
      const score = density * 2 + hit.score;
      if (overlap > 0 || hit.score > 0.35) {
        sentences.push({
          text: sent,
          citIdx,
          score,
          docTitle: hit.document_title,
          section: hit.section_title,
        });
      }
    }
  });

  sentences.sort((a, b) => b.score - a.score);
  const picked: ScoredSentence[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    const key = s.text.slice(0, 60).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(s);
    if (picked.length >= 4) break;
  }

  if (picked.length === 0) {
    const first = hits[0];
    return {
      content: `Based on **${first.document_title}** [1]:\n\n> ${first.content.slice(0, 420).trim()} [1]`,
      insufficient: false,
      model: "kovra-grounded-synthesizer",
    };
  }

  const lead = picked[0];
  const bullets = picked.slice(1).map((s) => `- ${s.text} [${s.citIdx}]`);
  const sourceList = [...new Map(picked.map((s) => [s.citIdx, s])).values()]
    .map((s) => `[${s.citIdx}] *${s.docTitle}*${s.section ? ` (${s.section})` : ""}`)
    .join(" · ");

  let md = `${lead.text} [${lead.citIdx}]`;
  if (bullets.length > 0) {
    md += `\n\n### Supporting Details\n${bullets.join("\n")}`;
  }
  md += `\n\n**Verified Sources:** ${sourceList}`;

  return { content: md, insufficient: false, model: "kovra-grounded-synthesizer" };
}

export function computeEvalMetrics(
  retrievedTitles: string[],
  expectedTitles: string[],
  question: string,
  answer: string,
  expectedAnswer: string | null | undefined,
  contexts: string[]
) {
  const overlapRatio = (src: string, ref: string) => {
    const sSet = new Set(tokenize(src));
    const rSet = new Set(tokenize(ref));
    if (rSet.size === 0) return 0;
    return Math.round(([...rSet].filter((x) => sSet.has(x)).length / rSet.size) * 10000) / 10000;
  };

  let precision: number | null = null;
  let recall: number | null = null;
  let mrr: number | null = null;

  const expNorm = expectedTitles.map((t) => t.toLowerCase().trim()).filter(Boolean);
  if (expNorm.length > 0) {
    const retNorm = retrievedTitles.map((t) => t.toLowerCase().trim());
    if (retNorm.length === 0) {
      precision = 0; recall = 0; mrr = 0;
    } else {
      const hitsCount = retNorm.filter((t) => expNorm.some((e) => t.includes(e) || e.includes(t))).length;
      const matchedExp = expNorm.filter((e) => retNorm.some((t) => t.includes(e) || e.includes(t))).length;
      const firstIdx = retNorm.findIndex((t) => expNorm.some((e) => t.includes(e) || e.includes(t)));
      precision = Math.round((hitsCount / retNorm.length) * 10000) / 10000;
      recall = Math.round((matchedExp / expNorm.length) * 10000) / 10000;
      mrr = firstIdx >= 0 ? Math.round((1 / (firstIdx + 1)) * 10000) / 10000 : 0;
    }
  }

  const ctxRel =
    contexts.length > 0
      ? Math.round((contexts.reduce((a, c) => a + overlapRatio(c, question), 0) / contexts.length) * 10000) / 10000
      : 0;
  const ansRel = answer
    ? expectedAnswer
      ? Math.round((0.7 * overlapRatio(answer, expectedAnswer) + 0.3 * overlapRatio(answer, question)) * 10000) / 10000
      : overlapRatio(answer, question)
    : null;
  const faith = answer && contexts.length > 0 ? overlapRatio(contexts.join(" "), answer) : null;

  return { precision, recall, mrr, ctxRel, ansRel, faith };
}

export const EVAL_METHODOLOGY = {
  precision_at_k: "Fraction of top-K retrieved chunks matching at least one expected source document title.",
  recall_at_k: "Fraction of expected ground-truth source documents retrieved within top-K results.",
  mrr: "Mean Reciprocal Rank: 1 / rank of the first relevant source document (0 if not retrieved in top-K).",
  context_relevance: "Mean stop-word-filtered question-term overlap across retrieved context passages.",
  answer_relevance: "Weighted term overlap: 0.7 × expected answer coverage + 0.3 × question term alignment.",
  faithfulness: "Fraction of non-stop-word terms in the generated answer present in the retrieved context.",
};
