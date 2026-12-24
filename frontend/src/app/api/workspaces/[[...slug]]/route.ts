import crypto from "crypto";
import { NextResponse } from "next/server";
import { safeSlug } from "@/lib/server/auth";
import { apiError, formatWorkspace, requireAuth, requireWorkspace } from "@/lib/server/http";
import { saveDb } from "@/lib/server/store";
import type { RoleType } from "@/lib/types";

export const runtime = "nodejs";
type RouteCtx = { params: Promise<{ slug?: string[] }> };

export async function GET(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;

  if (slug.length === 0) {
    const auth = await requireAuth(req);
    if (!auth.ok) return auth.response;
    const list = auth.db.members
      .filter((m) => m.user_id === auth.user.id)
      .map((m) => {
        const ws = auth.db.workspaces.find((w) => w.id === m.workspace_id);
        return ws ? formatWorkspace(auth.db, ws, m.role) : null;
      })
      .filter(Boolean);
    return NextResponse.json(list);
  }

  const [wsId, sub] = slug;
  if (sub === "members") {
    const wsCtx = await requireWorkspace(req);
    if (!wsCtx.ok) return wsCtx.response;
    if (wsCtx.workspace.id !== wsId) return apiError("Workspace not found", 404);
    const rows = wsCtx.db.members
      .filter((m) => m.workspace_id === wsId)
      .map((m) => {
        const p = wsCtx.db.profiles.find((u) => u.id === m.user_id);
        return {
          id: m.id,
          user_id: m.user_id,
          email: p?.email || "",
          full_name: p?.full_name || "",
          job_title: p?.job_title || null,
          role: m.role,
          created_at: m.created_at,
        };
      });
    return NextResponse.json(rows);
  }

  if (sub === "invites") {
    const wsCtx = await requireWorkspace(req, ["owner", "admin"]);
    if (!wsCtx.ok) return wsCtx.response;
    if (wsCtx.workspace.id !== wsId) return apiError("Workspace not found", 404);
    return NextResponse.json(wsCtx.db.invites.filter((i) => i.workspace_id === wsId));
  }

  return apiError("Not found", 404);
}

export async function POST(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;

  if (slug.length === 0) {
    const auth = await requireAuth(req);
    if (!auth.ok) return auth.response;
    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "").trim();
    if (name.length < 2) return apiError("Workspace name must be at least 2 characters", 400);
    const now = new Date().toISOString();
    const ws = {
      id: crypto.randomUUID(),
      name,
      slug: safeSlug(name),
      description: String(body.description || "").trim(),
      default_llm_model: null,
      default_embedding_model: null,
      default_chunk_size: Number(body.default_chunk_size) || 800,
      default_chunk_overlap: Number(body.default_chunk_overlap) || 120,
      default_top_k: Number(body.default_top_k) || 6,
      default_retrieval_mode: body.default_retrieval_mode || "hybrid",
      default_temperature: body.default_temperature !== undefined ? Number(body.default_temperature) : 0.1,
      created_by: auth.user.id,
      created_at: now,
      updated_at: now,
    };
    auth.db.workspaces.push(ws);
    auth.db.members.push({ id: crypto.randomUUID(), workspace_id: ws.id, user_id: auth.user.id, role: "owner", created_at: now });
    saveDb(auth.db);
    return NextResponse.json(formatWorkspace(auth.db, ws, "owner"), { status: 201 });
  }

  const [wsId, sub] = slug;
  if (sub === "invites") {
    const wsCtx = await requireWorkspace(req, ["owner", "admin"]);
    if (!wsCtx.ok) return wsCtx.response;
    if (wsCtx.workspace.id !== wsId) return apiError("Workspace not found", 404);
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").toLowerCase().trim();
    const role = (body.role || "viewer") as RoleType;
    if (!email || !email.includes("@")) return apiError("Valid email required", 400);

    const existingUser = wsCtx.db.profiles.find((p) => p.email === email);
    const now = new Date().toISOString();
    if (existingUser) {
      if (wsCtx.db.members.some((m) => m.workspace_id === wsId && m.user_id === existingUser.id)) {
        return apiError("User is already a member of this workspace", 409);
      }
      wsCtx.db.members.push({ id: crypto.randomUUID(), workspace_id: wsId, user_id: existingUser.id, role, created_at: now });
    }
    const invite = {
      id: crypto.randomUUID(),
      workspace_id: wsId,
      email,
      role,
      token: crypto.randomBytes(18).toString("base64url"),
      invited_by: wsCtx.user.id,
      accepted_at: existingUser ? now : null,
      expires_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
      created_at: now,
    };
    wsCtx.db.invites.push(invite);
    saveDb(wsCtx.db);
    return NextResponse.json(invite, { status: 201 });
  }

  return apiError("Not found", 404);
}

export async function PATCH(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const [wsId, sub, memberId] = slug;
  const wsCtx = await requireWorkspace(req, ["owner", "admin"]);
  if (!wsCtx.ok) return wsCtx.response;
  if (wsCtx.workspace.id !== wsId) return apiError("Workspace not found", 404);
  const body = await req.json().catch(() => ({}));

  if (!sub) {
    const ws = wsCtx.workspace;
    if (typeof body.name === "string" && body.name.trim()) ws.name = body.name.trim();
    if (typeof body.description === "string") ws.description = body.description.trim();
    if (body.default_llm_model !== undefined) ws.default_llm_model = body.default_llm_model || null;
    if (body.default_embedding_model !== undefined) ws.default_embedding_model = body.default_embedding_model || null;
    if (body.default_chunk_size !== undefined) ws.default_chunk_size = Number(body.default_chunk_size);
    if (body.default_chunk_overlap !== undefined) ws.default_chunk_overlap = Number(body.default_chunk_overlap);
    if (body.default_top_k !== undefined) ws.default_top_k = Number(body.default_top_k);
    if (body.default_retrieval_mode) ws.default_retrieval_mode = body.default_retrieval_mode;
    if (body.default_temperature !== undefined) ws.default_temperature = Number(body.default_temperature);
    if (ws.default_chunk_overlap >= ws.default_chunk_size) {
      return apiError("Chunk overlap must be smaller than chunk size", 400);
    }
    ws.updated_at = new Date().toISOString();
    saveDb(wsCtx.db);
    return NextResponse.json(formatWorkspace(wsCtx.db, ws, wsCtx.role));
  }

  if (sub === "members" && memberId) {
    const member = wsCtx.db.members.find((m) => m.id === memberId && m.workspace_id === wsId);
    if (!member) return apiError("Member not found", 404);
    if (member.role === "owner" && wsCtx.role !== "owner") {
      return apiError("Only an owner can modify another owner", 403);
    }
    member.role = body.role as RoleType;
    saveDb(wsCtx.db);
    const p = wsCtx.db.profiles.find((u) => u.id === member.user_id);
    return NextResponse.json({
      id: member.id,
      user_id: member.user_id,
      email: p?.email || "",
      full_name: p?.full_name || "",
      job_title: p?.job_title || null,
      role: member.role,
      created_at: member.created_at,
    });
  }

  return apiError("Not found", 404);
}

export async function DELETE(req: Request, ctx: RouteCtx) {
  const { slug = [] } = await ctx.params;
  const [wsId, sub, memberId] = slug;

  if (!sub && wsId) {
    const wsCtx = await requireWorkspace(req, ["owner"]);
    if (!wsCtx.ok) return wsCtx.response;
    if (wsCtx.workspace.id !== wsId) return apiError("Workspace not found", 404);
    const db = wsCtx.db;
    db.workspaces = db.workspaces.filter((w) => w.id !== wsId);
    db.members = db.members.filter((m) => m.workspace_id !== wsId);
    db.invites = db.invites.filter((i) => i.workspace_id !== wsId);
    db.collections = db.collections.filter((c) => c.workspace_id !== wsId);
    db.documents = db.documents.filter((d) => d.workspace_id !== wsId);
    db.chunks = db.chunks.filter((c) => c.workspace_id !== wsId);
    db.conversations = db.conversations.filter((c) => c.workspace_id !== wsId);
    db.messages = db.messages.filter((m) => m.workspace_id !== wsId);
    saveDb(db);
    return new NextResponse(null, { status: 204 });
  }

  if (sub === "members" && memberId) {
    const wsCtx = await requireWorkspace(req, ["owner", "admin"]);
    if (!wsCtx.ok) return wsCtx.response;
    const member = wsCtx.db.members.find((m) => m.id === memberId && m.workspace_id === wsId);
    if (!member) return apiError("Member not found", 404);
    if (member.role === "owner") return apiError("Cannot remove workspace owner", 400);
    wsCtx.db.members = wsCtx.db.members.filter((m) => m.id !== memberId);
    saveDb(wsCtx.db);
    return new NextResponse(null, { status: 204 });
  }

  return apiError("Not found", 404);
}
