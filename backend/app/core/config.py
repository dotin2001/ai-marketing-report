"""Strict, redaction-safe runtime configuration."""

from __future__ import annotations

import os
import re
from typing import Any, Literal, Self
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import (
    BaseSettings,
    DotEnvSettingsSource,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)

from app.core.passwords import validate_password_hash

_FORBIDDEN_MARKERS = ("CHANGE_ME", "REPLACE_ME", "PLACEHOLDER")


def _reject_placeholder(value: str) -> str:
    upper_value = value.upper()
    if any(marker in upper_value for marker in _FORBIDDEN_MARKERS):
        raise ValueError("must not contain an example placeholder")
    return value


def _require_scheme(value: str, schemes: frozenset[str], setting_name: str) -> str:
    if urlsplit(value).scheme.lower() not in schemes:
        raise ValueError(f"{setting_name} uses an unsupported URL scheme")
    return value


class Settings(BaseSettings):
    """Configuration loaded only when an application instance is created."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="forbid",
        hide_input_in_errors=True,
        validate_default=True,
    )

    def __init__(self, **values: Any) -> None:
        # The workflow signal is deliberately inert outside its test child process.
        if os.environ.get("APP_ENV") == "test" and os.environ.get("AI_LOCAL_DISABLE_DOTENV") == "1":
            values.setdefault("_env_file", None)
        super().__init__(**values)

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        if isinstance(dotenv_settings, DotEnvSettingsSource):
            # The shared example also configures Alembic and isolated database tests.
            # Neither tool URL belongs in the web/worker runtime settings.
            dotenv_settings.env_vars = {
                key: value
                for key, value in dotenv_settings.env_vars.items()
                if key not in {"MIGRATION_DATABASE_URL", "TEST_DATABASE_URL"}
            }

        return init_settings, env_settings, dotenv_settings, file_secret_settings

    auth_mode: Literal["disabled", "local-password"] = Field(
        default="disabled", validation_alias="AUTH_MODE"
    )
    local_auth_username: str | None = Field(default=None, validation_alias="LOCAL_AUTH_USERNAME")
    local_auth_password_hash: SecretStr | None = Field(
        default=None, validation_alias="LOCAL_AUTH_PASSWORD_HASH"
    )
    auth_allowed_origin: str | None = Field(default=None, validation_alias="AUTH_ALLOWED_ORIGIN")

    @model_validator(mode="after")
    def validate_local_auth(self) -> Self:
        if self.auth_mode == "disabled":
            return self
        if self.app_env != "local":
            raise ValueError("AUTH_MODE local-password requires APP_ENV=local")
        if not self.local_auth_username or not re.fullmatch(
            r"[A-Za-z0-9._-]{1,100}", self.local_auth_username
        ):
            raise ValueError("LOCAL_AUTH_USERNAME must be a valid local username")
        if self.local_auth_password_hash is None:
            raise ValueError("LOCAL_AUTH_PASSWORD_HASH is required")
        validate_password_hash(self.local_auth_password_hash.get_secret_value())
        origin = self.auth_allowed_origin or ""
        if not re.fullmatch(r"http://(?:localhost|127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}", origin):
            raise ValueError("AUTH_ALLOWED_ORIGIN must be an exact loopback HTTP origin with port")
        port = urlsplit(origin).port
        if port is None or not 1 <= port <= 65535:
            raise ValueError("AUTH_ALLOWED_ORIGIN has an invalid port")
        return self

    app_env: Literal["local", "test", "development", "staging", "production"] = Field(
        validation_alias="APP_ENV"
    )
    app_host: str = Field(min_length=1, validation_alias="APP_HOST")
    app_port: int = Field(ge=1, le=65535, validation_alias="APP_PORT")
    health_check_timeout_seconds: float = Field(
        gt=0,
        le=10,
        validation_alias="HEALTH_CHECK_TIMEOUT_SECONDS",
    )
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = Field(
        validation_alias="LOG_LEVEL"
    )

    postgres_db: str = Field(min_length=1, validation_alias="POSTGRES_DB")
    postgres_user: str = Field(min_length=1, validation_alias="POSTGRES_USER")
    postgres_password: SecretStr = Field(validation_alias="POSTGRES_PASSWORD")
    database_url: SecretStr = Field(validation_alias="DATABASE_URL")

    redis_password: SecretStr = Field(validation_alias="REDIS_PASSWORD")
    redis_url: SecretStr = Field(validation_alias="REDIS_URL")
    analysis_publish_timeout_seconds: float = Field(
        default=3, gt=0, le=30, validation_alias="ANALYSIS_PUBLISH_TIMEOUT_SECONDS"
    )
    analysis_task_time_limit_seconds: int = Field(
        default=300, ge=10, le=3600, validation_alias="ANALYSIS_TASK_TIME_LIMIT_SECONDS"
    )
    analysis_stale_running_seconds: int = Field(
        default=600, ge=11, le=7200, validation_alias="ANALYSIS_STALE_RUNNING_SECONDS"
    )
    pdf_task_time_limit_seconds: int = Field(
        default=180, ge=10, le=3600, validation_alias="PDF_TASK_TIME_LIMIT_SECONDS"
    )
    pdf_stale_running_seconds: int = Field(
        default=360, ge=11, le=7200, validation_alias="PDF_STALE_RUNNING_SECONDS"
    )
    openai_api_key: SecretStr = Field(validation_alias="OPENAI_API_KEY")
    openai_model: str = Field(min_length=1, max_length=255, validation_alias="OPENAI_MODEL")
    openai_timeout_seconds: float = Field(gt=0, le=300, validation_alias="OPENAI_TIMEOUT_SECONDS")

    @model_validator(mode="after")
    def validate_analysis_timeouts(self) -> Self:
        if self.analysis_stale_running_seconds <= self.analysis_task_time_limit_seconds:
            raise ValueError("ANALYSIS_STALE_RUNNING_SECONDS must exceed task time limit")
        if self.openai_timeout_seconds >= self.analysis_task_time_limit_seconds - 5:
            raise ValueError("OPENAI_TIMEOUT_SECONDS must leave time for job completion")
        return self

    s3_endpoint_url: str = Field(validation_alias="S3_ENDPOINT_URL")
    s3_region: str = Field(min_length=1, validation_alias="S3_REGION")
    s3_access_key_id: SecretStr = Field(validation_alias="S3_ACCESS_KEY_ID")
    s3_secret_access_key: SecretStr = Field(validation_alias="S3_SECRET_ACCESS_KEY")
    s3_bucket: str = Field(
        min_length=3,
        max_length=63,
        pattern=r"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$",
        validation_alias="S3_BUCKET",
    )
    s3_use_ssl: bool = Field(validation_alias="S3_USE_SSL")
    source_csv_max_bytes: int = Field(
        gt=0,
        le=1_073_741_824,
        validation_alias="SOURCE_CSV_MAX_BYTES",
    )
    source_text_max_bytes: int = Field(
        default=1_048_576, gt=0, le=10_485_760, validation_alias="SOURCE_TEXT_MAX_BYTES"
    )
    source_csv_max_records: int = Field(
        default=100_000, gt=0, le=1_000_000, validation_alias="SOURCE_CSV_MAX_RECORDS"
    )
    source_preview_max_rows: int = Field(
        default=50, gt=0, le=1000, validation_alias="SOURCE_PREVIEW_MAX_ROWS"
    )
    source_preview_max_text_chars: int = Field(
        default=2000, gt=0, le=100_000, validation_alias="SOURCE_PREVIEW_MAX_TEXT_CHARS"
    )
    source_preview_max_cell_chars: int = Field(
        default=500, gt=0, le=10_000, validation_alias="SOURCE_PREVIEW_MAX_CELL_CHARS"
    )
    source_preview_max_response_bytes: int = Field(
        default=65_536, gt=0, le=1_048_576, validation_alias="SOURCE_PREVIEW_MAX_RESPONSE_BYTES"
    )
    generated_pdf_max_bytes: int = Field(
        gt=0,
        le=1_073_741_824,
        validation_alias="GENERATED_PDF_MAX_BYTES",
    )
    pdf_render_timeout_seconds: float = Field(
        default=30, gt=0, le=120, validation_alias="PDF_RENDER_TIMEOUT_SECONDS"
    )
    pdf_browser_executable_path: str | None = Field(
        default=None, validation_alias="PDF_BROWSER_EXECUTABLE_PATH"
    )
    object_storage_timeout_seconds: float = Field(
        gt=0,
        le=60,
        validation_alias="OBJECT_STORAGE_TIMEOUT_SECONDS",
    )
    report_cursor_signing_key: SecretStr = Field(validation_alias="REPORT_CURSOR_SIGNING_KEY")

    @field_validator("report_cursor_signing_key")
    @classmethod
    def validate_cursor_key(cls, value: SecretStr) -> SecretStr:
        raw = _reject_placeholder(value.get_secret_value())
        if len(raw.encode()) < 32:
            raise ValueError("REPORT_CURSOR_SIGNING_KEY must contain at least 32 bytes")
        return value

    @field_validator("pdf_browser_executable_path")
    @classmethod
    def validate_browser_path(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        if not os.path.isabs(value) or "\x00" in value:
            raise ValueError("PDF_BROWSER_EXECUTABLE_PATH must be an absolute path")
        return value

    @field_validator("openai_api_key")
    @classmethod
    def validate_openai_key(cls, value: SecretStr) -> SecretStr:
        raw = value.get_secret_value()
        if not raw.strip():
            raise ValueError("OPENAI_API_KEY must not be blank")
        _reject_placeholder(raw)
        return value

    @field_validator("openai_model")
    @classmethod
    def validate_openai_model(cls, value: str) -> str:
        if not value.strip() or value != value.strip():
            raise ValueError("OPENAI_MODEL must be a nonblank model identifier")
        return _reject_placeholder(value)

    @field_validator(
        "app_host",
        "postgres_db",
        "postgres_user",
        "s3_endpoint_url",
        "s3_region",
        "s3_bucket",
    )
    @classmethod
    def validate_public_strings(cls, value: str) -> str:
        return _reject_placeholder(value)

    @field_validator(
        "postgres_password",
        "database_url",
        "redis_password",
        "redis_url",
        "s3_access_key_id",
        "s3_secret_access_key",
    )
    @classmethod
    def validate_secrets(cls, value: SecretStr) -> SecretStr:
        _reject_placeholder(value.get_secret_value())
        return value

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: SecretStr) -> SecretStr:
        _require_scheme(
            value.get_secret_value(),
            frozenset({"postgresql", "postgresql+psycopg"}),
            "DATABASE_URL",
        )
        return value

    @field_validator("redis_url")
    @classmethod
    def validate_redis_url(cls, value: SecretStr) -> SecretStr:
        _require_scheme(value.get_secret_value(), frozenset({"redis", "rediss"}), "REDIS_URL")
        return value

    @field_validator("s3_endpoint_url")
    @classmethod
    def validate_s3_endpoint_url(cls, value: str) -> str:
        return _require_scheme(value, frozenset({"http", "https"}), "S3_ENDPOINT_URL")

    @model_validator(mode="after")
    def reject_non_local_insecure_storage(self) -> Self:
        if self.app_env in {"staging", "production"}:
            if not self.s3_use_ssl or urlsplit(self.s3_endpoint_url).scheme != "https":
                raise ValueError("non-local object storage must use HTTPS")
        return self

    @model_validator(mode="after")
    def validate_pdf_timeouts(self) -> Self:
        if self.pdf_stale_running_seconds <= self.pdf_task_time_limit_seconds:
            raise ValueError("PDF_STALE_RUNNING_SECONDS must exceed PDF_TASK_TIME_LIMIT_SECONDS")
        if (
            self.pdf_render_timeout_seconds + self.object_storage_timeout_seconds + 5
            >= self.pdf_task_time_limit_seconds
        ):
            raise ValueError("PDF task time limit must allow rendering, storage, and completion")
        return self
