from __future__ import annotations

import io
from pathlib import Path

import pytest
from httpx import AsyncClient

SAMPLE_DIR = Path(__file__).resolve().parents[2] / "sample_data"


@pytest.mark.asyncio
async def test_health_endpoint(client: AsyncClient):
    resp = await client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "healthy"
    assert data["database"]["connected"] is True
    assert data["ai_providers"]["llm_configured"] is True


@pytest.mark.asyncio
async def test_full_auth_workspace_isolation_ingestion_rag_analytics_eval(client: AsyncClient):
    # 1. Register Owner A
    reg_a = await client.post(
        "/api/auth/register",
        json={
            "email": "alice@acme.com",
            "password": "StrongPassword1!",
            "full_name": "Alice Owner",
            "workspace_name": "Acme Corp",
        },
    )
    assert reg_a.status_code == 201, reg_a.text
    token_a = reg_a.json()["access_token"]
    ws_a = reg_a.json()["default_workspace_id"]
    headers_a = {"Authorization": f"Bearer {token_a}", "X-Workspace-Id": ws_a}

    # 2. Register Owner B (separate tenant)
    reg_b = await client.post(
        "/api/auth/register",
        json={
            "email": "bob@rival.com",
            "password": "StrongPassword2!",
            "full_name": "Bob Rival",
            "workspace_name": "Rival Inc",
        },
    )
    assert reg_b.status_code == 201
    token_b = reg_b.json()["access_token"]
    ws_b = reg_b.json()["default_workspace_id"]
    headers_b = {"Authorization": f"Bearer {token_b}", "X-Workspace-Id": ws_b}

    # 3. Verify Workspace Isolation: Bob cannot access Alice's workspace
    cross_ws = await client.get(
        "/api/documents",
        headers={"Authorization": f"Bearer {token_b}", "X-Workspace-Id": ws_a},
    )
    assert cross_ws.status_code == 403

    # 4. Create collection & upload real sample document into Acme Corp
    col_resp = await client.post(
        "/api/collections",
        json={"name": "Security", "description": "Security docs"},
        headers=headers_a,
    )
    assert col_resp.status_code == 201
    col_id = col_resp.json()["id"]

    md_bytes = (SAMPLE_DIR / "security_handbook.md").read_bytes()
    upload_resp = await client.post(
        "/api/documents/upload",
        headers=headers_a,
        data={"collection_id": col_id},
        files=[("files", ("security_handbook.md", io.BytesIO(md_bytes), "text/markdown"))],
    )
    assert upload_resp.status_code == 201, upload_resp.text
    doc_id = upload_resp.json()[0]["id"]

    # Reject invalid file type
    bad_upload = await client.post(
        "/api/documents/upload",
        headers=headers_a,
        files=[("files", ("script.exe", io.BytesIO(b"MZ"), "application/octet-stream"))],
    )
    assert bad_upload.status_code == 400

    # Background task executes synchronously in ASGI test transport after response
    doc_detail = await client.get(f"/api/documents/{doc_id}", headers=headers_a)
    assert doc_detail.status_code == 200
    assert doc_detail.json()["status"] == "COMPLETED"
    assert doc_detail.json()["chunk_count"] >= 1

    # Bob cannot read Alice's document even with his own workspace header
    bob_read_doc = await client.get(f"/api/documents/{doc_id}", headers=headers_b)
    assert bob_read_doc.status_code == 404

    # 5. Hybrid, semantic & keyword search
    search_resp = await client.post(
        "/api/search",
        headers=headers_a,
        json={"query": "AES-256-GCM encryption Severity 1", "mode": "hybrid", "collection_id": col_id, "top_k": 5},
    )
    assert search_resp.status_code == 200
    hits = search_resp.json()["hits"]
    assert len(hits) >= 1
    assert hits[0]["document_id"] == doc_id

    # 6. Non-streaming RAG Chat + Citations + Feedback
    chat_resp = await client.post(
        "/api/chat",
        headers=headers_a,
        json={
            "message": "What encryption standard and Severity 1 SLA do we follow?",
            "collection_id": col_id,
            "retrieval_mode": "hybrid",
            "stream": False,
        },
    )
    assert chat_resp.status_code == 200, chat_resp.text
    chat_data = chat_resp.json()
    conv_id = chat_data["conversation_id"]
    msg_id = chat_data["message"]["id"]
    assert "AES-256-GCM" in chat_data["message"]["content"]
    assert len(chat_data["message"]["citations"]) >= 1

    # Streaming SSE chat
    sse_resp = await client.post(
        "/api/chat",
        headers=headers_a,
        json={
            "message": "Summarize the RBAC roles.",
            "conversation_id": conv_id,
            "stream": True,
        },
    )
    assert sse_resp.status_code == 200
    assert "event: citations" in sse_resp.text
    assert "event: token" in sse_resp.text
    assert "event: done" in sse_resp.text

    # Feedback
    fb_resp = await client.post(
        "/api/feedback",
        headers=headers_a,
        json={"message_id": msg_id, "rating": 1, "comment": "Accurate citation"},
    )
    assert fb_resp.status_code == 201

    # 7. Real Analytics Overview
    analytics_resp = await client.get("/api/analytics/overview?days=7", headers=headers_a)
    assert analytics_resp.status_code == 200
    an = analytics_resp.json()
    assert an["total_documents"] == 1
    assert an["completed_documents"] == 1
    assert an["total_questions"] >= 2
    assert an["total_tokens"] > 0
    assert an["positive_feedback_rate"] == 100.0

    # 8. Evaluation Dataset & Run
    ds_resp = await client.post(
        "/api/evaluations/datasets",
        headers=headers_a,
        json={
            "name": "Smoke Eval",
            "description": "Integration test eval",
            "items": [
                {
                    "question": "What encryption standard protects customer files?",
                    "expected_answer": "AES-256-GCM encryption",
                    "expected_document_titles": ["security handbook"],
                }
            ],
        },
    )
    assert ds_resp.status_code == 201
    ds_id = ds_resp.json()["id"]

    run_resp = await client.post(
        "/api/evaluations/runs",
        headers=headers_a,
        json={"name": "Hybrid Test Run", "dataset_id": ds_id, "retrieval_mode": "hybrid", "top_k": 4},
    )
    assert run_resp.status_code == 201
    run_id = run_resp.json()["id"]

    run_detail = await client.get(f"/api/evaluations/runs/{run_id}", headers=headers_a)
    assert run_detail.status_code == 200
    assert run_detail.json()["status"] == "COMPLETED"
    assert run_detail.json()["avg_recall"] == 1.0

    # 9. RBAC check: invite viewer and confirm viewer cannot upload docs
    reg_viewer = await client.post(
        "/api/auth/register",
        json={"email": "viewer@acme.com", "password": "StrongPassword3!", "full_name": "Vera Viewer"},
    )
    assert reg_viewer.status_code == 201
    token_v = reg_viewer.json()["access_token"]

    inv_resp = await client.post(
        f"/api/workspaces/{ws_a}/invites",
        headers=headers_a,
        json={"email": "viewer@acme.com", "role": "viewer"},
    )
    assert inv_resp.status_code == 201

    viewer_upload = await client.post(
        "/api/documents/upload",
        headers={"Authorization": f"Bearer {token_v}", "X-Workspace-Id": ws_a},
        files=[("files", ("blocked.txt", io.BytesIO(b"nope"), "text/plain"))],
    )
    assert viewer_upload.status_code == 403

    # 10. Forgot & Reset Password flow
    forgot = await client.post("/api/auth/forgot-password", json={"email": "alice@acme.com"})
    assert forgot.status_code == 200
    reset_token = forgot.json()["dev_reset_token"]
    reset = await client.post(
        "/api/auth/reset-password",
        json={"token": reset_token, "new_password": "NewStrongPassword9!"},
    )
    assert reset.status_code == 200
    login_new = await client.post(
        "/api/auth/login", json={"email": "alice@acme.com", "password": "NewStrongPassword9!"}
    )
    assert login_new.status_code == 200

    # 11. Phase 2: Change password, Document download, Clear chat, Hallucination prevention, AI settings, MRR, Methodology, Security Headers, Delete workspace
    assert "x-request-id" in {k.lower() for k in login_new.headers.keys()}
    assert login_new.headers.get("x-content-type-options") == "nosniff"
    assert login_new.headers.get("x-frame-options") == "DENY"

    dl_ok = await client.get(f"/api/documents/{doc_id}/download", headers=headers_a)
    assert dl_ok.status_code == 200
    assert b"AES-256-GCM" in dl_ok.content

    dl_forbidden = await client.get(f"/api/documents/{doc_id}/download", headers=headers_b)
    assert dl_forbidden.status_code == 404

    meth = await client.get("/api/evaluations/methodology", headers=headers_a)
    assert meth.status_code == 200
    assert "mrr" in meth.json()["metrics"]
    assert run_detail.json()["avg_mrr"] == 1.0

    # Search with upload date filter
    future_search = await client.post(
        "/api/search",
        headers=headers_a,
        json={"query": "encryption", "date_from": "2099-01-01T00:00:00Z"},
    )
    assert future_search.status_code == 200
    assert future_search.json()["total_hits"] == 0

    # Hallucination prevention (unrelated query in empty workspace B)
    unrelated_chat = await client.post(
        "/api/chat",
        headers=headers_b,
        json={"message": "What is the secret Mars colonization budget?", "stream": False},
    )
    assert unrelated_chat.status_code == 200
    assert unrelated_chat.json()["message"]["insufficient_evidence"] is True

    # Workspace AI settings persistence
    ws_upd = await client.patch(
        f"/api/workspaces/{ws_a}",
        headers=headers_a,
        json={"default_retrieval_mode": "keyword", "default_temperature": 0.3},
    )
    assert ws_upd.status_code == 200
    assert ws_upd.json()["default_retrieval_mode"] == "keyword"
    assert ws_upd.json()["default_temperature"] == 0.3

    # Clear conversation messages
    clr = await client.delete(f"/api/conversations/{conv_id}/messages", headers=headers_a)
    assert clr.status_code == 204
    conv_after = await client.get(f"/api/conversations/{conv_id}", headers=headers_a)
    assert len(conv_after.json()["messages"]) == 0

    # Change password while authenticated
    cpw = await client.post(
        "/api/auth/change-password",
        headers=headers_a,
        json={"current_password": "NewStrongPassword9!", "new_password": "FinalStrongPassword0!"},
    )
    assert cpw.status_code == 200

    # Owner can delete secondary workspace; viewer cannot delete workspace
    ws_extra = await client.post("/api/workspaces", headers=headers_a, json={"name": "Disposable WS"})
    assert ws_extra.status_code == 201
    ws_extra_id = ws_extra.json()["id"]
    viewer_del = await client.delete(
        f"/api/workspaces/{ws_extra_id}",
        headers={"Authorization": f"Bearer {token_v}", "X-Workspace-Id": ws_extra_id},
    )
    assert viewer_del.status_code == 403
    owner_del = await client.delete(
        f"/api/workspaces/{ws_extra_id}",
        headers={"Authorization": f"Bearer {token_a}", "X-Workspace-Id": ws_extra_id},
    )
    assert owner_del.status_code == 204
