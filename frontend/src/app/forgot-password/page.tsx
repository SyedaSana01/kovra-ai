"use client";

import React, { useState } from "react";
import Link from "next/link";
import { KovraLogo } from "@/components/kovra-logo";
import { Button, Card, Input } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [devResetUrl, setDevResetUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      if (isSupabaseConfigured) {
        const supabase = getSupabaseClient();
        if (!supabase) throw new Error("Supabase unavailable");
        const { error: sbErr } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (sbErr) throw new Error(sbErr.message);
        setMessage("Check your inbox for the password reset link.");
      } else {
        const res = await apiFetch<{ message: string; dev_reset_url?: string }>("/auth/forgot-password", {
          method: "POST",
          body: JSON.stringify({ email }),
        });
        setMessage(res.message);
        if (res.dev_reset_url) setDevResetUrl(res.dev_reset_url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/20 px-4">
      <Link href="/" className="mb-8"><KovraLogo size="lg" /></Link>
      <Card className="w-full max-w-md p-8">
        <h1 className="text-xl font-semibold tracking-tight">Reset your password</h1>
        <p className="mt-1 text-xs text-muted-foreground">Enter your email to receive a password reset link.</p>
        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {error && <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
          {message && (
            <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              {message}
              {devResetUrl && (
                <div className="mt-2">
                  <Link href={devResetUrl.replace(/^https?:\/\/[^/]+/, "")} className="font-medium underline">
                    Open development reset link
                  </Link>
                </div>
              )}
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="email" className="text-xs font-medium">Work email</label>
            <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
          </div>
          <Button type="submit" className="w-full" loading={submitting}>Send reset link</Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted-foreground">
          <Link href="/login" className="text-primary hover:underline">Back to sign in</Link>
        </p>
      </Card>
    </div>
  );
}
