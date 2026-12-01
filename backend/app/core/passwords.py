"""Fixed-cost local password hashes; run this module for interactive setup."""

from __future__ import annotations

import getpass
import hashlib
import hmac
import re
import secrets

_PATTERN = re.compile(r"scrypt-v1\$([0-9a-f]{32})\$([0-9a-f]{64})\Z")


def validate_password_hash(encoded: str) -> str:
    if _PATTERN.fullmatch(encoded) is None:
        raise ValueError("LOCAL_AUTH_PASSWORD_HASH must be a supported scrypt-v1 hash")
    return encoded


def _derive(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(
        password.encode(), salt=salt, n=32768, r=8, p=1, dklen=32, maxmem=64 * 1024 * 1024
    )


def hash_password(password: str) -> str:
    if not 15 <= len(password) <= 128:
        raise ValueError("Password must contain 15 to 128 characters")
    salt = secrets.token_bytes(16)
    return f"scrypt-v1${salt.hex()}${_derive(password, salt).hex()}"


def verify_password(password: str, encoded: str) -> bool:
    match = _PATTERN.fullmatch(encoded)
    if match is None or not 1 <= len(password) <= 128:
        return False
    return hmac.compare_digest(_derive(password, bytes.fromhex(match[1])).hex(), match[2])


def main() -> None:
    password = getpass.getpass("New local password (15-128 characters): ")
    confirmation = getpass.getpass("Confirm password: ")
    if password != confirmation:
        raise SystemExit("Passwords did not match")
    try:
        print(hash_password(password))
    except ValueError as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    main()
