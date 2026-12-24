import crypto from "crypto";
import { NextResponse } from "next/server";
import { apiError, requireWorkspace } from "@/lib/server/http";
import { saveDb } from "@/lib/server/store";

export const runtime = "nodejs";
type RouteCtx = { params: Promise<{ slug?: string[] }> };

export async function GET(req: Request) {
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const list = wsCtx.db.collections
    .filter((c) => c.workspace_id === wsCtx.workspace.id)
    .map((c) => ({
      ...c,
      document_count: wsCtx.db.documents.filter((d) => d.workspace_id === wsCtx.workspace.id && d.collection_ids.includes(c.id)).length,
    }));
  return NextResponse.json(list);
}

export async function POST(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req, ["owner", "admin", "editor"]);
  if (!wsCtx.ok) return wsCtx.response;
  const body = await req.json().catch(() => ({}));

  if (slug.length === 0) {
    const name = String(body.name || "").trim();
    if (!name) return apiError("Collection name required", 400);
    if (wsCtx.db.collections.some((c) => c.workspace_id === wsCtx.workspace.id && c.name === name)) {
      return apiError("A collection with this name already exists", 409);
    }
    const col = {
      id: crypto.randomUUID(),
      workspace_id: wsCtx.workspace.id,
      name,
      description: String(body.description || "").trim(),
      color: String(body.color || "#3b82f6"),
      created_by: wsCtx.user.id,
      created_at: new Date().toISOString(),
    };
    wsCtx.db.collections.push(col);
    saveDb(wsCtx.db);
    return NextResponse.json({ ...col, document_count: 0 }, { status: 201 });
  }

  const [colId, sub] = slug;
  if (sub === "documents") {
    const col = wsCtx.db.collections.find((c) => c.id === colId && c.workspace_id === wsCtx.workspace.id);
    if (!col) return apiError("Collection not found", 404);
    const ids: string[] = Array.isArray(body.document_ids) ? body.document_ids : [];
    let assigned = 0;
    for (const dId of ids) {
      const doc = wsCtx.db.documents.find((d) => d.id === dId && d.workspace_id === wsCtx.workspace.id);
      if (doc && !doc.collection_ids.includes(colId)) {
        doc.collection_ids.push(colId);
        assigned++;
      }
    }
    saveDb(wsCtx.db);
    return NextResponse.json({ collection_id: colId, assigned_count: assigned });
  }

  return apiError("Not found", 404);
}

export async function DELETE(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req, ["owner", "admin", "editor"]);
  if (!wsCtx.ok) return wsCtx.response;
  const [colId, sub, docId] = slug;

  if (sub === "documents" && docId) {
    const doc = wsCtx.db.documents.find((d) => d.id === docId && d.workspace_id === wsCtx.workspace.id);
    if (doc) {
      doc.collection_ids = doc.collection_ids.filter((id) => id !== colId);
      saveDb(wsCtx.db);
    }
    return new NextResponse(null, { status: 204 });
  }

  if (colId) {
    wsCtx.db.collections = wsCtx.db.collections.filter((c) => !(c.id === colId && c.workspace_id === wsCtx.workspace.id));
    for (const d of wsCtx.db.documents) {
      if (d.workspace_id === wsCtx.workspace.id) {
        d.collection_ids = d.collection_ids.filter((id) => id !== colId);
      }
    }
    saveDb(wsCtx.db);
    return new NextResponse(null, { status: 204 });
  }

  return apiError("Not found", 404);
}
