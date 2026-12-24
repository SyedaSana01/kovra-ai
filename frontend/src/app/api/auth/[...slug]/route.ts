import crypto from "crypto";
import { NextResponse } from "next/server";
import { hashPassword, hashToken, safeSlug, signToken, verifyPassword } from "@/lib/server/auth";
import { apiError, requireAuth, sanitizeProfile } from "@/lib/server/http";
import { DEMO_USER_EMAIL, getDb, saveDb } from "@/lib/server/store";

export const runtime = "nodejs";

type RouteCtx = { params: Promise<{ slug: string[] }> };

export async function GET(req: Request, ctx: RouteCtx) {
  const { slug } = await ctx.params;
  if (slug[0] === "me") {
    const auth = await requireAuth(req);
    if (!auth.ok) return auth.response;
    return NextResponse.json(sanitizeProfile(auth.user));
  }
  return apiError("Not found", 404, "NOT_FOUND");
}

export async function PATCH(req: Request, ctx: RouteCtx) {
  const { slug } = await ctx.params;
  if (slug[0] === "me") {
    const auth = await requireAuth(req);
    if (!auth.ok) return auth.response;
    const body = await req.json().catch(() => ({}));
    if (typeof body.full_name === "string" && body.full_name.trim()) auth.user.full_name = body.full_name.trim();
    if (typeof body.job_title === "string") auth.user.job_title = body.job_title.trim();
    if (typeof body.avatar_url === "string") auth.user.avatar_url = body.avatar_url.trim();
    auth.user.updated_at = new Date().toISOString();
    saveDb(auth.db);
    return NextResponse.json(sanitizeProfile(auth.user));
  }
  return apiError("Not found", 404, "NOT_FOUND");
}

export async function POST(req: Request, ctx: RouteCtx) {
  const { slug } = await ctx.params;
  const action = slug[0];
  const db = await getDb();

  if (action === "demo") {
    const demoUser = db.profiles.find((p) => p.email === DEMO_USER_EMAIL);
    if (!demoUser) return apiError("Demo workspace unavailable", 500, "DEMO_MISSING");
    const membership = db.members.find((m) => m.user_id === demoUser.id);
    const token = signToken({ sub: demoUser.id, email: demoUser.email, full_name: demoUser.full_name });
    return NextResponse.json({
      access_token: token,
      token_type: "bearer",
      user: sanitizeProfile(demoUser),
      default_workspace_id: membership?.workspace_id || null,
    });
  }

  if (action === "register") {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").toLowerCase().trim();
    const password = String(body.password || "");
    const fullName = String(body.full_name || "").trim();
    if (!email || !email.includes("@")) return apiError("Valid email address is required", 400);
    if (password.length < 8) return apiError("Password must be at least 8 characters", 400);
    if (!fullName) return apiError("Full name is required", 400);
    if (db.profiles.some((p) => p.email === email)) {
      return apiError("An account with this email already exists", 409, "CONFLICT");
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const profile = {
      id: userId,
      email,
      full_name: fullName,
      password_hash: hashPassword(password),
      auth_provider: "local" as const,
      is_active: true,
      created_at: now,
      updated_at: now,
    };
    db.profiles.push(profile);

    const wsName = String(body.workspace_name || `${fullName.split(" ")[0]}'s Workspace`).trim();
    const wsId = crypto.randomUUID();
    db.workspaces.push({
      id: wsId,
      name: wsName,
      slug: safeSlug(wsName),
      description: "Primary enterprise knowledge workspace",
      default_chunk_size: 800,
      default_chunk_overlap: 120,
      default_top_k: 6,
      default_retrieval_mode: "hybrid",
      default_temperature: 0.1,
      created_by: userId,
      created_at: now,
      updated_at: now,
    });
    db.members.push({ id: crypto.randomUUID(), workspace_id: wsId, user_id: userId, role: "owner", created_at: now });

    // Accept pending invites for this email
    for (const inv of db.invites) {
      if (inv.email === email && !inv.accepted_at && new Date(inv.expires_at) > new Date()) {
        db.members.push({ id: crypto.randomUUID(), workspace_id: inv.workspace_id, user_id: userId, role: inv.role, created_at: now });
        inv.accepted_at = now;
      }
    }
    saveDb(db);

    const token = signToken({ sub: profile.id, email: profile.email, full_name: profile.full_name });
    return NextResponse.json(
      { access_token: token, token_type: "bearer", user: sanitizeProfile(profile), default_workspace_id: wsId },
      { status: 201 }
    );
  }

  if (action === "login") {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").toLowerCase().trim();
    const password = String(body.password || "");
    const user = db.profiles.find((p) => p.email === email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return apiError("Invalid email or password", 401, "UNAUTHORIZED");
    }
    const membership = db.members.find((m) => m.user_id === user.id);
    const token = signToken({ sub: user.id, email: user.email, full_name: user.full_name });
    return NextResponse.json({
      access_token: token,
      token_type: "bearer",
      user: sanitizeProfile(user),
      default_workspace_id: membership?.workspace_id || null,
    });
  }

  if (action === "logout") {
    return NextResponse.json({ message: "Logged out successfully" });
  }

  if (action === "forgot-password") {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").toLowerCase().trim();
    const user = db.profiles.find((p) => p.email === email);
    const resp: Record<string, string> = {
      message: "If an account exists for that email, a password reset link has been generated.",
    };
    if (user) {
      const raw = crypto.randomBytes(24).toString("base64url");
      db.reset_tokens.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        token_hash: hashToken(raw),
        expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        created_at: new Date().toISOString(),
      });
      saveDb(db);
      resp.dev_reset_token = raw;
      resp.dev_reset_url = `/reset-password?token=${raw}`;
    }
    return NextResponse.json(resp);
  }

  if (action === "reset-password") {
    const body = await req.json().catch(() => ({}));
    const tHash = hashToken(String(body.token || ""));
    const newPw = String(body.new_password || "");
    if (newPw.length < 8) return apiError("Password must be at least 8 characters", 400);
    const rec = db.reset_tokens.find((t) => t.token_hash === tHash && !t.used_at && new Date(t.expires_at) > new Date());
    if (!rec) return apiError("Invalid or expired password reset token", 400);
    const user = db.profiles.find((p) => p.id === rec.user_id);
    if (!user) return apiError("User account not found", 404);
    user.password_hash = hashPassword(newPw);
    rec.used_at = new Date().toISOString();
    saveDb(db);
    return NextResponse.json({ message: "Password reset successfully." });
  }

  if (action === "change-password") {
    const auth = await requireAuth(req);
    if (!auth.ok) return auth.response;
    const body = await req.json().catch(() => ({}));
    const currentPw = String(body.current_password || "");
    const newPw = String(body.new_password || "");
    if (newPw.length < 8) return apiError("New password must be at least 8 characters", 400);
    if (!verifyPassword(currentPw, auth.user.password_hash)) {
      return apiError("Current password is incorrect", 401, "UNAUTHORIZED");
    }
    auth.user.password_hash = hashPassword(newPw);
    auth.user.updated_at = new Date().toISOString();
    saveDb(auth.db);
    return NextResponse.json({ message: "Password changed successfully." });
  }

  return apiError("Not found", 404, "NOT_FOUND");
}
