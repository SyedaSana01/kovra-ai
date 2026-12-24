import crypto from "crypto";
import fs from "fs";
import path from "path";
import { DATA_ROOT, hashPassword } from "./auth";
import { extractDocument } from "./extraction";
import { chunkPages, computeEvalMetrics, countTokens, retrieveChunks, sha256, synthesizeGroundedAnswer } from "./rag";
import type { DBCollection, DBDocument, DBEvalItem, DBEvalResult, DBEvalRun, DBProfile, DBWorkspace, KovraDatabase } from "./types";

const DB_FILE = path.join(DATA_ROOT, "kovra_db.json");
export const FILES_DIR = path.join(DATA_ROOT, "files");

const DEMO_SECURITY_MD = `# Kovra Enterprise Security & Data Governance Handbook

## 1. Encryption & Key Management
All customer knowledge base files uploaded to Kovra AI are encrypted at rest using AES-256-GCM encryption via managed storage vaults. All network communication between clients, API gateways, workers, and PostgreSQL databases requires TLS 1.3 with automated certificate rotation every 90 days.

Workspace-level API keys and database credentials are stored exclusively inside environment secret managers and never exposed in browser bundles or structured application logs.

## 2. Multi-Tenant Workspace Isolation
Every database record belonging to a tenant carries a mandatory workspace_id foreign key. PostgreSQL Row Level Security (RLS) policies enforce strict isolation on all tables including documents, document_chunks, conversations, messages, usage_logs, and evaluation_runs.

Role-Based Access Control (RBAC) defines four explicit workspace roles:
- Owner: Full control over billing, workspace deletion, security settings, and member management.
- Admin: Manages members, invites, workspace RAG defaults, documents, and evaluations.
- Editor: Uploads, edits, reprocesses, and deletes documents; creates collections and evaluation datasets.
- Viewer: Read-only access to chat assistant, hybrid search explorer, analytics overview, and documents.

## 3. Incident Response & SLA Targets
Critical security incidents (Severity 1) involving suspected unauthorized access or data exposure must be acknowledged within 15 minutes and escalated immediately to the Security Engineering Lead. Containment measures begin within 30 minutes. Post-incident root cause analysis (RCA) reports are published to affected enterprise customers within 72 hours.

Standard API uptime SLA is 99.9% monthly, excluding scheduled maintenance windows announced at least 48 hours in advance.

## 4. Data Retention & Deletion Policy
Deleted documents are purged immediately from active vector indexes and object storage buckets. Encrypted backups rotate out permanently within 30 days. Customers may request full workspace data export in JSON and CSV formats at any time.`;

const DEMO_ENGINEERING_MD = `# Engineering Onboarding & Deployment Guide

## 1. Development Environment Setup
New engineers receive access to the GitHub repository, Staging Supabase project, and local Docker Compose configuration on Day 1. Core services run locally via docker compose up --build:
- PostgreSQL 16 with pgvector (localhost:5432)
- Redis 7 (localhost:6379)
- FastAPI Backend (localhost:8000)
- Celery Ingestion Worker
- Next.js Frontend (localhost:3000)

## 2. Pull Request & Code Review Standards
All pull requests require at least one approving review from a senior engineer, passing pytest backend tests, passing TypeScript type checks, and a clean Next.js production build. Direct pushes to main are blocked by branch protection rules.

## 3. RAG Chunking & Retrieval Standards
Our default chunking profile uses 800-character chunks with 120 characters of overlap, preserving document ID, original filename, page number, and section heading metadata. Hybrid retrieval merges pgvector cosine similarity and PostgreSQL tsvector full-text search using Reciprocal Rank Fusion (RRF, k=60).

Before shipping prompt changes or embedding model upgrades, engineers must run the baseline evaluation dataset and verify that Recall@6 remains above 0.80 and faithfulness does not regress.

## 4. On-Call Rotation
Production on-call shifts run weekly from Monday 09:00 UTC to Monday 09:00 UTC. Primary on-call engineers respond to PagerDuty alerts within 10 minutes during Severity 1 outages. Runbooks for worker queue backlogs and database connection pool saturation are located in the internal Operations collection.`;

const DEMO_POLICIES_CSV = `department,policy_name,owner,review_cycle,summary
People Operations,Remote Work Policy,VP People,Annual,Employees may work remotely up to 4 days per week with core collaboration hours between 10:00 and 15:00 local time.
People Operations,Annual Leave Allowance,HR Director,Annual,Full-time employees receive 22 paid vacation days plus 10 public holidays and 10 paid sick days per calendar year.
People Operations,Learning Stipend,L&D Lead,Annual,Each full-time engineer receives $2000 per year for conferences books certifications and technical courses.
Finance,Travel Reimbursement,Controller,Quarterly,Economy airfare and hotel stays up to $280 per night are reimbursable with itemized receipts submitted within 14 days.
IT,Hardware Refresh Cycle,IT Manager,Bi-Annual,Company laptops are replaced every 36 months or earlier if battery health drops below 70 percent.
Security,MFA Mandate,CISO,Quarterly,Phishing-resistant hardware keys or TOTP authenticator apps are mandatory for GitHub Supabase AWS and production VPN access.`;

const DEMO_EVAL_ITEMS = [
  {
    question: "What encryption standard is used for files at rest and in transit?",
    expected_answer: "Files at rest use AES-256-GCM encryption and network traffic uses TLS 1.3 with 90-day certificate rotation.",
    expected_document_titles: ["security handbook"],
  },
  {
    question: "What are the four workspace RBAC roles and what can Editors do?",
    expected_answer: "The four roles are Owner, Admin, Editor, and Viewer. Editors can upload, edit, reprocess, and delete documents.",
    expected_document_titles: ["security handbook"],
  },
  {
    question: "How quickly must Severity 1 security incidents be acknowledged and when is the RCA published?",
    expected_answer: "Severity 1 incidents must be acknowledged within 15 minutes, containment within 30 minutes, RCA within 72 hours.",
    expected_document_titles: ["security handbook"],
  },
  {
    question: "What default chunk size, overlap, and RRF constant does the RAG pipeline use?",
    expected_answer: "800-character chunks with 120-character overlap and hybrid retrieval via Reciprocal Rank Fusion with k=60.",
    expected_document_titles: ["engineering onboarding"],
  },
  {
    question: "How much is the annual learning stipend for full-time engineers?",
    expected_answer: "Each full-time engineer receives $2000 per year for conferences, books, certifications, and courses.",
    expected_document_titles: ["company policies"],
  },
  {
    question: "How many paid vacation days do full-time employees receive per year?",
    expected_answer: "22 paid vacation days plus 10 public holidays and 10 paid sick days per calendar year.",
    expected_document_titles: ["company policies"],
  },
];

export const DEMO_USER_EMAIL = "demo@kovra.ai";

const globalForDb = globalThis as unknown as { __kovraDb?: KovraDatabase; __kovraInitPromise?: Promise<KovraDatabase> };

export function saveFileBytes(storagePath: string, bytes: Buffer): void {
  const target = path.resolve(FILES_DIR, storagePath);
  if (!target.startsWith(path.resolve(FILES_DIR))) {
    throw new Error("Invalid storage path");
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
}

export function readFileBytes(storagePath: string): Buffer | null {
  const target = path.resolve(FILES_DIR, storagePath);
  if (!target.startsWith(path.resolve(FILES_DIR))) return null;
  if (!fs.existsSync(target)) return null;
  return fs.readFileSync(target);
}

export function deleteFileBytes(storagePath: string): void {
  try {
    const target = path.resolve(FILES_DIR, storagePath);
    if (target.startsWith(path.resolve(FILES_DIR)) && fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  } catch {
    // ignore cleanup failure
  }
}

export function saveDb(db: KovraDatabase): void {
  globalForDb.__kovraDb = db;
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    const tmp = `${DB_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  } catch {
    // keep in-memory copy alive even if disk is constrained
  }
}

async function seedDemoData(): Promise<KovraDatabase> {
  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString();

  const demoUserId = "00000000-0000-4000-8000-000000000001";
  const wsId = "00000000-0000-4000-8000-000000000010";

  const user: DBProfile = {
    id: demoUserId,
    email: DEMO_USER_EMAIL,
    full_name: "Alex Rivera",
    job_title: "Head of Knowledge Engineering",
    password_hash: hashPassword(crypto.randomBytes(24).toString("hex")),
    auth_provider: "local",
    is_active: true,
    created_at: daysAgo(12),
    updated_at: now.toISOString(),
  };

  const ws: DBWorkspace = {
    id: wsId,
    name: "Acme Enterprise",
    slug: "acme-enterprise-demo",
    description: "Live enterprise knowledge workspace preloaded with Security, Engineering, and People Operations docs.",
    default_llm_model: null,
    default_embedding_model: null,
    default_chunk_size: 800,
    default_chunk_overlap: 120,
    default_top_k: 6,
    default_retrieval_mode: "hybrid",
    default_temperature: 0.1,
    created_by: demoUserId,
    created_at: daysAgo(12),
    updated_at: now.toISOString(),
  };

  const cols: DBCollection[] = [
    { id: "00000000-0000-4000-8000-000000000101", workspace_id: wsId, name: "Security & Governance", description: "Encryption, RBAC, SLA, and compliance policies.", color: "#2563eb", created_by: demoUserId, created_at: daysAgo(10) },
    { id: "00000000-0000-4000-8000-000000000102", workspace_id: wsId, name: "Engineering", description: "Onboarding, deployment standards, and RAG architecture.", color: "#7c3aed", created_by: demoUserId, created_at: daysAgo(9) },
    { id: "00000000-0000-4000-8000-000000000103", workspace_id: wsId, name: "People Operations", description: "Leave, remote work, stipends, and HR policies.", color: "#059669", created_by: demoUserId, created_at: daysAgo(8) },
  ];

  const db: KovraDatabase = {
    profiles: [user],
    reset_tokens: [],
    workspaces: [ws],
    members: [{ id: crypto.randomUUID(), workspace_id: wsId, user_id: demoUserId, role: "owner", created_at: daysAgo(12) }],
    invites: [],
    collections: cols,
    documents: [],
    chunks: [],
    conversations: [],
    messages: [],
    feedback: [],
    usage_logs: [],
    eval_datasets: [],
    eval_items: [],
    eval_runs: [],
    eval_results: [],
  };

  const seeds = [
    { title: "Security Handbook", filename: "security_handbook.md", type: "md", mime: "text/markdown", content: DEMO_SECURITY_MD, colId: cols[0].id, createdAt: daysAgo(6) },
    { title: "Engineering Onboarding", filename: "engineering_onboarding.md", type: "md", mime: "text/markdown", content: DEMO_ENGINEERING_MD, colId: cols[1].id, createdAt: daysAgo(4) },
    { title: "Company Policies", filename: "company_policies.csv", type: "csv", mime: "text/csv", content: DEMO_POLICIES_CSV, colId: cols[2].id, createdAt: daysAgo(2) },
  ];

  for (const s of seeds) {
    const buf = Buffer.from(s.content, "utf8");
    const docId = crypto.randomUUID();
    const spath = `${wsId}/${docId}/${s.filename}`;
    saveFileBytes(spath, buf);
    const extracted = await extractDocument(buf, s.type);
    const chunks = chunkPages(extracted.pages, wsId, docId, s.title, s.filename, s.type, 800, 120);
    const totalTokens = chunks.reduce((a, c) => a + c.token_count, 0);
    const doc: DBDocument = {
      id: docId,
      workspace_id: wsId,
      uploaded_by: demoUserId,
      title: s.title,
      original_filename: s.filename,
      file_type: s.type,
      mime_type: s.mime,
      file_size_bytes: buf.length,
      content_hash: sha256(buf),
      storage_path: spath,
      status: "COMPLETED",
      page_count: extracted.page_count,
      chunk_count: chunks.length,
      token_count: totalTokens,
      chunk_size: 800,
      chunk_overlap: 120,
      embedding_model: "kovra-hybrid-ngram-v1",
      extracted_text_preview: extracted.preview,
      collection_ids: [s.colId],
      metadata: extracted.metadata,
      retry_count: 0,
      processed_at: s.createdAt,
      created_at: s.createdAt,
      updated_at: s.createdAt,
    };
    db.documents.push(doc);
    db.chunks.push(...chunks);
    db.usage_logs.push(
      { id: crypto.randomUUID(), workspace_id: wsId, user_id: demoUserId, event_type: "upload", provider: "embedded", input_tokens: 0, output_tokens: 0, total_tokens: 0, estimated_cost_usd: 0, latency_ms: 42, status: "success", created_at: s.createdAt },
      { id: crypto.randomUUID(), workspace_id: wsId, user_id: demoUserId, event_type: "embedding", model: "kovra-hybrid-ngram-v1", provider: "embedded", input_tokens: totalTokens, output_tokens: 0, total_tokens: totalTokens, estimated_cost_usd: 0, latency_ms: 18, status: "success", created_at: s.createdAt }
    );
  }

  // Real seeded conversation generated by the actual hybrid RAG engine
  const convId = crypto.randomUUID();
  const q1 = "What is our Severity 1 incident response SLA and encryption standard?";
  const ret1 = await retrieveChunks(db.documents, db.chunks, q1, { mode: "hybrid", topK: 4 });
  const syn1 = synthesizeGroundedAnswer(q1, ret1.hits);
  db.conversations.push({ id: convId, workspace_id: wsId, user_id: demoUserId, collection_id: null, title: "Incident SLA & Encryption Standards", created_at: daysAgo(1), updated_at: daysAgo(1) });
  db.messages.push({ id: crypto.randomUUID(), workspace_id: wsId, conversation_id: convId, role: "user", content: q1, input_tokens: 0, output_tokens: 0, retrieval_mode: "hybrid", insufficient_evidence: false, citations: [], created_at: daysAgo(1) });
  const asstMsgId = crypto.randomUUID();
  const inTok = countTokens(q1) + ret1.hits.reduce((a, h) => a + countTokens(h.content), 0);
  const outTok = countTokens(syn1.content);
  db.messages.push({
    id: asstMsgId,
    workspace_id: wsId,
    conversation_id: convId,
    role: "assistant",
    content: syn1.content,
    model: syn1.model,
    input_tokens: inTok,
    output_tokens: outTok,
    latency_ms: ret1.latencyMs + 14,
    retrieval_mode: "hybrid",
    insufficient_evidence: syn1.insufficient,
    citations: ret1.hits.map((h, idx) => ({
      id: crypto.randomUUID(),
      citation_index: idx + 1,
      document_id: h.document_id,
      chunk_id: h.chunk_id,
      document_title: h.document_title,
      page_number: h.page_number,
      excerpt: h.content.slice(0, 480),
      score: h.score,
      vector_score: h.vector_score,
      keyword_score: h.keyword_score,
    })),
    created_at: daysAgo(1),
  });
  db.feedback.push({ id: crypto.randomUUID(), workspace_id: wsId, message_id: asstMsgId, user_id: demoUserId, rating: 1, comment: "Clear SLA breakdown with citations", created_at: daysAgo(1) });
  db.usage_logs.push({ id: crypto.randomUUID(), workspace_id: wsId, user_id: demoUserId, event_type: "chat", model: syn1.model, provider: "embedded", input_tokens: inTok, output_tokens: outTok, total_tokens: inTok + outTok, estimated_cost_usd: 0, latency_ms: ret1.latencyMs + 14, status: "success", created_at: daysAgo(1) });

  // Real seeded Evaluation Dataset & computed Baseline Run
  const dsId = crypto.randomUUID();
  db.eval_datasets.push({ id: dsId, workspace_id: wsId, name: "Kovra Enterprise Baseline Eval Set", description: "Ground-truth evaluation set covering security, engineering, and HR policies.", created_by: demoUserId, created_at: daysAgo(1) });
  const evalItems: DBEvalItem[] = DEMO_EVAL_ITEMS.map((item) => ({
    id: crypto.randomUUID(),
    workspace_id: wsId,
    dataset_id: dsId,
    question: item.question,
    expected_answer: item.expected_answer,
    expected_document_titles: item.expected_document_titles,
    created_at: daysAgo(1),
  }));
  db.eval_items.push(...evalItems);

  const runId = crypto.randomUUID();
  const evalResults: DBEvalResult[] = [];
  for (const item of evalItems) {
    const r = await retrieveChunks(db.documents, db.chunks, item.question, { mode: "hybrid", topK: 4 });
    const syn = synthesizeGroundedAnswer(item.question, r.hits);
    const m = computeEvalMetrics(
      r.hits.map((h) => h.document_title),
      item.expected_document_titles,
      item.question,
      syn.content,
      item.expected_answer,
      r.hits.map((h) => h.content)
    );
    evalResults.push({
      id: crypto.randomUUID(),
      workspace_id: wsId,
      run_id: runId,
      question: item.question,
      expected_answer: item.expected_answer,
      generated_answer: syn.content,
      retrieved_sources: r.hits.map((h) => ({ document_id: h.document_id, document_title: h.document_title, page_number: h.page_number, score: h.score })),
      retrieval_precision: m.precision,
      retrieval_recall: m.recall,
      mrr: m.mrr,
      context_relevance: m.ctxRel,
      answer_relevance: m.ansRel,
      faithfulness: m.faith,
      latency_ms: r.latencyMs,
      input_tokens: countTokens(item.question),
      output_tokens: countTokens(syn.content),
      estimated_cost_usd: 0,
      error_message: null,
    });
  }
  const avg = (arr: Array<number | null>) => {
    const valid = arr.filter((v): v is number => v !== null);
    return valid.length ? Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10000) / 10000 : null;
  };
  const run: DBEvalRun = {
    id: runId,
    workspace_id: wsId,
    dataset_id: dsId,
    collection_id: null,
    name: "Hybrid Baseline (k=4)",
    status: "COMPLETED",
    retrieval_mode: "hybrid",
    top_k: 4,
    llm_model: "kovra-grounded-synthesizer",
    embedding_model: "kovra-hybrid-ngram-v1",
    avg_precision: avg(evalResults.map((r) => r.retrieval_precision)),
    avg_recall: avg(evalResults.map((r) => r.retrieval_recall)),
    avg_mrr: avg(evalResults.map((r) => r.mrr)),
    avg_context_relevance: avg(evalResults.map((r) => r.context_relevance)),
    avg_answer_relevance: avg(evalResults.map((r) => r.answer_relevance)),
    avg_faithfulness: avg(evalResults.map((r) => r.faithfulness)),
    avg_latency_ms: avg(evalResults.map((r) => r.latency_ms)),
    total_tokens: evalResults.reduce((a, r) => a + r.input_tokens + r.output_tokens, 0),
    estimated_cost_usd: 0,
    completed_at: daysAgo(1),
    created_at: daysAgo(1),
  };
  db.eval_runs.push(run);
  db.eval_results.push(...evalResults);
  db.usage_logs.push({ id: crypto.randomUUID(), workspace_id: wsId, user_id: demoUserId, event_type: "evaluation", model: run.llm_model, provider: "embedded", input_tokens: run.total_tokens, output_tokens: 0, total_tokens: run.total_tokens, estimated_cost_usd: 0, latency_ms: Math.round((run.avg_latency_ms || 1) * evalResults.length), status: "success", created_at: daysAgo(1) });

  saveDb(db);
  return db;
}

export async function getDb(): Promise<KovraDatabase> {
  if (globalForDb.__kovraDb) return globalForDb.__kovraDb;
  if (fs.existsSync(DB_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8")) as KovraDatabase;
      globalForDb.__kovraDb = parsed;
      return parsed;
    } catch {
      // fall back to fresh seed
    }
  }
  if (!globalForDb.__kovraInitPromise) {
    globalForDb.__kovraInitPromise = seedDemoData();
  }
  return globalForDb.__kovraInitPromise;
}
