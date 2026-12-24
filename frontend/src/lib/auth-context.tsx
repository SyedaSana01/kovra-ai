"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch, getStoredToken, getStoredWorkspaceId, TOKEN_KEY, WORKSPACE_KEY } from "./api";
import { getSupabaseClient, isSupabaseConfigured } from "./supabase";
import type { AuthResponse, Profile, Workspace } from "./types";

interface AuthContextValue {
  user: Profile | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  loading: boolean;
  authMode: "supabase" | "local";
  login: (email: string, password: string) => Promise<void>;
  loginDemo: () => Promise<void>;
  register: (payload: { email: string; password: string; full_name: string; workspace_name?: string }) => Promise<void>;
  logout: () => Promise<void>;
  refreshWorkspaces: () => Promise<Workspace[]>;
  switchWorkspace: (workspaceId: string) => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const authMode: "supabase" | "local" = isSupabaseConfigured ? "supabase" : "local";

  const refreshWorkspaces = useCallback(async (): Promise<Workspace[]> => {
    const list = await apiFetch<Workspace[]>("/workspaces");
    setWorkspaces(list);
    const storedWs = getStoredWorkspaceId();
    const matched = list.find((w) => w.id === storedWs) || list[0] || null;
    if (matched) {
      setActiveWorkspaceId(matched.id);
      localStorage.setItem(WORKSPACE_KEY, matched.id);
    } else {
      setActiveWorkspaceId(null);
      localStorage.removeItem(WORKSPACE_KEY);
    }
    return list;
  }, []);

  const refreshUser = useCallback(async () => {
    const profile = await apiFetch<Profile>("/auth/me");
    setUser(profile);
  }, []);

  const bootstrap = useCallback(async () => {
    setLoading(true);
    try {
      if (isSupabaseConfigured) {
        const supabase = getSupabaseClient();
        if (supabase) {
          const { data } = await supabase.auth.getSession();
          if (data.session?.access_token) {
            localStorage.setItem(TOKEN_KEY, data.session.access_token);
          }
        }
      }

      const token = getStoredToken();
      if (!token) {
        setUser(null);
        setWorkspaces([]);
        setActiveWorkspaceId(null);
        return;
      }

      const profile = await apiFetch<Profile>("/auth/me");
      setUser(profile);
      await refreshWorkspaces();
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(WORKSPACE_KEY);
      setUser(null);
      setWorkspaces([]);
      setActiveWorkspaceId(null);
    } finally {
      setLoading(false);
    }
  }, [refreshWorkspaces]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const login = useCallback(
    async (email: string, password: string) => {
      if (isSupabaseConfigured) {
        const supabase = getSupabaseClient();
        if (!supabase) throw new Error("Supabase client unavailable");
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error || !data.session) throw new Error(error?.message || "Invalid credentials");
        localStorage.setItem(TOKEN_KEY, data.session.access_token);
        const profile = await apiFetch<Profile>("/auth/me");
        setUser(profile);
        await refreshWorkspaces();
        return;
      }

      const res = await apiFetch<AuthResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      localStorage.setItem(TOKEN_KEY, res.access_token);
      if (res.default_workspace_id) {
        localStorage.setItem(WORKSPACE_KEY, res.default_workspace_id);
      }
      setUser(res.user);
      await refreshWorkspaces();
    },
    [refreshWorkspaces]
  );

  const loginDemo = useCallback(async () => {
    const res = await apiFetch<AuthResponse>("/auth/demo", { method: "POST" });
    localStorage.setItem(TOKEN_KEY, res.access_token);
    if (res.default_workspace_id) {
      localStorage.setItem(WORKSPACE_KEY, res.default_workspace_id);
    }
    setUser(res.user);
    await refreshWorkspaces();
  }, [refreshWorkspaces]);

  const register = useCallback(
    async (payload: { email: string; password: string; full_name: string; workspace_name?: string }) => {
      if (isSupabaseConfigured) {
        const supabase = getSupabaseClient();
        if (!supabase) throw new Error("Supabase client unavailable");
        const { data, error } = await supabase.auth.signUp({
          email: payload.email,
          password: payload.password,
          options: { data: { full_name: payload.full_name } },
        });
        if (error) throw new Error(error.message);
        if (data.session?.access_token) {
          localStorage.setItem(TOKEN_KEY, data.session.access_token);
          const profile = await apiFetch<Profile>("/auth/me");
          setUser(profile);
          const wsList = await refreshWorkspaces();
          if (wsList.length === 0) {
            await apiFetch<Workspace>("/workspaces", {
              method: "POST",
              body: JSON.stringify({ name: payload.workspace_name || `${payload.full_name}'s Workspace` }),
            });
            await refreshWorkspaces();
          }
        }
        return;
      }

      const res = await apiFetch<AuthResponse>("/auth/register", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      localStorage.setItem(TOKEN_KEY, res.access_token);
      if (res.default_workspace_id) {
        localStorage.setItem(WORKSPACE_KEY, res.default_workspace_id);
      }
      setUser(res.user);
      await refreshWorkspaces();
    },
    [refreshWorkspaces]
  );

  const logout = useCallback(async () => {
    try {
      if (isSupabaseConfigured) {
        const supabase = getSupabaseClient();
        await supabase?.auth.signOut();
      } else if (getStoredToken()) {
        await apiFetch("/auth/logout", { method: "POST" });
      }
    } catch {
      // Ignore logout API errors
    } finally {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(WORKSPACE_KEY);
      setUser(null);
      setWorkspaces([]);
      setActiveWorkspaceId(null);
    }
  }, []);

  const switchWorkspace = useCallback((workspaceId: string) => {
    setActiveWorkspaceId(workspaceId);
    localStorage.setItem(WORKSPACE_KEY, workspaceId);
  }, []);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;

  return (
    <AuthContext.Provider
      value={{
        user,
        workspaces,
        activeWorkspace,
        loading,
        authMode,
        login,
        loginDemo,
        register,
        logout,
        refreshWorkspaces,
        switchWorkspace,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
