# Kovra Enterprise Security & Data Governance Handbook

## 1. Encryption & Key Management
All customer knowledge base files uploaded to Kovra AI are encrypted at rest using AES-256-GCM encryption via managed storage vaults. All network communication between clients, API gateways, workers, and PostgreSQL databases requires TLS 1.3 with automated certificate rotation every 90 days.

Workspace-level API keys and database credentials are stored exclusively inside environment secret managers and never exposed in browser bundles or structured application logs.

## 2. Multi-Tenant Workspace Isolation
Every database record belonging to a tenant carries a mandatory `workspace_id` foreign key. PostgreSQL Row Level Security (RLS) policies enforce strict isolation on all tables including `documents`, `document_chunks`, `conversations`, `messages`, `usage_logs`, and `evaluation_runs`.

Role-Based Access Control (RBAC) defines four explicit workspace roles:
- **Owner**: Full control over billing, workspace deletion, security settings, and member management.
- **Admin**: Manages members, invites, workspace RAG defaults, documents, and evaluations.
- **Editor**: Uploads, edits, reprocesses, and deletes documents; creates collections and evaluation datasets.
- **Viewer**: Read-only access to chat assistant, hybrid search explorer, analytics overview, and documents.

## 3. Incident Response & SLA Targets
Critical security incidents (Severity 1) involving suspected unauthorized access or data exposure must be acknowledged within 15 minutes and escalated immediately to the Security Engineering Lead. Containment measures begin within 30 minutes. Post-incident root cause analysis (RCA) reports are published to affected enterprise customers within 72 hours.

Standard API uptime SLA is 99.9% monthly, excluding scheduled maintenance windows announced at least 48 hours in advance.

## 4. Data Retention & Deletion Policy
Deleted documents are purged immediately from active PostgreSQL vector indexes (`document_chunks`) and object storage buckets. Encrypted backups rotate out permanently within 30 days. Customers may request full workspace data export in JSON and CSV formats at any time.
