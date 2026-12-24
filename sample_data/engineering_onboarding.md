# Engineering Onboarding & Deployment Guide

## 1. Development Environment Setup
New engineers receive access to the GitHub repository, Staging Supabase project, and local Docker Compose configuration on Day 1. Core services run locally via `docker compose up --build`:
- PostgreSQL 16 with pgvector (`localhost:5432`)
- Redis 7 (`localhost:6379`)
- FastAPI Backend (`localhost:8000`)
- Celery Ingestion Worker
- Next.js Frontend (`localhost:3000`)

## 2. Pull Request & Code Review Standards
All pull requests require at least one approving review from a senior engineer, passing `pytest` backend tests, passing TypeScript type checks, and a clean Next.js production build. Direct pushes to `main` are blocked by branch protection rules.

## 3. RAG Chunking & Retrieval Standards
Our default chunking profile uses 800-character chunks with 120 characters of overlap, preserving document ID, original filename, page number, and section heading metadata. Hybrid retrieval merges pgvector cosine similarity and PostgreSQL `tsvector` full-text search using Reciprocal Rank Fusion (RRF, `k=60`).

Before shipping prompt changes or embedding model upgrades, engineers must run the baseline evaluation dataset and verify that Recall@6 remains above 0.80 and faithfulness does not regress.

## 4. On-Call Rotation
Production on-call shifts run weekly from Monday 09:00 UTC to Monday 09:00 UTC. Primary on-call engineers respond to PagerDuty alerts within 10 minutes during Severity 1 outages. Runbooks for worker queue backlogs and database connection pool saturation are located in the internal Operations collection.
