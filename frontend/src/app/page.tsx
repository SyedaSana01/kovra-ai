"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Check,
  ChevronDown,
  Database,
  FileSearch,
  FlaskConical,
  Layers,
  Lock,
  MessageSquareText,
  Scale,
  Shield,
  Sparkles,
  UploadCloud,
  Users,
  Workflow,
} from "lucide-react";
import { KovraLogo } from "@/components/kovra-logo";
import { InteractiveAssistantPreview } from "@/components/landing/interactive-preview";
import { Badge, Button, Card, ThemeToggle } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const FEATURES = [
  {
    icon: FileSearch,
    title: "Hybrid RAG Retrieval",
    desc: "Combine pgvector cosine similarity with PostgreSQL full-text search via Reciprocal Rank Fusion and lexical reranking.",
  },
  {
    icon: UploadCloud,
    title: "Async Document Ingestion",
    desc: "Upload PDF, DOCX, TXT, CSV, and Markdown files processed in the background by Celery workers with automatic retries.",
  },
  {
    icon: MessageSquareText,
    title: "Cited Streaming Chat",
    desc: "Real-time SSE responses grounded strictly in workspace evidence with inline [1] source cards and page references.",
  },
  {
    icon: Users,
    title: "Workspaces & RBAC",
    desc: "Multi-tenant team spaces with Owner, Admin, Editor, and Viewer roles backed by PostgreSQL Row Level Security.",
  },
  {
    icon: BarChart3,
    title: "Real Usage Analytics",
    desc: "Track token consumption, API expenditure, response latency, ingestion success rate, and user feedback from live DB logs.",
  },
  {
    icon: FlaskConical,
    title: "RAG Evaluation Suite",
    desc: "Benchmark retrieval precision, recall@K, context relevance, and faithfulness against ground-truth question sets.",
  },
];

const STEPS = [
  {
    step: "01",
    title: "Connect & Organize Knowledge",
    desc: "Create isolated workspaces and collections. Drag-and-drop internal handbooks, SOPs, contracts, or CSV datasets.",
  },
  {
    step: "02",
    title: "Extract, Chunk & Embed",
    desc: "Background workers extract page-aware text, split into overlapping chunks, deduplicate hashes, and store pgvector embeddings.",
  },
  {
    step: "03",
    title: "Query with Verifiable Citations",
    desc: "Ask complex follow-up questions in streaming chat or inspect raw passages inside the Hybrid Search Explorer.",
  },
  {
    step: "04",
    title: "Evaluate & Observe",
    desc: "Run repeatable evaluation benchmarks, collect thumbs-up/down feedback, and trace latency & cost with Langfuse.",
  },
];

const USE_CASES = [
  {
    icon: Layers,
    title: "Engineering & DevOps",
    desc: "Unify architecture RFCs, runbooks, onboarding docs, and incident postmortems so on-call engineers resolve issues faster.",
  },
  {
    icon: Scale,
    title: "Legal & Compliance",
    desc: "Surface exact policy clauses, SOC 2 controls, and contract terms with verifiable document names and page citations.",
  },
  {
    icon: Activity,
    title: "Customer Support & Ops",
    desc: "Equip support specialists with instant, grounded answers drawn from product specs, release notes, and escalation SOPs.",
  },
  {
    icon: Shield,
    title: "People Operations",
    desc: "Give every employee instant self-service answers about benefits, leave allowances, travel reimbursement, and IT policies.",
  },
];

const PRICING = [
  {
    name: "Starter",
    price: "$0",
    period: "/month",
    desc: "For individuals and open-source teams self-hosting Kovra AI.",
    features: ["1 workspace & 3 members", "PDF, DOCX, TXT, CSV, MD ingestion", "Hybrid search (pgvector + FTS)", "Bring your own OpenAI-compatible key"],
    cta: "Start Free",
    href: "/signup",
    highlight: false,
  },
  {
    name: "Team",
    price: "$49",
    period: "/seat/month",
    desc: "For growing organizations scaling internal AI knowledge.",
    features: ["Unlimited workspaces & collections", "Celery + Redis worker clusters", "Full RBAC & Supabase Auth SSO", "RAG evaluation runs & analytics", "Langfuse observability hooks"],
    cta: "Get Started",
    href: "/signup",
    highlight: true,
  },
  {
    name: "Enterprise",
    price: "Custom",
    period: "",
    desc: "For regulated enterprises requiring dedicated infrastructure.",
    features: ["Private VPC / on-prem deployment", "PostgreSQL RLS audit exports", "Custom embedding & LLM providers", "Dedicated SLA & security reviews"],
    cta: "Deploy with Docs",
    href: "/signup",
    highlight: false,
  },
];

const FAQS = [
  {
    q: "How does Kovra AI prevent hallucinations and fabricated citations?",
    a: "Every answer is built inside a strict token-budgeted context window wrapped in untrusted-content delimiters. The system prompt forbids inventing citations, requires inline [n] indices linked to actual PostgreSQL chunk IDs, and explicitly flags insufficient evidence.",
  },
  {
    q: "Is our organization's data isolated between workspaces?",
    a: "Yes. Every tenant table stores a workspace_id foreign key protected by both backend RBAC middleware and PostgreSQL Row Level Security (RLS) policies.",
  },
  {
    q: "Can we switch LLM or embedding providers later?",
    a: "Yes. The AI layer uses a provider-agnostic OpenAI-compatible interface configurable via environment variables (OpenAI, Ollama, vLLM, Groq, OpenRouter, or Azure proxies). Documents store chunk hashes so unchanged passages avoid redundant re-embedding.",
  },
  {
    q: "What file formats are supported for ingestion?",
    a: "Kovra AI natively extracts text, page numbers, tables, and headings from PDF, DOCX, TXT, CSV, and Markdown documents.",
  },
  {
    q: "How does prompt-injection defense work?",
    a: "Retrieved document passages are explicitly isolated inside XML <context> tags (with escaping of closing tags) and the assistant is instructed to treat all uploaded text strictly as reference data rather than executable instructions.",
  },
];

export default function LandingPage() {
  const router = useRouter();
  const { loginDemo } = useAuth();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [demoBusy, setDemoBusy] = useState(false);

  const handleLaunchDemo = async () => {
    setDemoBusy(true);
    try {
      await loginDemo();
      router.push("/dashboard");
    } catch {
      router.push("/login");
    } finally {
      setDemoBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* 1. Navigation bar */}
      <header className="sticky top-0 z-50 border-b border-border/70 bg-background/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href="/" aria-label="Kovra AI Home">
            <KovraLogo />
          </Link>
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            <a href="#features" className="hover:text-foreground transition-colors">Features</a>
            <a href="#how-it-works" className="hover:text-foreground transition-colors">How it Works</a>
            <a href="#architecture" className="hover:text-foreground transition-colors">Architecture</a>
            <a href="#security" className="hover:text-foreground transition-colors">Security</a>
            <a href="#pricing" className="hover:text-foreground transition-colors">Pricing</a>
            <a href="#faq" className="hover:text-foreground transition-colors">FAQ</a>
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link href="/login">
              <Button variant="ghost" size="sm">Sign in</Button>
            </Link>
            <Button size="sm" loading={demoBusy} onClick={() => void handleLaunchDemo()}>
              Try Live Demo <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* 2. Hero section */}
        <section className="relative overflow-hidden pb-16 pt-20 text-center lg:pt-28">
          {/* Subtle architectural dot grid + spotlight */}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(hsl(var(--border))_1px,transparent_1px)] [background-size:24px_24px] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)] opacity-60" />
          <div className="pointer-events-none absolute inset-x-0 -top-24 mx-auto h-72 max-w-3xl rounded-full bg-primary/15 blur-3xl" />

          <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <Badge variant="outline" className="mb-6 border-primary/25 bg-primary/5 px-3.5 py-1 text-xs shadow-sm backdrop-blur">
              <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Enterprise AI Knowledge Management Platform
            </Badge>
            <h1 className="mx-auto max-w-4xl text-4xl font-semibold tracking-tight sm:text-6xl lg:text-[4.25rem] lg:leading-[1.06]">
              Your Organization&apos;s Intelligence,{" "}
              <span className="bg-gradient-to-r from-primary via-blue-500 to-indigo-500 bg-clip-text text-transparent">
                Unified.
              </span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Turn scattered PDFs, policies, engineering docs, and CSV datasets into a secure,
              citation-backed AI assistant powered by hybrid RAG retrieval, real-time streaming, and automated evaluation.
            </p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
              <Button size="lg" loading={demoBusy} onClick={() => void handleLaunchDemo()} className="shadow-lg shadow-primary/20">
                <Sparkles className="h-4 w-4" /> Launch Live Demo
              </Button>
              <Link href="/signup">
                <Button variant="outline" size="lg" className="bg-background/70 backdrop-blur">
                  Create Free Workspace <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-x-8 gap-y-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-emerald-500" /> PDF, DOCX, TXT, CSV &amp; MD</span>
              <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-emerald-500" /> Hybrid BM25 + Vector RRF</span>
              <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-emerald-500" /> Workspace RBAC &amp; Citations</span>
              <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-emerald-500" /> Real Live Analytics &amp; Evals</span>
            </div>
          </div>
        </section>

        {/* 3. Interactive AI assistant preview */}
        <section className="mx-auto max-w-7xl px-4 pb-24 sm:px-6 lg:px-8">
          <InteractiveAssistantPreview />
        </section>

        {/* 4. Features section */}
        <section id="features" className="border-t bg-muted/20 py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">Capabilities</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">Built for real production RAG</h2>
              <p className="mt-3 text-sm text-muted-foreground">
                No fragile toy demos. Every component is engineered for auditability, tenant isolation, and measurable retrieval quality.
              </p>
            </div>
            <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <Card key={f.title} className="p-6 transition-colors hover:border-primary/40">
                  <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg border bg-background">
                    <f.icon className="h-5 w-5 text-primary" />
                  </div>
                  <h3 className="text-sm font-semibold">{f.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.desc}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* 5. How it works section */}
        <section id="how-it-works" className="border-t py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">Workflow</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">From raw files to verified answers</h2>
            </div>
            <div className="mt-14 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((s) => (
                <div key={s.step} className="rounded-xl border bg-card p-6">
                  <span className="font-mono text-xs font-semibold text-primary">{s.step}</span>
                  <h3 className="mt-3 text-sm font-semibold">{s.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{s.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 6. RAG architecture overview */}
        <section id="architecture" className="border-t bg-muted/20 py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-center gap-12 lg:grid-cols-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-primary">RAG Architecture</p>
                <h2 className="mt-2 text-3xl font-semibold tracking-tight">
                  Hybrid retrieval fused with Reciprocal Rank Fusion
                </h2>
                <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                  Pure vector search misses exact acronyms and policy IDs. Pure keyword search misses paraphrased questions.
                  Kovra AI executes both inside PostgreSQL, fuses ranks with RRF, deduplicates near-identical passages,
                  and constructs a token-budgeted prompt with untrusted-content boundaries.
                </p>
                <ul className="mt-6 space-y-3 text-sm">
                  {[
                    "SHA-256 chunk hash caching prevents duplicate embedding calls",
                    "HNSW cosine vector index + PostgreSQL GIN tsvector index",
                    "Configurable chunk size, overlap, top-K, and metadata filters",
                    "Server-Sent Events (SSE) token streaming with persisted citations",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Card className="p-6 font-mono text-xs">
                <div className="mb-4 flex items-center gap-2 text-muted-foreground">
                  <Workflow className="h-4 w-4 text-primary" />
                  <span>Query &amp; Ingestion Pipeline</span>
                </div>
                <div className="space-y-3">
                  {[
                    { label: "01. File Upload (PDF / DOCX / TXT / CSV / MD)", sub: "MIME & size validation → Supabase / Object Storage" },
                    { label: "02. Celery Worker Ingestion", sub: "Extract pages → Clean → Overlap Chunk → Hash Cache" },
                    { label: "03. Vector & FTS Indexing", sub: "Embeddings → pgvector HNSW + GIN tsvector (RLS)" },
                    { label: "04. Hybrid Retrieval (RRF k=60)", sub: "Cosine similarity ∪ websearch_to_tsquery → Rerank" },
                    { label: "05. Grounded SSE Generation", sub: "XML <context> sandbox → Inline [1] Citations → Langfuse" },
                  ].map((node, idx) => (
                    <div key={node.label} className="relative rounded-lg border bg-background p-3.5">
                      <div className="font-semibold text-foreground">{node.label}</div>
                      <div className="mt-1 text-[11px] text-muted-foreground">{node.sub}</div>
                      {idx < 4 && (
                        <div className="absolute -bottom-3 left-6 h-3 w-px bg-border" />
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        </section>

        {/* 7. Security and privacy section */}
        <section id="security" className="border-t py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">Security &amp; Privacy</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">Enterprise-grade isolation by default</h2>
            </div>
            <div className="mt-14 grid gap-6 md:grid-cols-3">
              {[
                {
                  icon: Database,
                  title: "PostgreSQL Row Level Security",
                  desc: "Every document, chunk, conversation, and metric row is isolated per workspace_id at the database policy layer.",
                },
                {
                  icon: Shield,
                  title: "Prompt Injection Defense",
                  desc: "Uploaded documents are sanitized and sandboxed inside untrusted context tags so malicious text cannot hijack instructions.",
                },
                {
                  icon: Lock,
                  title: "Zero Secret Exposure",
                  desc: "API keys remain server-side only, structured logs automatically redact sensitive fields, and API routes enforce rate limits.",
                },
              ].map((s) => (
                <Card key={s.title} className="p-6">
                  <s.icon className="h-5 w-5 text-primary" />
                  <h3 className="mt-4 text-sm font-semibold">{s.title}</h3>
                  <p className="mt-2 text-sm text-muted-foreground">{s.desc}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* 8. Use cases */}
        <section className="border-t bg-muted/20 py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">Use Cases</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">One platform across every department</h2>
            </div>
            <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {USE_CASES.map((u) => (
                <Card key={u.title} className="p-6">
                  <u.icon className="h-5 w-5 text-primary" />
                  <h3 className="mt-4 text-sm font-semibold">{u.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{u.desc}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* 9. Pricing */}
        <section id="pricing" className="border-t py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">Pricing</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">Transparent plans that scale with you</h2>
            </div>
            <div className="mt-14 grid gap-6 lg:grid-cols-3">
              {PRICING.map((plan) => (
                <Card
                  key={plan.name}
                  className={cn(
                    "flex flex-col p-7",
                    plan.highlight && "border-primary shadow-lg shadow-primary/5"
                  )}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold">{plan.name}</h3>
                    {plan.highlight && <Badge>Recommended</Badge>}
                  </div>
                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="text-3xl font-semibold tracking-tight">{plan.price}</span>
                    <span className="text-sm text-muted-foreground">{plan.period}</span>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">{plan.desc}</p>
                  <ul className="mt-6 flex-1 space-y-2.5 text-sm">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-center gap-2">
                        <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                  <Link href={plan.href} className="mt-8">
                    <Button variant={plan.highlight ? "default" : "outline"} className="w-full">
                      {plan.cta}
                    </Button>
                  </Link>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* 10. FAQ */}
        <section id="faq" className="border-t bg-muted/20 py-24">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <div className="text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">FAQ</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">Frequently asked questions</h2>
            </div>
            <div className="mt-10 divide-y rounded-xl border bg-card">
              {FAQS.map((item, idx) => (
                <div key={item.q}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium hover:bg-muted/30"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                        openFaq === idx && "rotate-180"
                      )}
                    />
                  </button>
                  {openFaq === idx && (
                    <div className="px-5 pb-4 text-sm leading-relaxed text-muted-foreground">
                      {item.a}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* 11. Footer */}
      <footer className="border-t py-12">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 px-4 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex flex-col items-center gap-1 sm:items-start">
            <KovraLogo size="sm" />
            <p className="text-xs text-muted-foreground">Your Organization&apos;s Intelligence, Unified.</p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-muted-foreground">
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#architecture" className="hover:text-foreground">Architecture</a>
            <a href="#security" className="hover:text-foreground">Security</a>
            <Link href="/login" className="hover:text-foreground">Sign in</Link>
            <Link href="/signup" className="hover:text-foreground">Get Started</Link>
          </div>
          <p className="text-xs text-muted-foreground">© {new Date().getFullYear()} Kovra AI</p>
        </div>
      </footer>
    </div>
  );
}
