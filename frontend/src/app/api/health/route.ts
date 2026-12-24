import { NextResponse } from "next/server";
import { getDb } from "@/lib/server/store";

export const runtime = "nodejs";

export async function GET() {
  const db = await getDb();
  const hasOpenAI = Boolean(process.env.OPENAI_API_KEY || process.env.OPENAI_BASE_URL);
  return NextResponse.json({
    status: "healthy",
    service: "Kovra AI",
    environment: process.env.NODE_ENV || "production",
    auth_mode: "local",
    storage_backend: "embedded",
    task_execution_mode: "background",
    database: { connected: true, detail: `embedded-store (${db.documents.length} docs, ${db.chunks.length} chunks)` },
    redis: { connected: false },
    ai_providers: {
      llm_provider: hasOpenAI ? "openai" : "embedded-grounded",
      llm_model: hasOpenAI ? process.env.LLM_MODEL || "gpt-4o-mini" : "kovra-grounded-synthesizer",
      llm_configured: true,
      embedding_provider: hasOpenAI ? "openai" : "embedded-ngram",
      embedding_model: hasOpenAI ? process.env.EMBEDDING_MODEL || "text-embedding-3-small" : "kovra-hybrid-ngram-v1",
      embedding_configured: true,
    },
    langfuse_enabled: false,
  });
}
