from __future__ import annotations

from typing import Any

import pytest

from app.core.config import Settings


@pytest.fixture
def valid_settings_data() -> dict[str, Any]:
    return {
        "APP_ENV": "test",
        "AUTH_MODE": "disabled",
        "APP_HOST": "127.0.0.1",
        "APP_PORT": 8000,
        "HEALTH_CHECK_TIMEOUT_SECONDS": 0.1,
        "LOG_LEVEL": "INFO",
        "POSTGRES_DB": "marketing_reports",
        "POSTGRES_USER": "marketing_app",
        "POSTGRES_PASSWORD": "unit-postgres-password",
        "DATABASE_URL": "postgresql+psycopg://marketing_app:unit-postgres-password@127.0.0.1:5432/marketing_reports",
        "REDIS_PASSWORD": "unit-redis-password",
        "REDIS_URL": "redis://:unit-redis-password@127.0.0.1:6379/0",
        "S3_ENDPOINT_URL": "http://127.0.0.1:9000",
        "S3_REGION": "us-east-1",
        "S3_ACCESS_KEY_ID": "unit-minio-user",
        "S3_SECRET_ACCESS_KEY": "unit-minio-password",
        "S3_BUCKET": "marketing-reports-test",
        "S3_USE_SSL": False,
        "SOURCE_CSV_MAX_BYTES": 10_485_760,
        "GENERATED_PDF_MAX_BYTES": 26_214_400,
        "OBJECT_STORAGE_TIMEOUT_SECONDS": 10,
        "REPORT_CURSOR_SIGNING_KEY": "unit-test-report-cursor-signing-key-0001",
        "OPENAI_API_KEY": "unit-test-openai-key",
        "OPENAI_MODEL": "unit-test-model",
        "OPENAI_TIMEOUT_SECONDS": 60,
    }


@pytest.fixture
def settings(valid_settings_data: dict[str, Any]) -> Settings:
    return Settings(_env_file=None, **valid_settings_data)
