from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import WorkspaceContext, get_current_user, require_roles
from app.core.exceptions import BadRequestError, ConflictError, NotFoundError
from app.core.security import generate_secure_token
from app.db.models import Document, Profile, Workspace, WorkspaceInvite, WorkspaceMember
from app.db.session import get_db
from app.schemas.schemas import (
    InviteMemberRequest,
    UpdateMemberRoleRequest,
    WorkspaceCreateRequest,
    WorkspaceInviteResponse,
    WorkspaceMemberResponse,
    WorkspaceResponse,
    WorkspaceUpdateRequest,
)

router = APIRouter(prefix="/workspaces", tags=["Workspaces"])


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "workspace"
    return f"{slug}-{uuid4().hex[:6]}"


@router.get("", response_model=list[WorkspaceResponse])
async def list_workspaces(
    user: Profile = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    rows = (
        await session.execute(
            select(Workspace, WorkspaceMember.role)
            .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
            .where(WorkspaceMember.user_id == user.id)
            .order_by(Workspace.created_at.asc())
        )
    ).all()

    results: list[WorkspaceResponse] = []
    for ws, role in rows:
        m_count = int(
            (
                await session.execute(
                    select(func.count(WorkspaceMember.id)).where(WorkspaceMember.workspace_id == ws.id)
                )
            ).scalar_one()
        )
        d_count = int(
            (
                await session.execute(
                    select(func.count(Document.id)).where(Document.workspace_id == ws.id)
                )
            ).scalar_one()
        )
        results.append(
            WorkspaceResponse(
                id=ws.id,
                name=ws.name,
                slug=ws.slug,
                description=ws.description,
                default_llm_model=ws.default_llm_model,
                default_embedding_model=ws.default_embedding_model,
                default_chunk_size=ws.default_chunk_size,
                default_chunk_overlap=ws.default_chunk_overlap,
                default_top_k=ws.default_top_k,
                default_retrieval_mode=ws.default_retrieval_mode or "hybrid",  # type: ignore[arg-type]
                default_temperature=float(ws.default_temperature if ws.default_temperature is not None else 0.1),
                role=role,
                member_count=m_count,
                document_count=d_count,
                created_at=ws.created_at,
            )
        )
    return results


@router.post("", response_model=WorkspaceResponse, status_code=status.HTTP_201_CREATED)
async def create_workspace(
    payload: WorkspaceCreateRequest,
    user: Profile = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    if payload.default_chunk_overlap >= payload.default_chunk_size:
        raise BadRequestError("Chunk overlap must be smaller than chunk size")

    ws = Workspace(
        name=payload.name.strip(),
        slug=_slugify(payload.name),
        description=payload.description.strip(),
        default_chunk_size=payload.default_chunk_size,
        default_chunk_overlap=payload.default_chunk_overlap,
        default_top_k=payload.default_top_k,
        default_retrieval_mode=payload.default_retrieval_mode,
        default_temperature=payload.default_temperature,
        created_by=user.id,
    )
    session.add(ws)
    await session.flush()
    session.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role="owner"))
    await session.commit()
    await session.refresh(ws)

    return WorkspaceResponse(
        id=ws.id,
        name=ws.name,
        slug=ws.slug,
        description=ws.description,
        default_llm_model=ws.default_llm_model,
        default_embedding_model=ws.default_embedding_model,
        default_chunk_size=ws.default_chunk_size,
        default_chunk_overlap=ws.default_chunk_overlap,
        default_top_k=ws.default_top_k,
        default_retrieval_mode=ws.default_retrieval_mode or "hybrid",  # type: ignore[arg-type]
        default_temperature=float(ws.default_temperature if ws.default_temperature is not None else 0.1),
        role="owner",
        member_count=1,
        document_count=0,
        created_at=ws.created_at,
    )


@router.patch("/{workspace_id}", response_model=WorkspaceResponse)
async def update_workspace(
    workspace_id: UUID,
    payload: WorkspaceUpdateRequest,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin"])),
    session: AsyncSession = Depends(get_db),
):
    if ctx.workspace.id != workspace_id:
        raise NotFoundError("Workspace not found or mismatch with X-Workspace-Id")

    ws = ctx.workspace
    if payload.name is not None:
        ws.name = payload.name.strip()
    if payload.description is not None:
        ws.description = payload.description.strip()
    if payload.default_llm_model is not None:
        ws.default_llm_model = payload.default_llm_model.strip() or None
    if payload.default_embedding_model is not None:
        ws.default_embedding_model = payload.default_embedding_model.strip() or None
    if payload.default_chunk_size is not None:
        ws.default_chunk_size = payload.default_chunk_size
    if payload.default_chunk_overlap is not None:
        ws.default_chunk_overlap = payload.default_chunk_overlap
    if payload.default_top_k is not None:
        ws.default_top_k = payload.default_top_k
    if payload.default_retrieval_mode is not None:
        ws.default_retrieval_mode = payload.default_retrieval_mode
    if payload.default_temperature is not None:
        ws.default_temperature = payload.default_temperature

    if ws.default_chunk_overlap >= ws.default_chunk_size:
        raise BadRequestError("Chunk overlap must be smaller than chunk size")

    await session.commit()
    await session.refresh(ws)
    return WorkspaceResponse(
        id=ws.id,
        name=ws.name,
        slug=ws.slug,
        description=ws.description,
        default_llm_model=ws.default_llm_model,
        default_embedding_model=ws.default_embedding_model,
        default_chunk_size=ws.default_chunk_size,
        default_chunk_overlap=ws.default_chunk_overlap,
        default_top_k=ws.default_top_k,
        default_retrieval_mode=ws.default_retrieval_mode or "hybrid",  # type: ignore[arg-type]
        default_temperature=float(ws.default_temperature if ws.default_temperature is not None else 0.1),
        role=ctx.role,  # type: ignore[arg-type]
        created_at=ws.created_at,
    )


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_workspace(
    workspace_id: UUID,
    ctx: WorkspaceContext = Depends(require_roles(["owner"])),
    session: AsyncSession = Depends(get_db),
):
    if ctx.workspace.id != workspace_id:
        raise NotFoundError("Workspace not found or mismatch with X-Workspace-Id")
    await session.delete(ctx.workspace)
    await session.commit()


@router.get("/{workspace_id}/members", response_model=list[WorkspaceMemberResponse])
async def list_members(
    workspace_id: UUID,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin", "editor", "viewer"])),
    session: AsyncSession = Depends(get_db),
):
    if ctx.workspace.id != workspace_id:
        raise NotFoundError("Workspace not found")
    rows = (
        await session.execute(
            select(WorkspaceMember, Profile)
            .join(Profile, Profile.id == WorkspaceMember.user_id)
            .where(WorkspaceMember.workspace_id == workspace_id)
            .order_by(WorkspaceMember.created_at.asc())
        )
    ).all()
    return [
        WorkspaceMemberResponse(
            id=m.id,
            user_id=p.id,
            email=p.email,
            full_name=p.full_name,
            job_title=p.job_title,
            role=m.role,  # type: ignore[arg-type]
            created_at=m.created_at,
        )
        for m, p in rows
    ]


@router.post("/{workspace_id}/invites", response_model=WorkspaceInviteResponse, status_code=status.HTTP_201_CREATED)
async def invite_member(
    workspace_id: UUID,
    payload: InviteMemberRequest,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin"])),
    session: AsyncSession = Depends(get_db),
):
    if ctx.workspace.id != workspace_id:
        raise NotFoundError("Workspace not found")
    email = payload.email.lower().strip()

    # Check if user already exists — if so, attach immediately to workspace
    existing_user = (await session.execute(select(Profile).where(Profile.email == email))).scalar_one_or_none()
    if existing_user:
        already_member = (
            await session.execute(
                select(WorkspaceMember).where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.user_id == existing_user.id,
                )
            )
        ).scalar_one_or_none()
        if already_member:
            raise ConflictError("User is already a member of this workspace")
        session.add(
            WorkspaceMember(workspace_id=workspace_id, user_id=existing_user.id, role=payload.role)
        )

    invite = WorkspaceInvite(
        workspace_id=workspace_id,
        email=email,
        role=payload.role,
        token=generate_secure_token(24),
        invited_by=ctx.user.id,
        accepted_at=datetime.now(timezone.utc) if existing_user else None,
        expires_at=datetime.now(timezone.utc) + timedelta(days=7),
    )
    session.add(invite)
    await session.commit()
    await session.refresh(invite)
    return WorkspaceInviteResponse.model_validate(invite)


@router.get("/{workspace_id}/invites", response_model=list[WorkspaceInviteResponse])
async def list_invites(
    workspace_id: UUID,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin"])),
    session: AsyncSession = Depends(get_db),
):
    if ctx.workspace.id != workspace_id:
        raise NotFoundError("Workspace not found")
    invites = (
        await session.execute(
            select(WorkspaceInvite)
            .where(WorkspaceInvite.workspace_id == workspace_id)
            .order_by(WorkspaceInvite.created_at.desc())
        )
    ).scalars().all()
    return [WorkspaceInviteResponse.model_validate(i) for i in invites]


@router.patch("/{workspace_id}/members/{member_id}", response_model=WorkspaceMemberResponse)
async def update_member_role(
    workspace_id: UUID,
    member_id: UUID,
    payload: UpdateMemberRoleRequest,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin"])),
    session: AsyncSession = Depends(get_db),
):
    if ctx.workspace.id != workspace_id:
        raise NotFoundError("Workspace not found")
    member = await session.get(WorkspaceMember, member_id)
    if not member or member.workspace_id != workspace_id:
        raise NotFoundError("Workspace member not found")
    if member.role == "owner" and ctx.role != "owner":
        raise BadRequestError("Only an owner can modify another owner's role")
    member.role = payload.role
    await session.commit()
    await session.refresh(member)
    profile = await session.get(Profile, member.user_id)
    return WorkspaceMemberResponse(
        id=member.id,
        user_id=member.user_id,
        email=profile.email if profile else "",
        full_name=profile.full_name if profile else "",
        job_title=profile.job_title if profile else None,
        role=member.role,  # type: ignore[arg-type]
        created_at=member.created_at,
    )


@router.delete("/{workspace_id}/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    workspace_id: UUID,
    member_id: UUID,
    ctx: WorkspaceContext = Depends(require_roles(["owner", "admin"])),
    session: AsyncSession = Depends(get_db),
):
    if ctx.workspace.id != workspace_id:
        raise NotFoundError("Workspace not found")
    member = await session.get(WorkspaceMember, member_id)
    if not member or member.workspace_id != workspace_id:
        raise NotFoundError("Workspace member not found")
    if member.role == "owner":
        raise BadRequestError("Cannot remove workspace owner")
    await session.delete(member)
    await session.commit()
