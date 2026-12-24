"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { KovraLogo } from "@/components/kovra-logo";
import { Button, Card, Input } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { useToast } from "@/components/toast-provider";

function ResetForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const [token, setToken] = useState(params.get("token") || "");
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      if (isSupabaseConfigured) {
        const supabase = getSupabaseClient();
        if (!supabase) throw new Error("Supabase unavailable");
        const { error: sbErr } = await supabase.auth.updateUser({ password: newPassword });
        if (sbErr) throw new Error(sbErr.message);
      } else {
        await apiFetch("/auth/reset-password", {
          method: "POST",
          body: JSON.stringify({ token, new_password: newPassword }),
        });
      }
      toast("Password updated", "Sign in with your new password.", "success");
      router.push("/login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="w-full max-w-md p-8">
      <h1 className="text-xl font-semibold tracking-tight">Set a new password</h1>
      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {error && <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
        {!isSupabaseConfigured && (
          <div className="space-y-1.5">
            <label htmlFor="token" className="text-xs font-medium">Reset token</label>
            <Input id="token" required value={token} onChange={(e) => setToken(e.target.value)} />
          </div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="newPassword" className="text-xs font-medium">New password (min 8 characters)</label>
          <Input id="newPassword" type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </div>
        <Button type="submit" className="w-full" loading={submitting}>Update password</Button>
      </form>
      <p className="mt-6 text-center text-xs text-muted-foreground">
        <Link href="/login" className="text-primary hover:underline">Back to sign in</Link>
      </p>
    </Card>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/20 px-4">
      <Link href="/" className="mb-8"><KovraLogo size="lg" /></Link>
      <Suspense fallback={<Card className="w-full max-w-md p-8 text-sm text-muted-foreground">Loading…</Card>}>
        <ResetForm />
      </Suspense>
    </div>
  );
}
