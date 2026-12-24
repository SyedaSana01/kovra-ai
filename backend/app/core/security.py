from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

import bcrypt
import jwt
from jwt import PyJWKClient

from app.core.config import get_settings
from app.core.exceptions import UnauthorizedError

ROLE_RANK = {
    "viewer": 1,
    "editor": 2,
    "admin": 3,
    "owner": 4,
}


@dataclass(frozen=True)
class TokenPayload:
    user_id: UUID
    email: str | None
    full_name: str | None
    provider: str  # 'supabase' | 'local'
    raw_claims: dict[str, Any]


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    if not password_hash:
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def generate_secure_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_access_token(user_id: UUID, email: str, full_name: str = "") -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=settings.access_token_expire_minutes)
    payload = {
        "sub": str(user_id),
        "email": email,
        "user_metadata": {"full_name": full_name},
        "provider": "local",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "iss": "kovra-ai",
    }
    return jwt.encode(payload, settings.secret_key, algorithm="HS256")


_jwks_client_cache: dict[str, PyJWKClient] = {}


def _get_jwks_client(supabase_url: str) -> PyJWKClient:
    jwks_url = f"{supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
    if jwks_url not in _jwks_client_cache:
        _jwks_client_cache[jwks_url] = PyJWKClient(jwks_url)
    return _jwks_client_cache[jwks_url]


def decode_access_token(token: str) -> TokenPayload:
    settings = get_settings()
    if not token:
        raise UnauthorizedError("Missing bearer token")

    try:
        unverified_header = jwt.get_unverified_header(token)
        alg = unverified_header.get("alg", "HS256")
    except jwt.PyJWTError as exc:
        raise UnauthorizedError("Invalid token header") from exc

    claims: dict[str, Any] | None = None
    provider = "local"

    # Try Supabase Auth verification first when configured
    if settings.effective_auth_mode == "supabase" and settings.supabase_url:
        try:
            if alg in ("RS256", "ES256"):
                signing_key = _get_jwks_client(settings.supabase_url).get_signing_key_from_jwt(token)
                claims = jwt.decode(
                    token,
                    signing_key.key,
                    algorithms=[alg],
                    options={"verify_aud": False},
                )
            elif settings.supabase_jwt_secret:
                claims = jwt.decode(
                    token,
                    settings.supabase_jwt_secret,
                    algorithms=["HS256"],
                    options={"verify_aud": False},
                )
            provider = "supabase"
        except jwt.ExpiredSignatureError as exc:
            raise UnauthorizedError("Token has expired") from exc
        except jwt.PyJWTError as exc:
            # Do not silently fall back in strict supabase mode unless auth_mode=auto and issuer matches local
            if settings.auth_mode == "supabase":
                raise UnauthorizedError("Invalid authentication token") from exc

    if claims is None:
        try:
            claims = jwt.decode(
                token,
                settings.secret_key,
                algorithms=["HS256"],
                options={"verify_aud": False},
            )
            provider = claims.get("provider", "local")
        except jwt.ExpiredSignatureError as exc:
            raise UnauthorizedError("Token has expired") from exc
        except jwt.PyJWTError as exc:
            raise UnauthorizedError("Invalid authentication token") from exc

    sub = claims.get("sub")
    if not sub:
        raise UnauthorizedError("Token missing subject claim")

    try:
        user_id = UUID(str(sub))
    except ValueError as exc:
        raise UnauthorizedError("Token subject is not a valid UUID") from exc

    user_meta = claims.get("user_metadata") or {}
    full_name = user_meta.get("full_name") or user_meta.get("name") or claims.get("name")
    return TokenPayload(
        user_id=user_id,
        email=claims.get("email"),
        full_name=full_name,
        provider=provider,
        raw_claims=claims,
    )


def has_sufficient_role(user_role: str, required_roles: list[str]) -> bool:
    return user_role in required_roles
