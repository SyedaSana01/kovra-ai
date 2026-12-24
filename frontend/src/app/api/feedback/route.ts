import crypto from "crypto";
import { NextResponse } from "next/server";
import { apiError, requireWorkspace } from "@/lib/server/http";
import { saveDb } from "@/lib/server/store";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const wsCtx = await requireWorkspace(req);
  if (!wsCtx.ok) return wsCtx.response;
  const body = await req.json().catch(() => ({}));
  const messageId = String(body.message_id || "");
  const rating = body.rating === 1 ? 1 : body.rating === -1 ? -1 : null;
  if (!messageId || rating === null) return apiError("Valid message_id and rating (1 or -1) required", 400);

  const msg = wsCtx.db.messages.find((m) => m.id === messageId && m.workspace_id === wsCtx.workspace.id);
  if (!msg) return apiError("Message not found", 404);

  let fb = wsCtx.db.feedback.find((f) => f.message_id === messageId && f.user_id === wsCtx.user.id);
  if (fb) {
    fb.rating = rating;
    fb.comment = body.comment || null;
  } else {
    fb = {
      id: crypto.randomUUID(),
      workspace_id: wsCtx.workspace.id,
      message_id: messageId,
      user_id: wsCtx.user.id,
      rating,
      comment: body.comment || null,
      created_at: new Date().toISOString(),
    };
    wsCtx.db.feedback.push(fb);
  }
  saveDb(wsCtx.db);
  return NextResponse.json(fb, { status: 201 });
}
