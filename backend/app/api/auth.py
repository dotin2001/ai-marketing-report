"""Local password authentication routes."""

from datetime import UTC, datetime
from typing import Any, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse

from app.api.auth_schemas import LoginRequest, LogoutEnvelope, SessionDetail, SessionEnvelope
from app.api.errors import APIError, api_error_handler
from app.core.auth_sessions import ABSOLUTE_SECONDS, COOKIE_NAME, AuthSession
from app.domain.authentication import AuthenticationService, unauthenticated

router = APIRouter(prefix="/api/v1/auth", tags=["authentication"])
_ERRORS: dict[int | str, dict[str, Any]] = {
    status: {"description": description}
    for status, description in (
        (401, "Authentication required"),
        (403, "Session protection failed"),
        (422, "Invalid fields"),
        (429, "Login throttled"),
        (503, "Authentication unavailable"),
    )
}


def service(request: Request) -> AuthenticationService:
    auth = getattr(request.app.state, "authentication", None)
    if auth is None:
        raise unauthenticated()
    return cast(AuthenticationService, auth)


def envelope(session: AuthSession) -> SessionEnvelope:
    return SessionEnvelope(
        data=SessionDetail(
            principal_id=UUID(session.principal_id),
            username=session.username,
            expires_at=datetime.fromtimestamp(session.expires_at, UTC),
            csrf_token=session.csrf_token,
        )
    )


async def json_login(request: Request) -> None:
    if (
        request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        != "application/json"
    ):
        raise APIError(415, "invalid_request", "Login requires JSON.")


@router.post(
    "/login",
    response_model=SessionEnvelope,
    responses={**_ERRORS, 415: {"description": "JSON required"}},
    dependencies=[Depends(json_login)],
)
async def login(command: LoginRequest, request: Request, response: Response) -> SessionEnvelope:
    token, session = await service(request).login(
        command.username,
        command.password.get_secret_value(),
        request.client.host if request.client else "unknown",
        request.headers.get("origin"),
    )
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=ABSOLUTE_SECONDS,
        httponly=True,
        samesite="strict",
        path="/api/v1",
        secure=False,
    )
    return envelope(session)


@router.get("/session", response_model=SessionEnvelope, responses=_ERRORS)
async def session_detail(request: Request, response: Response) -> SessionEnvelope:
    session = await service(request).authenticate(request.cookies.get(COOKIE_NAME))
    response.headers["Cache-Control"] = "no-store"
    return envelope(session)


@router.post("/logout", response_model=LogoutEnvelope, responses=_ERRORS)
async def logout(request: Request, response: Response) -> LogoutEnvelope | JSONResponse:
    token = request.cookies.get(COOKIE_NAME)
    auth = service(request)
    try:
        await auth.authenticate(
            token,
            method="POST",
            origin=request.headers.get("origin"),
            csrf=request.headers.get("x-csrf-token"),
        )
    except APIError as error:
        if error.status_code != 401:
            raise
        denied = await api_error_handler(request, error)
        denied.delete_cookie(COOKIE_NAME, path="/api/v1", httponly=True, samesite="strict")
        denied.headers["Cache-Control"] = "no-store"
        return denied
    assert token is not None
    await auth.logout(token)
    response.delete_cookie(COOKIE_NAME, path="/api/v1", httponly=True, samesite="strict")
    response.headers["Cache-Control"] = "no-store"
    return LogoutEnvelope()
