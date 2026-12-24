from __future__ import annotations

import os
import re
from pathlib import Path
from uuid import UUID

import httpx

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("kovra.storage")


def sanitize_filename(filename: str) -> str:
    base = os.path.basename(filename or "document")
    cleaned = re.sub(r"[^a-zA-Z0-9._-]", "_", base)
    return cleaned[:160] or "document"


class StorageService:
    """Unified file storage adapter supporting Supabase Storage and safe local disk storage."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self.backend = self.settings.effective_storage_backend
        self.local_root = Path(self.settings.local_storage_dir).resolve()
        if self.backend == "local":
            self.local_root.mkdir(parents=True, exist_ok=True)

    def build_storage_path(self, workspace_id: UUID, document_id: UUID, filename: str) -> str:
        safe = sanitize_filename(filename)
        return f"{workspace_id}/{document_id}/{safe}"

    def _safe_local_file(self, storage_path: str) -> Path:
        target = (self.local_root / storage_path).resolve()
        if not str(target).startswith(str(self.local_root)):
            raise ValueError("Invalid storage path traversal attempt detected")
        return target

    async def upload_bytes(self, storage_path: str, content: bytes, content_type: str) -> str:
        if self.backend == "supabase":
            url = (
                f"{self.settings.supabase_url.rstrip('/')}"
                f"/storage/v1/object/{self.settings.supabase_storage_bucket}/{storage_path}"
            )
            headers = {
                "Authorization": f"Bearer {self.settings.supabase_service_role_key}",
                "apikey": self.settings.supabase_service_role_key,
                "Content-Type": content_type,
                "x-upsert": "true",
            }
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(url, content=content, headers=headers)
                if resp.status_code >= 400:
                    logger.error("supabase_storage_upload_failed", status=resp.status_code)
                    raise RuntimeError(f"Supabase Storage upload failed ({resp.status_code})")
            return storage_path

        file_path = self._safe_local_file(storage_path)
        file_path.parent.mkdir(parents=True, exist_ok=True)
        file_path.write_bytes(content)
        return storage_path

    async def download_bytes(self, storage_path: str) -> bytes:
        if self.backend == "supabase":
            url = (
                f"{self.settings.supabase_url.rstrip('/')}"
                f"/storage/v1/object/{self.settings.supabase_storage_bucket}/{storage_path}"
            )
            headers = {
                "Authorization": f"Bearer {self.settings.supabase_service_role_key}",
                "apikey": self.settings.supabase_service_role_key,
            }
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.get(url, headers=headers)
                if resp.status_code >= 400:
                    raise RuntimeError(f"Supabase Storage download failed ({resp.status_code})")
                return resp.content

        file_path = self._safe_local_file(storage_path)
        if not file_path.exists():
            raise FileNotFoundError(f"Stored file not found: {storage_path}")
        return file_path.read_bytes()

    async def delete(self, storage_path: str) -> None:
        if self.backend == "supabase":
            url = (
                f"{self.settings.supabase_url.rstrip('/')}"
                f"/storage/v1/object/{self.settings.supabase_storage_bucket}/{storage_path}"
            )
            headers = {
                "Authorization": f"Bearer {self.settings.supabase_service_role_key}",
                "apikey": self.settings.supabase_service_role_key,
            }
            try:
                async with httpx.AsyncClient(timeout=30.0) as client:
                    await client.delete(url, headers=headers)
            except Exception as exc:
                logger.warning("supabase_storage_delete_failed", error=str(exc))
            return

        file_path = self._safe_local_file(storage_path)
        if file_path.exists():
            file_path.unlink()
            # Clean empty parent dirs
            try:
                if file_path.parent != self.local_root and not any(file_path.parent.iterdir()):
                    file_path.parent.rmdir()
            except OSError:
                pass
