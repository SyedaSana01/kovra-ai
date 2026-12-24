"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Trash2, UserPlus } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/components/toast-provider";
import type { RetrievalMode, RoleType, Workspace, WorkspaceInvite, WorkspaceMember } from "@/lib/types";
import { Badge, Button, Card, Input, Select } from "@/components/ui/primitives";

export default function SettingsPage() {
  const router = useRouter();
  const { user, activeWorkspace, refreshUser, refreshWorkspaces, switchWorkspace } = useAuth();
  const { toast } = useToast();
  const isAdmin = activeWorkspace?.role ? ["owner", "admin"].includes(activeWorkspace.role) : false;
  const isOwner = activeWorkspace?.role === "owner";

  const [fullName, setFullName] = useState(user?.full_name || "");
  const [jobTitle, setJobTitle] = useState(user?.job_title || "");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changingPw, setChangingPw] = useState(false);

  const [wsName, setWsName] = useState(activeWorkspace?.name || "");
  const [wsDesc, setWsDesc] = useState(activeWorkspace?.description || "");
  const [llmModel, setLlmModel] = useState(activeWorkspace?.default_llm_model || "");
  const [embeddingModel, setEmbeddingModel] = useState(activeWorkspace?.default_embedding_model || "");
  const [retrievalMode, setRetrievalMode] = useState<RetrievalMode>(activeWorkspace?.default_retrieval_mode || "hybrid");
  const [temperature, setTemperature] = useState(activeWorkspace?.default_temperature ?? 0.1);
  const [chunkSize, setChunkSize] = useState(activeWorkspace?.default_chunk_size ?? 800);
  const [chunkOverlap, setChunkOverlap] = useState(activeWorkspace?.default_chunk_overlap ?? 120);
  const [topK, setTopK] = useState(activeWorkspace?.default_top_k ?? 6);

  const [newWsName, setNewWsName] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<RoleType>("editor");

  const loadMembers = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      const m = await apiFetch<WorkspaceMember[]>(`/workspaces/${activeWorkspace.id}/members`);
      setMembers(m);
      if (isAdmin) {
        const inv = await apiFetch<WorkspaceInvite[]>(`/workspaces/${activeWorkspace.id}/invites`);
        setInvites(inv);
      }
    } catch {
      // ignore
    }
  }, [activeWorkspace, isAdmin]);

  useEffect(() => {
    setFullName(user?.full_name || "");
    setJobTitle(user?.job_title || "");
    setWsName(activeWorkspace?.name || "");
    setWsDesc(activeWorkspace?.description || "");
    setLlmModel(activeWorkspace?.default_llm_model || "");
    setEmbeddingModel(activeWorkspace?.default_embedding_model || "");
    setRetrievalMode(activeWorkspace?.default_retrieval_mode || "hybrid");
    setTemperature(activeWorkspace?.default_temperature ?? 0.1);
    setChunkSize(activeWorkspace?.default_chunk_size ?? 800);
    setChunkOverlap(activeWorkspace?.default_chunk_overlap ?? 120);
    setTopK(activeWorkspace?.default_top_k ?? 6);
    void loadMembers();
  }, [user, activeWorkspace, loadMembers]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/auth/me", {
        method: "PATCH",
        body: JSON.stringify({ full_name: fullName, job_title: jobTitle }),
      });
      await refreshUser();
      toast("Profile updated", undefined, "success");
    } catch (err) {
      toast("Update failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangingPw(true);
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      toast("Password changed", "Your password has been updated.", "success");
    } catch (err) {
      toast("Password change failed", err instanceof Error ? err.message : undefined, "error");
    } finally {
      setChangingPw(false);
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    try {
      await apiFetch<Workspace>(`/workspaces/${activeWorkspace.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: wsName,
          description: wsDesc,
          default_llm_model: llmModel.trim() || null,
          default_embedding_model: embeddingModel.trim() || null,
          default_retrieval_mode: retrievalMode,
          default_temperature: Number(temperature),
          default_chunk_size: Number(chunkSize),
          default_chunk_overlap: Number(chunkOverlap),
          default_top_k: Number(topK),
        }),
      });
      await refreshWorkspaces();
      toast("Workspace & AI settings saved", "New defaults apply immediately to backend RAG calls.", "success");
    } catch (err) {
      toast("Save failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    try {
      const ws = await apiFetch<Workspace>("/workspaces", {
        method: "POST",
        body: JSON.stringify({ name: newWsName.trim() }),
      });
      setNewWsName("");
      await refreshWorkspaces();
      switchWorkspace(ws.id);
      toast("Workspace created", ws.name, "success");
    } catch (err) {
      toast("Creation failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleDeleteWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || deleteConfirm.trim() !== activeWorkspace.name) {
      toast("Confirmation mismatch", `Type "${activeWorkspace?.name}" exactly to confirm deletion.`, "error");
      return;
    }
    try {
      await apiFetch(`/workspaces/${activeWorkspace.id}`, { method: "DELETE" });
      setDeleteConfirm("");
      const remaining = await refreshWorkspaces();
      toast("Workspace deleted", activeWorkspace.name, "success");
      if (remaining.length === 0) router.push("/dashboard");
    } catch (err) {
      toast("Delete failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !inviteEmail.trim()) return;
    try {
      await apiFetch(`/workspaces/${activeWorkspace.id}/invites`, {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      });
      setInviteEmail("");
      toast("Member invited", undefined, "success");
      await loadMembers();
    } catch (err) {
      toast("Invite failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleRoleChange = async (memberId: string, role: RoleType) => {
    if (!activeWorkspace) return;
    try {
      await apiFetch(`/workspaces/${activeWorkspace.id}/members/${memberId}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
      toast("Role updated", undefined, "success");
      await loadMembers();
    } catch (err) {
      toast("Role update failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    if (!activeWorkspace) return;
    try {
      await apiFetch(`/workspaces/${activeWorkspace.id}/members/${memberId}`, { method: "DELETE" });
      toast("Member removed", undefined, "success");
      await loadMembers();
    } catch (err) {
      toast("Remove failed", err instanceof Error ? err.message : undefined, "error");
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings &amp; Team</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage your profile, password, workspace AI configuration, team members, and RBAC roles.
        </p>
      </div>

      {/* Profile */}
      <Card className="p-6">
        <h2 className="text-sm font-semibold">User Profile</h2>
        <form onSubmit={handleSaveProfile} className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Full name</label>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Job title</label>
            <Input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="e.g. AI Engineer" />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" size="sm">Save Profile</Button>
          </div>
        </form>
      </Card>

      {/* Change Password (local auth mode) */}
      {user?.auth_provider !== "supabase" && (
        <Card className="p-6">
          <h2 className="text-sm font-semibold">Change Password</h2>
          <form onSubmit={handleChangePassword} className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium">Current password</label>
              <Input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">New password (min 8 chars)</label>
              <Input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" size="sm" loading={changingPw}>Update Password</Button>
            </div>
          </form>
        </Card>
      )}

      {/* Workspace & AI RAG Settings */}
      <Card className="p-6">
        <h2 className="text-sm font-semibold">Workspace &amp; AI RAG Defaults</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Server-side API keys stay strictly in backend secrets and are never sent to the browser.
        </p>
        <form onSubmit={handleSaveWorkspace} className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Workspace name</label>
            <Input value={wsName} onChange={(e) => setWsName(e.target.value)} disabled={!isAdmin} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Description</label>
            <Input value={wsDesc} onChange={(e) => setWsDesc(e.target.value)} disabled={!isAdmin} placeholder="Internal knowledge base" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">LLM Model override (optional)</label>
            <Input value={llmModel} onChange={(e) => setLlmModel(e.target.value)} disabled={!isAdmin} placeholder="Server default (e.g. gpt-4o-mini)" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Embedding Model override (optional)</label>
            <Input value={embeddingModel} onChange={(e) => setEmbeddingModel(e.target.value)} disabled={!isAdmin} placeholder="Server default (text-embedding-3-small)" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Default retrieval mode</label>
            <Select value={retrievalMode} onChange={(e) => setRetrievalMode(e.target.value as RetrievalMode)} disabled={!isAdmin} className="w-full">
              <option value="hybrid">Hybrid (pgvector + FTS)</option>
              <option value="semantic">Semantic (pgvector)</option>
              <option value="keyword">Keyword (FTS)</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">LLM Temperature (0.0 – 2.0)</label>
            <Input type="number" step="0.1" min={0} max={2} value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} disabled={!isAdmin} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Default chunk size (chars)</label>
            <Input type="number" min={200} max={4000} value={chunkSize} onChange={(e) => setChunkSize(Number(e.target.value))} disabled={!isAdmin} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Default chunk overlap (chars)</label>
            <Input type="number" min={0} max={1000} value={chunkOverlap} onChange={(e) => setChunkOverlap(Number(e.target.value))} disabled={!isAdmin} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Default retrieval Top-K</label>
            <Input type="number" min={1} max={30} value={topK} onChange={(e) => setTopK(Number(e.target.value))} disabled={!isAdmin} />
          </div>
          {isAdmin && (
            <div className="sm:col-span-2">
              <Button type="submit" size="sm">Save Workspace &amp; AI Settings</Button>
            </div>
          )}
        </form>
      </Card>

      {/* Create New Workspace */}
      <Card className="p-6">
        <h2 className="text-sm font-semibold">Create New Workspace</h2>
        <form onSubmit={handleCreateWorkspace} className="mt-3 flex gap-2">
          <Input placeholder="e.g. Legal Knowledge Base" value={newWsName} onChange={(e) => setNewWsName(e.target.value)} required />
          <Button type="submit" size="sm">Create</Button>
        </form>
      </Card>

      {/* Team Members & Invites */}
      <Card className="p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Team Members ({members.length})</h2>
          <Badge variant="outline" className="capitalize">Your role: {activeWorkspace?.role}</Badge>
        </div>

        {isAdmin && (
          <form onSubmit={handleInvite} className="flex flex-wrap gap-2">
            <Input type="email" required placeholder="teammate@company.com" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} className="min-w-[200px] flex-1" />
            <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as RoleType)}>
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
              <option value="admin">Admin</option>
            </Select>
            <Button type="submit" size="sm"><UserPlus className="h-3.5 w-3.5" /> Invite</Button>
          </form>
        )}

        <div className="divide-y rounded-lg border">
          {members.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
              <div>
                <p className="font-medium text-foreground">{m.full_name}</p>
                <p className="text-muted-foreground">{m.email}</p>
              </div>
              <div className="flex items-center gap-2">
                {isAdmin && m.role !== "owner" ? (
                  <>
                    <Select
                      value={m.role}
                      onChange={(e) => void handleRoleChange(m.id, e.target.value as RoleType)}
                      className="h-7 text-xs"
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Editor</option>
                      <option value="admin">Admin</option>
                    </Select>
                    <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-destructive" onClick={() => void handleRemoveMember(m.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                ) : (
                  <Badge variant="secondary" className="capitalize">{m.role}</Badge>
                )}
              </div>
            </div>
          ))}
        </div>

        {isAdmin && invites.filter((i) => !i.accepted_at).length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Pending Invites</p>
            {invites
              .filter((i) => !i.accepted_at)
              .map((inv) => (
                <div key={inv.id} className="flex items-center justify-between rounded-md border bg-muted/20 px-3 py-2 text-xs">
                  <span>{inv.email}</span>
                  <Badge variant="outline" className="capitalize">{inv.role}</Badge>
                </div>
              ))}
          </div>
        )}
      </Card>

      {/* Danger Zone: Delete Workspace */}
      {isOwner && activeWorkspace && (
        <Card className="border-destructive/40 p-6">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="w-full space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-destructive">Delete Workspace</h2>
                <p className="text-xs text-muted-foreground">
                  Permanently removes <strong>{activeWorkspace.name}</strong> and all its documents, chunks, conversations, and analytics. Type the workspace name to confirm.
                </p>
              </div>
              <form onSubmit={handleDeleteWorkspace} className="flex flex-wrap gap-2">
                <Input
                  placeholder={activeWorkspace.name}
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  className="max-w-xs"
                />
                <Button type="submit" variant="destructive" size="sm" disabled={deleteConfirm.trim() !== activeWorkspace.name}>
                  Delete Workspace
                </Button>
              </form>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
