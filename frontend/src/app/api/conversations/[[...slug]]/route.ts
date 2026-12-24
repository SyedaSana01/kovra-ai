import crypto from "crypto";
import { NextResponse } from "next/server";
import { apiError, requireWorkspace } from "@/lib/server/http";
import { saveDb } from "@/lib/server/store";

export const runtime = "nodejs";
type RouteCtx = { params: Promise<{ slug?: string[] }> };

export async function GET(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const { db, workspace, user } = wsCtx;

  if (slug.length === 0) {
    const list = db.conversations
      .filter((c) => c.workspace_id === workspace.id && c.user_id === user.id)
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .map((c) => ({
        ...c,
        message_count: db.messages.filter((m) => m.conversation_id === c.id).length,
      }));
    return NextResponse.json(list);
  }

  const conv = db.conversations.find((c) => c.id === slug[0] && c.workspace_id === workspace.id && (c.user_id === user.id || ["owner", "admin"].includes(wsCtx.role)));
  if (!conv) return apiError("Conversation not found", 404);

  const messages = db.messages
    .filter((m) => m.conversation_id === conv.id)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    .map((m) => {
      const fb = db.feedback.find((f) => f.message_id === m.id && f.user_id === user.id);
      return { ...m, user_feedback: fb?.rating ?? null };
    });

  return NextResponse.json({ ...conv, message_count: messages.length, messages });
}

export async function POST(req: Request) {
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const body = await req.json().catch(() => ({}));
  const now = new Date().toISOString();
  const conv = {
    id: crypto.randomUUID(),
    workspace_id: wsCtx.workspace.id,
    user_id: wsCtx.user.id,
    collection_id: body.collection_id || null,
    title: String(body.title || "New conversation").trim(),
    created_at: now,
    updated_at: now,
  };
  wsCtx.db.conversations.push(conv);
  saveDb(wsCtx.db);
  return NextResponse.json({ ...conv, message_count: 0 }, { status: 201 });
}

export async function PATCH(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const conv = wsCtx.db.conversations.find((c) => c.id === slug[0] && c.workspace_id === wsCtx.workspace.id && c.user_id === wsCtx.user.id);
  if (!conv) return apiError("Conversation not found", 404);
  const body = await req.json().catch(() => ({}));
  if (typeof body.title === "string" && body.title.trim()) conv.title = body.title.trim();
  if (body.collection_id !== undefined) conv.collection_id = body.collection_id || null;
  conv.updated_at = new Date().toISOString();
  saveDb(wsCtx.db);
  return NextResponse.json({
    ...conv,
    message_count: wsCtx.db.messages.filter((m) => m.conversation_id === conv.id).length,
  });
}

export async function DELETE(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const [convId, sub] = slug;
  const conv = wsCtx.db.conversations.find((c) => c.id === convId && c.workspace_id === wsCtx.workspace.id && c.user_id === wsCtx.user.id);
  if (!conv) return apiError("Conversation not found", 404);

  if (sub === "messages") {
    wsCtx.db.messages = wsCtx.db.messages.filter((m) => m.conversation_id !== convId);
    saveDb(wsCtx.db);
    return new NextResponse(null, { status: 204 });
  }

  wsCtx.db.conversations = wsCtx.db.conversations.filter((c) => c.id !== convId);
  wsCtx.db.messages = wsCtx.db.messages.filter((m) => m.conversation_id !== convId);
  saveDb(wsCtx.db);
  return new NextResponse(null, { status: 204 });
}
