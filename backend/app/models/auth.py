from datetime import datetime
from pydantic import BaseModel, EmailStr, Field, field_validator


class UserRegisterRequest(BaseModel):
    """Payload for registering a new user account."""

    full_name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    institution: str = Field(default="", max_length=200)

    @field_validator("password")
    @classmethod
    def validate_password_complexity(cls, value: str) -> str:
        """Require uppercase, lowercase, and numeric characters."""
        if not any(ch.isupper() for ch in value) or not any(ch.islower() for ch in value) or not any(ch.isdigit() for ch in value):
            raise ValueError(
                "Password must include at least one uppercase letter, one lowercase letter, and one digit."
            )
        return value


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
