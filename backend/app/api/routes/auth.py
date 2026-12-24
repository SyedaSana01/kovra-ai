from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.config import get_settings
from app.core.exceptions import BadRequestError, ConflictError, UnauthorizedError
from app.core.security import (
    create_access_token,
    generate_secure_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.db.models import PasswordResetToken, Profile, Workspace, WorkspaceInvite, WorkspaceMember
from app.db.session import get_db
from app.schemas.schemas import (
    AuthResponse,
    ForgotPasswordRequest,
    LoginRequest,
    ProfileResponse,
    ProfileUpdateRequest,
    RegisterRequest,
    ResetPasswordRequest,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "workspace"
    return f"{slug}-{uuid4().hex[:6]}"


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest, session: AsyncSession = Depends(get_db)):
    email = payload.email.lower().strip()
    existing = (await session.execute(select(Profile).where(Profile.email == email))).scalar_one_or_none()
    if existing:
        raise ConflictError("An account with this email already exists")

    user = Profile(
        email=email,
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        auth_provider="local",
    )
    session.add(user)
    await session.flush()

    ws_name = (payload.workspace_name or f"{user.full_name.split()[0]}'s Workspace").strip()
    workspace = Workspace(
        name=ws_name,
        slug=_slugify(ws_name),
        description="Primary enterprise knowledge workspace",
        created_by=user.id,
    )
    session.add(workspace)
    await session.flush()

    session.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role="owner"))

    # Accept any pending workspace invites matching this email
    pending_invites = (
        await session.execute(
            select(WorkspaceInvite).where(
                WorkspaceInvite.email == email,
                WorkspaceInvite.accepted_at.is_(None),
            )
        )
    ).scalars().all()
    now = datetime.now(timezone.utc)
    for inv in pending_invites:
        exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
        if exp >= now:
            session.add(
                WorkspaceMember(workspace_id=inv.workspace_id, user_id=user.id, role=inv.role)
            )
            inv.accepted_at = now

    await session.commit()
    await session.refresh(user)

    token = create_access_token(user.id, user.email, user.full_name)
    return AuthResponse(
        access_token=token,
        user=ProfileResponse.model_validate(user),
        default_workspace_id=workspace.id,
    )


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest, session: AsyncSession = Depends(get_db)):
    email = payload.email.lower().strip()
    user = (await session.execute(select(Profile).where(Profile.email == email))).scalar_one_or_none()
    if not user or not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise UnauthorizedError("Invalid email or password")
    if not user.is_active:
        raise UnauthorizedError("Account is disabled")

    first_membership = (
        await session.execute(
            select(WorkspaceMember)
            .where(WorkspaceMember.user_id == user.id)
            .order_by(WorkspaceMember.created_at.asc())
            .limit(1)
        )
    ).scalar_one_or_none()

    token = create_access_token(user.id, user.email, user.full_name)
    return AuthResponse(
        access_token=token,
        user=ProfileResponse.model_validate(user),
        default_workspace_id=first_membership.workspace_id if first_membership else None,
    )


@router.post("/logout")
async def logout(_: Profile = Depends(get_current_user)):
    # Stateless JWT logout; client clears token (Supabase revokes session client-side)
    return {"message": "Logged out successfully"}


@router.post("/forgot-password")
async def forgot_password(payload: ForgotPasswordRequest, session: AsyncSession = Depends(get_db)):
    settings = get_settings()
    email = payload.email.lower().strip()
    user = (await session.execute(select(Profile).where(Profile.email == email))).scalar_one_or_none()
    response_data: dict = {
        "message": "If an account exists for that email, a password reset link has been generated."
    }
    if user and user.auth_provider == "local":
        raw_token = generate_secure_token(32)
        reset_rec = PasswordResetToken(
            user_id=user.id,
            token_hash=hash_token(raw_token),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.password_reset_expire_minutes),
        )
        session.add(reset_rec)
        await session.commit()
        # Only expose reset token in non-production dev/test mode since no SMTP server is attached
        if settings.app_env in ("development", "test"):
            response_data["dev_reset_token"] = raw_token
            response_data["dev_reset_url"] = f"{settings.frontend_url}/reset-password?token={raw_token}"
    return response_data


@router.post("/reset-password")
async def reset_password(payload: ResetPasswordRequest, session: AsyncSession = Depends(get_db)):
    t_hash = hash_token(payload.token)
    rec = (
        await session.execute(
            select(PasswordResetToken).where(PasswordResetToken.token_hash == t_hash)
        )
    ).scalar_one_or_none()
    now = datetime.now(timezone.utc)
    exp = rec.expires_at if (rec and rec.expires_at.tzinfo) else (rec.expires_at.replace(tzinfo=timezone.utc) if rec else None)
    if rec is None or rec.used_at is not None or (exp is not None and exp < now):
        raise BadRequestError("Invalid or expired password reset token")

    user = await session.get(Profile, rec.user_id)
    if user is None:
        raise BadRequestError("User account not found")

    user.password_hash = hash_password(payload.new_password)
    rec.used_at = now
    await session.commit()
    return {"message": "Password reset successfully. You may now sign in."}


@router.get("/me", response_model=ProfileResponse)
async def get_me(user: Profile = Depends(get_current_user)):
    return ProfileResponse.model_validate(user)


@router.patch("/me", response_model=ProfileResponse)
async def update_me(
    payload: ProfileUpdateRequest,
    user: Profile = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.job_title is not None:
        user.job_title = payload.job_title.strip()
    if payload.avatar_url is not None:
        user.avatar_url = payload.avatar_url.strip()
    await session.commit()
    await session.refresh(user)
    return ProfileResponse.model_validate(user)


@router.post("/change-password")
async def change_password(
    payload: dict,
    user: Profile = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    if user.auth_provider == "supabase":
        raise BadRequestError("Password changes for Supabase Auth accounts are managed via the authentication provider.")
    current_pw = str(payload.get("current_password") or "")
    new_pw = str(payload.get("new_password") or "")
    if len(new_pw) < 8:
        raise BadRequestError("New password must be at least 8 characters long.")
    if not user.password_hash or not verify_password(current_pw, user.password_hash):
        raise UnauthorizedError("Current password is incorrect")
    user.password_hash = hash_password(new_pw)
    await session.commit()
    return {"message": "Password changed successfully."}
