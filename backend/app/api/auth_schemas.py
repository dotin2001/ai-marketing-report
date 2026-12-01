"""Public authentication contracts; session credentials never appear in JSON."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, SecretStr


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    username: str = Field(min_length=1, max_length=100)
    password: SecretStr = Field(min_length=1, max_length=128)


class SessionDetail(BaseModel):
    model_config = ConfigDict(extra="forbid")
    principal_id: UUID
    username: str
    expires_at: datetime
    csrf_token: str


class SessionEnvelope(BaseModel):
    data: SessionDetail


class LogoutDetail(BaseModel):
    signed_out: Literal[True] = True


class LogoutEnvelope(BaseModel):
    data: LogoutDetail = Field(default_factory=LogoutDetail)
