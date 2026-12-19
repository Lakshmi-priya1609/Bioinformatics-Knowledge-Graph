from datetime import datetime, timedelta, timezone
import secrets
import threading
import time

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import Settings, get_settings
from app.database.app_store import UserRecord, open_app_store

bearer_scheme = HTTPBearer(auto_error=False)
MIN_JWT_SECRET_BYTES = 32
ALLOWED_JWT_ALGORITHMS = {"HS256"}
_REVOKED_LOCK = threading.Lock()
_REVOKED_JTIS: dict[str, float] = {}
_USER_CACHE_LOCK = threading.Lock()
_USER_CACHE: dict[int, tuple[float, UserRecord]] = {}
_USER_CACHE_TTL_SECONDS = 15.0
_USER_CACHE_MAX_SIZE = 512


def _prune_revoked_jtis(now_ts: float) -> None:
    """Evict expired JTIs from the in-memory revocation map."""
    expired = [jti for jti, exp_ts in _REVOKED_JTIS.items() if exp_ts <= now_ts]
    for jti in expired:
        del _REVOKED_JTIS[jti]


def _validate_jwt_config(settings: Settings) -> str:
    """Ensure JWT signing secret length and algorithm belong to the hardened allowlist."""
    secret = settings.jwt_secret_key.strip()
    if len(secret.encode("utf-8")) < MIN_JWT_SECRET_BYTES:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="JWT_SECRET_KEY must be configured with at least 32 random bytes in backend/.env.",
        )
    alg = settings.jwt_algorithm.strip().upper()
    if alg not in ALLOWED_JWT_ALGORITHMS:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unsupported JWT algorithm configuration.",
        )
    return alg


def hash_password(password: str) -> str:
    """Hash a plaintext password securely using bcrypt."""
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against a stored bcrypt hash."""
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"), hashed_password.encode("utf-8")
        )
    except ValueError:
        return False


def create_access_token(user_id: int, email: str, settings: Settings) -> str:
    """Create a signed JWT access token using the configured secret key."""
    alg = _validate_jwt_config(settings)
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=settings.jwt_expire_minutes)
    payload = {
        "sub": str(user_id),
        "email": email,
        "jti": secrets.token_hex(16),
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=alg)


def decode_access_token(token: str, settings: Settings) -> dict:
    """Decode and validate a JWT access token."""
    _validate_jwt_config(settings)
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret_key,
            algorithms=list(ALLOWED_JWT_ALGORITHMS),
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    jti = payload.get("jti")
    now_ts = datetime.now(timezone.utc).timestamp()
    with _REVOKED_LOCK:
        _prune_revoked_jtis(now_ts)
        if jti and jti in _REVOKED_JTIS:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication token has been revoked.",
                headers={"WWW-Authenticate": "Bearer"},
            )
    return payload


def revoke_token(token: str, settings: Settings) -> None:
    """Revoke an active JWT access token until its natural expiration."""
    payload = decode_access_token(token, settings)
    jti = payload.get("jti")
    exp = float(payload.get("exp") or (datetime.now(timezone.utc).timestamp() + 7200))
    if jti:
        with _REVOKED_LOCK:
            _prune_revoked_jtis(datetime.now(timezone.utc).timestamp())
            _REVOKED_JTIS[str(jti)] = exp


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> UserRecord:
    """Require a valid Bearer JWT and return the authenticated User record."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please log in.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_access_token(credentials.credentials, settings)
    user_id = payload.get("sub")
    if not user_id or not str(user_id).isdigit():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed token subject.",
        )
    uid = int(user_id)
    now_mono = time.monotonic()
    with _USER_CACHE_LOCK:
        cached = _USER_CACHE.get(uid)
        if cached and cached[0] > now_mono:
            return cached[1]

    with open_app_store(request, settings) as store:
        user = store.get_user_by_id(uid)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account no longer exists.",
        )

    with _USER_CACHE_LOCK:
        if len(_USER_CACHE) >= _USER_CACHE_MAX_SIZE:
            oldest = min(_USER_CACHE, key=lambda k: _USER_CACHE[k][0])
            del _USER_CACHE[oldest]
        _USER_CACHE[uid] = (now_mono + _USER_CACHE_TTL_SECONDS, user)
    return user


def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> int | None:
    """
    Extract authenticated user_id from a Bearer token if present and valid,
    returning None for unauthenticated requests without opening a DB session unnecessarily.
    """
    if credentials is None or not credentials.credentials:
        return None
    if len(settings.jwt_secret_key.strip().encode("utf-8")) < MIN_JWT_SECRET_BYTES:
        return None
    try:
        payload = decode_access_token(credentials.credentials, settings)
        sub = payload.get("sub")
        return int(sub) if sub and str(sub).isdigit() else None
    except HTTPException:
        return None
