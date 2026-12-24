"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KovraLogo } from "@/components/kovra-logo";
import { Button, Card, Input, ThemeToggle } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/components/toast-provider";

export default function SignupPage() {
  const router = useRouter();
  const { register } = useAuth();
  const { toast } = useToast();
  const [fullName, setFullName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await register({
        full_name: fullName,
        email,
        password,
        workspace_name: workspaceName || undefined,
      });
      toast("Workspace created", "Welcome to Kovra AI.", "success");
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/20 px-4 py-12">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <Link href="/" className="mb-8">
        <KovraLogo size="lg" />
      </Link>
      <Card className="w-full max-w-md p-8">
        <h1 className="text-xl font-semibold tracking-tight">Create your Kovra AI workspace</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          You will be assigned the <span className="font-medium text-foreground">Owner</span> role automatically.
        </p>
        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {error && (
            <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="fullName" className="text-xs font-medium">Full name</label>
            <Input id="fullName" required placeholder="Alex Rivera" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="workspace" className="text-xs font-medium">Workspace name</label>
            <Input id="workspace" placeholder="Acme Engineering" value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="email" className="text-xs font-medium">Work email</label>
            <Input id="email" type="email" required autoComplete="email" placeholder="alex@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="password" className="text-xs font-medium">Password (min 8 characters)</label>
            <Input id="password" type="password" required minLength={8} autoComplete="new-password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <Button type="submit" className="w-full" loading={submitting}>
            Create workspace
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted-foreground">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}
