from fastapi import APIRouter, Depends, HTTPException, status

from app.config import Settings, get_settings
from app.database.app_store import AppDataStore, UserRecord, get_app_store
from app.models.auth import (
    AuthTokenResponse,
    UserLoginRequest,
    UserProfileResponse,
    UserRegisterRequest,
)
from app.utils.security import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _to_profile(user: UserRecord) -> UserProfileResponse:
    return UserProfileResponse(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        institution=user.institution,
        role=user.role,
        created_at=user.created_at,
    )


@router.post(
    "/register",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new researcher account",
)
def register_user(
    payload: UserRegisterRequest,
    store: AppDataStore = Depends(get_app_store),
    settings: Settings = Depends(get_settings),
) -> AuthTokenResponse:
    """Create a user with a bcrypt-hashed password and return a JWT."""
    normalized_email = payload.email.strip().lower()
    existing = store.get_user_by_email(normalized_email)
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = store.create_user(
        full_name=payload.full_name.strip(),
        email=normalized_email,
        hashed_password=hash_password(payload.password),
        institution=payload.institution.strip(),
        role=payload.role.strip() or "Academic Researcher",
    )

    token = create_access_token(user_id=user.id, email=user.email, settings=settings)
    return AuthTokenResponse(access_token=token, user=_to_profile(user))


@router.post(
    "/login",
    response_model=AuthTokenResponse,
    summary="Authenticate and receive a JWT access token",
)
def login_user(
    payload: UserLoginRequest,
    store: AppDataStore = Depends(get_app_store),
    settings: Settings = Depends(get_settings),
) -> AuthTokenResponse:
    """Verify credentials and issue a JWT token."""
    normalized_email = payload.email.strip().lower()
    user = store.get_user_by_email(normalized_email)
    if user is None or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    token = create_access_token(user_id=user.id, email=user.email, settings=settings)
    return AuthTokenResponse(access_token=token, user=_to_profile(user))


@router.get(
    "/profile",
    response_model=UserProfileResponse,
    summary="Get authenticated user's profile",
)
def get_profile(current_user: UserRecord = Depends(get_current_user)) -> UserProfileResponse:
    """Return profile details for the currently authenticated user."""
    return _to_profile(current_user)
