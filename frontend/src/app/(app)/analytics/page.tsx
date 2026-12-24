"use client";

import React, { useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { AnalyticsOverview } from "@/lib/types";
import { Card, Select, Skeleton } from "@/components/ui/primitives";
import { formatCurrency, formatNumber } from "@/lib/utils";

export default function AnalyticsPage() {
  const { activeWorkspace } = useAuth();
  const [days, setDays] = useState(14);
  const [data, setData] = useState<AnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!activeWorkspace) return;
    setLoading(true);
    apiFetch<AnalyticsOverview>(`/analytics/overview?days=${days}`)
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [activeWorkspace, days]);

  const metrics = [
    { label: "Total Documents", value: formatNumber(data?.total_documents), detail: `${data?.completed_documents ?? 0} completed / ${data?.failed_documents ?? 0} failed` },
    { label: "Total Conversations", value: formatNumber(data?.total_conversations), detail: `${formatNumber(data?.total_questions)} questions asked` },
    { label: "Processed Chunks", value: formatNumber(data?.total_chunks), detail: `${formatNumber(data?.total_embeddings)} embedding jobs` },
    { label: "Total Tokens", value: formatNumber(data?.total_tokens), detail: `${formatNumber(data?.total_input_tokens)} in / ${formatNumber(data?.total_output_tokens)} out` },
    { label: "Estimated Expenditure", value: formatCurrency(data?.estimated_cost_usd), detail: `Across ${data?.active_users ?? 0} active user(s)` },
    { label: "Avg Response Latency", value: `${Math.round(data?.avg_latency_ms ?? 0)} ms`, detail: "End-to-end RAG + LLM" },
    { label: "Ingestion Success Rate", value: `${data?.processing_success_rate ?? 0}%`, detail: "Completed vs failed jobs" },
    { label: "Positive Feedback", value: data?.positive_feedback_rate !== null && data?.positive_feedback_rate !== undefined ? `${data.positive_feedback_rate}%` : "No ratings", detail: "Thumbs-up share" },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">AI Analytics</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Live telemetry aggregated directly from PostgreSQL usage logs, documents, messages, and feedback.
          </p>
        </div>
        <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))} aria-label="Time window">
          <option value="7">Last 7 days</option>
          <option value="14">Last 14 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </Select>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map((m) => (
          <Card key={m.label} className="p-5">
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-7 w-20" />
                <Skeleton className="h-3 w-32" />
              </div>
            ) : (
              <>
                <p className="text-xs font-medium text-muted-foreground">{m.label}</p>
                <p className="mt-2 text-2xl font-semibold tracking-tight">{m.value}</p>
                <p className="mt-1 text-xs text-muted-foreground">{m.detail}</p>
              </>
            )}
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold">Daily Questions &amp; Uploads</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.daily_usage || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => v.slice(5)} />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
                <Tooltip contentStyle={{ backgroundColor: "hsl(var(--card))", borderColor: "hsl(var(--border))", fontSize: 12 }} />
                <Area type="monotone" dataKey="questions" name="Questions" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.18} />
                <Area type="monotone" dataKey="uploads" name="Uploads" stroke="#10b981" fill="#10b981" fillOpacity={0.15} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold">Token Consumption Over Time</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.daily_usage || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => v.slice(5)} />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <Tooltip contentStyle={{ backgroundColor: "hsl(var(--card))", borderColor: "hsl(var(--border))", fontSize: 12 }} />
                <Bar dataKey="tokens" name="Tokens" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold">Average Response Latency (ms)</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.daily_usage || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => v.slice(5)} />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <Tooltip contentStyle={{ backgroundColor: "hsl(var(--card))", borderColor: "hsl(var(--border))", fontSize: 12 }} />
                <Area type="monotone" dataKey="avg_latency_ms" name="Latency (ms)" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.18} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold">Model Usage Breakdown</h2>
          {data && data.model_usage.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b text-muted-foreground">
                  <tr>
                    <th className="py-2 font-medium">Model / Event</th>
                    <th className="py-2 font-medium">Requests</th>
                    <th className="py-2 font-medium">Tokens</th>
                    <th className="py-2 text-right font-medium">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.model_usage.map((m) => (
                    <tr key={m.model}>
                      <td className="py-2.5 font-mono font-medium">{m.model}</td>
                      <td className="py-2.5">{formatNumber(m.requests)}</td>
                      <td className="py-2.5 font-mono">{formatNumber(m.tokens)}</td>
                      <td className="py-2.5 text-right font-mono">{formatCurrency(m.cost_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="py-12 text-center text-xs text-muted-foreground">
              No model usage events recorded yet in this window.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
