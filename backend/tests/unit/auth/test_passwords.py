from unittest.mock import patch

import pytest

from app.core.passwords import hash_password, main, validate_password_hash, verify_password


def test_hash_validation_and_password_verification() -> None:
    password = "a-long-local-password-123"
    encoded = hash_password(password)
    assert password not in encoded
    assert hash_password(password) != encoded
    assert validate_password_hash(encoded) == encoded
    assert verify_password(password, encoded)
    assert not verify_password("wrong", encoded)
    assert not verify_password("x" * 129, encoded)
    assert not verify_password(password, "invalid")
    for invalid in ("scrypt-v2$invalid", "plaintext", "scrypt-v1$" + "a" * 300):
        with pytest.raises(ValueError):
            validate_password_hash(invalid)
    for invalid in ("short", "x" * 129):
        with pytest.raises(ValueError):
            hash_password(invalid)


def test_interactive_helper_prints_only_hash(capsys: pytest.CaptureFixture[str]) -> None:
    with patch(
        "app.core.passwords.getpass.getpass",
        side_effect=["long-local-password", "long-local-password"],
    ):
        main()
    output = capsys.readouterr().out.strip()
    assert verify_password("long-local-password", output)
    with patch("app.core.passwords.getpass.getpass", side_effect=["one", "two"]):
        with pytest.raises(SystemExit, match="did not match"):
            main()
