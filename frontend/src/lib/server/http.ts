import { NextResponse } from "next/server";
import { extractBearer, verifyToken } from "./auth";
import { getDb } from "./store";
import type { DBProfile, DBWorkspace, KovraDatabase } from "./types";
import type { RoleType } from "../types";

export function apiError(message: string, status = 400, code = "API_ERROR") {
  return NextResponse.json({ error: { code, message } }, { status });
}

export function sanitizeProfile(p: DBProfile) {
  return {
    id: p.id,
    email: p.email,
    full_name: p.full_name,
    avatar_url: p.avatar_url || null,
    job_title: p.job_title || null,
    auth_provider: p.auth_provider,
    created_at: p.created_at,
  };
}

export function formatWorkspace(db: KovraDatabase, ws: DBWorkspace, role: RoleType) {
  return {
    id: ws.id,
    name: ws.name,
    slug: ws.slug,
    description: ws.description,
    default_llm_model: ws.default_llm_model || null,
    default_embedding_model: ws.default_embedding_model || null,
    default_chunk_size: ws.default_chunk_size,
    default_chunk_overlap: ws.default_chunk_overlap,
    default_top_k: ws.default_top_k,
    default_retrieval_mode: ws.default_retrieval_mode,
    default_temperature: ws.default_temperature,
    role,
    member_count: db.members.filter((m) => m.workspace_id === ws.id).length,
    document_count: db.documents.filter((d) => d.workspace_id === ws.id).length,
    created_at: ws.created_at,
  };
}

export async function requireAuth(req: Request): Promise<
  | { ok: true; db: KovraDatabase; user: DBProfile }
  | { ok: false; response: NextResponse }
> {
  const token = extractBearer(req);
  if (!token) return { ok: false, response: apiError("Authentication required", 401, "UNAUTHORIZED") };
  const payload = verifyToken(token);
  if (!payload) return { ok: false, response: apiError("Invalid or expired session token", 401, "UNAUTHORIZED") };
  const db = await getDb();
  const user = db.profiles.find((p) => p.id === payload.sub && p.is_active);
  if (!user) return { ok: false, response: apiError("User account not found", 401, "UNAUTHORIZED") };
  return { ok: true, db, user };
}

export async function requireWorkspace(
  req: Request,
  allowedRoles?: RoleType[]
): Promise<
  | { ok: true; db: KovraDatabase; user: DBProfile; workspace: DBWorkspace; role: RoleType }
  | { ok: false; response: NextResponse }
> {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth;
  const { db, user } = auth;
  const wsHeader = req.headers.get("x-workspace-id") || req.headers.get("X-Workspace-Id");
  const membership = wsHeader
    ? db.members.find((m) => m.workspace_id === wsHeader && m.user_id === user.id)
    : db.members.find((m) => m.user_id === user.id);

  if (!membership) {
    return {
      ok: false,
      response: apiError(wsHeader ? "You do not have access to this workspace" : "No workspace found", 403, "FORBIDDEN"),
    };
  }
  const workspace = db.workspaces.find((w) => w.id === membership.workspace_id);
  if (!workspace) {
    return { ok: false, response: apiError("Workspace not found", 404, "NOT_FOUND") };
  }
  if (allowedRoles && !allowedRoles.includes(membership.role)) {
    return {
      ok: false,
      response: apiError(`This action requires role: ${allowedRoles.join(", ")}`, 403, "FORBIDDEN"),
    };
  }
  return { ok: true, db, user, workspace, role: membership.role };
}
