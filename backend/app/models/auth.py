from datetime import datetime
from pydantic import BaseModel, EmailStr, Field


class UserRegisterRequest(BaseModel):
    """Payload for registering a new user account."""

    full_name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    institution: str = Field(default="", max_length=200)
    role: str = Field(default="Academic Researcher", max_length=60)


class UserLoginRequest(BaseModel):
    """Payload for authenticating an existing user."""

    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)


class UserProfileResponse(BaseModel):
    """Public user profile returned after auth or on /api/auth/profile."""

    id: int
    full_name: str
    email: EmailStr
    institution: str
    role: str
    created_at: datetime


class AuthTokenResponse(BaseModel):
    """JWT access token and user profile payload."""

    access_token: str
    token_type: str = "bearer"
    user: UserProfileResponse
