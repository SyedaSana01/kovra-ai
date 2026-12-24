"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { KovraLogo } from "@/components/kovra-logo";
import { Button, Card, Input, ThemeToggle } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/components/toast-provider";

export default function LoginPage() {
  const router = useRouter();
  const { login, loginDemo, authMode } = useAuth();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      toast("Welcome back", "Signed in to Kovra AI.", "success");
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemo = async () => {
    setError(null);
    setDemoLoading(true);
    try {
      await loginDemo();
      toast("Live Demo Ready", "Explore Acme Enterprise with indexed docs, hybrid search, and RAG chat.", "success");
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed");
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background px-4">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-primary/10 via-transparent to-transparent" />
      <div className="absolute right-4 top-4 z-10">
        <ThemeToggle />
      </div>
      <Link href="/" className="relative z-10 mb-8">
        <KovraLogo size="lg" />
      </Link>
      <Card className="relative z-10 w-full max-w-md border-border/80 bg-card/90 p-8 backdrop-blur-xl shadow-2xl shadow-black/10">
        <h1 className="text-xl font-semibold tracking-tight">Sign in to your workspace</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Enter your credentials or jump straight into the live pre-seeded workspace.
        </p>

        <Button
          type="button"
          variant="outline"
          className="mt-5 w-full border-primary/30 bg-primary/5 hover:bg-primary/10 text-foreground"
          loading={demoLoading}
          onClick={() => void handleDemo()}
        >
          <Sparkles className="h-4 w-4 text-primary" /> Launch Live Demo Workspace
        </Button>

        <div className="my-5 flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          <span>or sign in ({authMode})</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="email" className="text-xs font-medium">Work email</label>
            <Input
              id="email"
              type="email"
              required
              autoComplete="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="password" className="text-xs font-medium">Password</label>
              <Link href="/forgot-password" className="text-xs text-primary hover:underline">
                Forgot password?
              </Link>
            </div>
            <Input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" loading={submitting}>
            Sign in
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted-foreground">
          Don&apos;t have a workspace?{" "}
          <Link href="/signup" className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </p>
      </Card>
    </div>
  );
}
