"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  ChevronDown,
  FileSearch,
  Files,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Plus,
  Settings,
  X,
} from "lucide-react";
import { KovraLogo } from "@/components/kovra-logo";
import { Badge, Button, Skeleton, ThemeToggle } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/chat", label: "AI Chat", icon: MessageSquareText },
  { href: "/documents", label: "Documents", icon: Files },
  { href: "/search", label: "Search Explorer", icon: FileSearch },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/evaluations", label: "Evaluations", icon: FlaskConical },
  { href: "/settings", label: "Settings", icon: Settings },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, workspaces, activeWorkspace, loading, switchWorkspace, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [wsMenuOpen, setWsMenuOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="w-64 space-y-3">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      </div>
    );
  }

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b px-4">
        <Link href="/dashboard" onClick={() => setMobileOpen(false)}>
          <KovraLogo size="sm" />
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1 text-muted-foreground hover:text-foreground lg:hidden"
          aria-label="Close sidebar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Workspace Switcher */}
      <div className="relative border-b p-3">
        <button
          type="button"
          onClick={() => setWsMenuOpen((v) => !v)}
          className="flex w-full items-center justify-between rounded-lg border bg-muted/40 px-3 py-2 text-left text-xs transition-colors hover:bg-muted"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-foreground">
              {activeWorkspace?.name || "Select workspace"}
            </p>
            <p className="capitalize text-[10px] text-muted-foreground">
              Role: {activeWorkspace?.role || "member"}
            </p>
          </div>
          <ChevronDown className="ml-2 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
        {wsMenuOpen && (
          <div className="absolute left-3 right-3 top-[4.1rem] z-30 rounded-lg border bg-card p-1 shadow-lg">
            {workspaces.map((ws) => (
              <button
                key={ws.id}
                type="button"
                onClick={() => {
                  switchWorkspace(ws.id);
                  setWsMenuOpen(false);
                  window.location.reload();
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs hover:bg-accent",
                  ws.id === activeWorkspace?.id && "bg-accent font-medium"
                )}
              >
                <span className="truncate">{ws.name}</span>
                <Badge variant="secondary" className="capitalize text-[10px]">
                  {ws.role}
                </Badge>
              </button>
            ))}
            <div className="my-1 border-t" />
            <Link
              href="/settings?tab=workspace"
              onClick={() => {
                setWsMenuOpen(false);
                setMobileOpen(false);
              }}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs text-primary hover:bg-accent"
            >
              <Plus className="h-3.5 w-3.5" /> Create workspace
            </Link>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href));
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Footer Profile */}
      <div className="border-t p-3">
        <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/30 px-2.5 py-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium">{user.full_name}</p>
            <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
          </div>
          <div className="flex items-center gap-0.5">
            <ThemeToggle className="h-7 w-7" />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleLogout}
              aria-label="Sign out"
              className="h-7 w-7"
            >
              <LogOut className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 border-r bg-card lg:block">{sidebarContent}</aside>

      {/* Mobile sidebar drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-64 border-r bg-card">{sidebarContent}</aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b bg-background/80 px-4 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Menu className="h-5 w-5" />
          </button>
          <KovraLogo size="sm" />
          <ThemeToggle />
        </header>
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
