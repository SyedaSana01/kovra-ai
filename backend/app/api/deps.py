from __future__ import annotations

from dataclasses import dataclass
from typing import Callable
from uuid import UUID

from fastapi import Depends, Header
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ForbiddenError, UnauthorizedError
from app.core.security import decode_access_token, has_sufficient_role
from app.db.models import Profile, Workspace, WorkspaceMember
from app.db.session import get_db, set_rls_user_context

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class WorkspaceContext:
    user: Profile
    workspace: Workspace
    role: str


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    session: AsyncSession = Depends(get_db),
) -> Profile:
    if credentials is None or not credentials.credentials:
        raise UnauthorizedError("Missing Authorization Bearer token")

    token_data = decode_access_token(credentials.credentials)
    user = await session.get(Profile, token_data.user_id)

    # Auto-provision profile on first login when authenticated via Supabase Auth
    if user is None and token_data.provider == "supabase":
        email = token_data.email or f"{token_data.user_id}@supabase.local"
        existing_by_email = (
            await session.execute(select(Profile).where(Profile.email == email))
        ).scalar_one_or_none()
        if existing_by_email:
            user = existing_by_email
        else:
            user = Profile(
                id=token_data.user_id,
                email=email,
                full_name=token_data.full_name or email.split("@")[0],
                auth_provider="supabase",
            )
            session.add(user)
            await session.commit()
            await session.refresh(user)

    if user is None or not user.is_active:
        raise UnauthorizedError("User account not found or deactivated")

    await set_rls_user_context(session, user.id)
    return user


async def get_workspace_context(
    x_workspace_id: str | None = Header(default=None, alias="X-Workspace-Id"),
    user: Profile = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> WorkspaceContext:
    """Resolve active workspace from X-Workspace-Id header (or user's first workspace) and enforce membership."""
    membership: WorkspaceMember | None = None
    if x_workspace_id:
        try:
            ws_uuid = UUID(x_workspace_id)
        except ValueError as exc:
            raise ForbiddenError("Invalid X-Workspace-Id header") from exc
        membership = (
            await session.execute(
                select(WorkspaceMember).where(
                    WorkspaceMember.workspace_id == ws_uuid,
                    WorkspaceMember.user_id == user.id,
                )
            )
        ).scalar_one_or_none()
        if membership is None:
            raise ForbiddenError("You do not have access to this workspace")
    else:
        membership = (
            await session.execute(
                select(WorkspaceMember)
                .where(WorkspaceMember.user_id == user.id)
                .order_by(WorkspaceMember.created_at.asc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if membership is None:
            raise ForbiddenError("No workspace found for user. Create a workspace first.")

    workspace = await session.get(Workspace, membership.workspace_id)
    if workspace is None:
        raise ForbiddenError("Workspace not found")
    return WorkspaceContext(user=user, workspace=workspace, role=str(membership.role))


def require_roles(allowed_roles: list[str]) -> Callable:
    async def _checker(ctx: WorkspaceContext = Depends(get_workspace_context)) -> WorkspaceContext:
        if not has_sufficient_role(ctx.role, allowed_roles):
            raise ForbiddenError(
                f"This action requires one of these roles: {', '.join(allowed_roles)}"
            )
        return ctx

    return _checker
