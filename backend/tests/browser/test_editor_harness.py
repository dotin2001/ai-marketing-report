"""Fail-closed fixture validation never needs a running database."""

from __future__ import annotations

import pytest

from app.db.testing import UnsafeTestDatabaseError
from tests.browser.editor_server import target_url


def test_harness_refuses_shared_or_missing_database(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://localhost/shared")
    monkeypatch.delenv("TEST_DATABASE_URL", raising=False)
    with pytest.raises(UnsafeTestDatabaseError):
        target_url()
    monkeypatch.setenv("TEST_DATABASE_URL", "postgresql+psycopg://localhost/shared")
    with pytest.raises(UnsafeTestDatabaseError):
        target_url()
    monkeypatch.setenv("TEST_DATABASE_URL", "postgresql+psycopg://localhost/browser_test")
    monkeypatch.setenv("MIGRATION_DATABASE_URL", "postgresql+psycopg://localhost/other_test")
    with pytest.raises(RuntimeError, match="must match"):
        target_url()
    monkeypatch.setenv("MIGRATION_DATABASE_URL", "postgresql+psycopg://localhost/browser_test")
    assert target_url().endswith("browser_test")
    monkeypatch.setenv("APP_ENV", "local")
    with pytest.raises(UnsafeTestDatabaseError):
        target_url()
