"""
CLI helper to seed realistic sample enterprise documents and an evaluation dataset
into an existing or newly created Kovra AI workspace.

Usage:
    python -m app.seed --email demo@kovra.ai --password ChangeMe123!
"""
from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path

from sqlalchemy import select

from app.core.security import hash_password
from app.db.models import (
    CollectionDocument,
    Document,
    DocumentCollection,
    EvaluationDataset,
    EvaluationItem,
    Profile,
    Workspace,
    WorkspaceMember,
)
from app.db.session import get_session_factory
from app.services.extraction import detect_file_type
from app.services.ingestion import ingest_document
from app.services.storage import StorageService

SAMPLE_DIR = Path(__file__).resolve().parents[2] / "sample_data"


async def seed_workspace(email: str, password: str, workspace_name: str) -> None:
    factory = get_session_factory()
    storage = StorageService()

    async with factory() as session:
        user = (await session.execute(select(Profile).where(Profile.email == email))).scalar_one_or_none()
        if user is None:
            user = Profile(
                email=email,
                full_name="Alex Rivera",
                job_title="Head of Knowledge Engineering",
                password_hash=hash_password(password),
                auth_provider="local",
            )
            session.add(user)
            await session.flush()

        membership = (
            await session.execute(select(WorkspaceMember).where(WorkspaceMember.user_id == user.id).limit(1))
        ).scalar_one_or_none()

        if membership:
            ws = await session.get(Workspace, membership.workspace_id)
        else:
            ws = Workspace(
                name=workspace_name,
                slug="kovra-enterprise-demo",
                description="Sample enterprise knowledge workspace with security, engineering, and HR docs.",
                created_by=user.id,
            )
            session.add(ws)
            await session.flush()
            session.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role="owner"))

        assert ws is not None

        # Create default collection
        col = (
            await session.execute(
                select(DocumentCollection).where(
                    DocumentCollection.workspace_id == ws.id,
                    DocumentCollection.name == "Company Handbook",
                )
            )
        ).scalar_one_or_none()
        if col is None:
            col = DocumentCollection(
                workspace_id=ws.id,
                name="Company Handbook",
                description="Core security, onboarding, and people operations documentation.",
                color="#2563eb",
                created_by=user.id,
            )
            session.add(col)
            await session.flush()

        # Upload sample documents
        for fname in ("security_handbook.md", "engineering_onboarding.md", "company_policies.csv"):
            fpath = SAMPLE_DIR / fname
            if not fpath.exists():
                continue
            existing_doc = (
                await session.execute(
                    select(Document).where(
                        Document.workspace_id == ws.id, Document.original_filename == fname
                    )
                )
            ).scalar_one_or_none()
            if existing_doc:
                continue

            raw = fpath.read_bytes()
            ftype = detect_file_type(fname) or "txt"
            doc = Document(
                workspace_id=ws.id,
                uploaded_by=user.id,
                title=fname.rsplit(".", 1)[0].replace("_", " ").title(),
                original_filename=fname,
                file_type=ftype,
                mime_type="text/markdown" if ftype == "md" else "text/csv",
                file_size_bytes=len(raw),
                storage_path="pending",
                storage_backend=storage.backend,
                status="UPLOADED",
                chunk_size=ws.default_chunk_size,
                chunk_overlap=ws.default_chunk_overlap,
            )
            session.add(doc)
            await session.flush()
            spath = storage.build_storage_path(ws.id, doc.id, fname)
            await storage.upload_bytes(spath, raw, doc.mime_type)
            doc.storage_path = spath
            session.add(CollectionDocument(collection_id=col.id, document_id=doc.id, added_by=user.id))
            await session.commit()

            # Trigger genuine ingestion pipeline (will clearly record FAILED if OPENAI_API_KEY missing)
            await ingest_document(session, doc.id)

        # Load evaluation dataset
        eval_file = SAMPLE_DIR / "eval_dataset.json"
        if eval_file.exists():
            data = json.loads(eval_file.read_text(encoding="utf-8"))
            ds = (
                await session.execute(
                    select(EvaluationDataset).where(
                        EvaluationDataset.workspace_id == ws.id,
                        EvaluationDataset.name == data["name"],
                    )
                )
            ).scalar_one_or_none()
            if ds is None:
                ds = EvaluationDataset(
                    workspace_id=ws.id,
                    name=data["name"],
                    description=data["description"],
                    created_by=user.id,
                )
                session.add(ds)
                await session.flush()
                for item in data["items"]:
                    session.add(
                        EvaluationItem(
                            workspace_id=ws.id,
                            dataset_id=ds.id,
                            question=item["question"],
                            expected_answer=item.get("expected_answer"),
                            expected_document_titles=item.get("expected_document_titles", []),
                        )
                    )
        await session.commit()
        print(f"Seeded workspace '{ws.name}' ({ws.id}) for user {email}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seed Kovra AI sample workspace")
    parser.add_argument("--email", default="demo@kovra.ai")
    parser.add_argument("--password", default="KovraDemo123!")
    parser.add_argument("--workspace", default="Acme Enterprise")
    args = parser.parse_args()
    asyncio.run(seed_workspace(args.email, args.password, args.workspace))
