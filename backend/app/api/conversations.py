"""Authenticated, owner-authorized conversation transport."""

from typing import Annotated, Any, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response

from app.api.conversation_schemas import (
    EXAMPLE_ID,
    AnswerTurn,
    ChoicesEnvelope,
    ConversationEnvelope,
    CreateTurn,
    MessagesEnvelope,
    ReceiptEnvelope,
    RetryTurn,
    TurnCommand,
    TurnEnvelope,
)
from app.api.dependencies import AuthenticatedPrincipal, get_authenticated_principal
from app.api.errors import APIError
from app.api.report_schemas import ErrorEnvelope
from app.db.repositories import ConcurrencyConflict, IdempotencyConflict, JobNotRetryable
from app.domain.assets import ResourceNotFound
from app.domain.conversations import ConversationConflict, ConversationServices, InvalidAnswer
from app.domain.reports import InvalidCursor


def services(request: Request) -> ConversationServices:
    return cast(ConversationServices, request.app.state.conversation_services)


Service = Annotated[ConversationServices, Depends(services)]
Principal = Annotated[AuthenticatedPrincipal, Depends(get_authenticated_principal)]
Key = Annotated[str, Header(alias="Idempotency-Key")]


async def authorize(report_id: UUID, principal: Principal, service: Service) -> None:
    try:
        await service.authorize(principal.id, report_id)
    except ResourceNotFound:
        raise APIError(404, "resource_not_found", "The requested resource was not found.") from None


errors: dict[int | str, dict[str, Any]] = {
    code: {"model": ErrorEnvelope} for code in (400, 401, 403, 404, 409, 422)
}
router = APIRouter(
    prefix="/api/v1/reports/{report_id}/conversation",
    tags=["conversation"],
    dependencies=[Depends(authorize)],
    responses=errors,
)

command_responses: dict[int | str, dict[str, Any]] = {
    status: {
        "headers": {
            "Idempotency-Replayed": {
                "description": "True when returning the original accepted command receipt.",
                "schema": {"type": "string", "enum": ["true"]},
            }
        },
        "content": {
            "application/json": {
                "example": {
                    "data": {
                        "id": EXAMPLE_ID,
                        "report_id": EXAMPLE_ID,
                        "turn_id": EXAMPLE_ID,
                        "step_id": EXAMPLE_ID,
                        "job_id": EXAMPLE_ID,
                        "conversation_revision": 1,
                        "turn_revision": 1,
                        "attempt_count": 1,
                    }
                }
            }
        },
    }
    for status in (200, 202)
}


def public_error(error: Exception) -> APIError:
    if isinstance(error, ResourceNotFound):
        return APIError(404, "resource_not_found", "The requested resource was not found.")
    if isinstance(error, InvalidCursor):
        return APIError(400, "invalid_cursor", "The cursor is invalid.")
    if isinstance(error, InvalidAnswer):
        return APIError(
            422,
            "validation_failed",
            "Review the request or the complete clarification answers.",
            details=[
                {
                    "path": [error.field],
                    "code": "invalid_field",
                    "message": "Submit the current allowed choices.",
                }
            ],
        )
    if isinstance(error, IdempotencyConflict):
        return APIError(
            409, "idempotency_conflict", "The idempotency key was used for another command."
        )
    if isinstance(error, JobNotRetryable):
        return APIError(409, "job_not_retryable", "The analysis job cannot be retried.")
    if isinstance(error, ConversationConflict):
        return APIError(
            409,
            error.code,
            "The conversation input or state has changed. Reload its current state.",
        )
    if isinstance(error, ConcurrencyConflict):
        return APIError(409, "revision_conflict", "The conversation input or state has changed.")
    return APIError(400, "invalid_request", "The request is invalid.")


HANDLED = (
    ResourceNotFound,
    InvalidCursor,
    InvalidAnswer,
    IdempotencyConflict,
    JobNotRetryable,
    ConversationConflict,
    ConcurrencyConflict,
    ValueError,
)


@router.get("", response_model=ConversationEnvelope)
async def detail(report_id: UUID, principal: Principal, service: Service) -> ConversationEnvelope:
    try:
        return ConversationEnvelope(data=await service.detail(principal.id, report_id))
    except HANDLED as error:
        raise public_error(error) from None


@router.get("/messages", response_model=MessagesEnvelope)
async def messages(
    report_id: UUID,
    principal: Principal,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    cursor: str | None = None,
) -> MessagesEnvelope:
    try:
        data, page = await service.messages(principal.id, report_id, limit, cursor)
        return MessagesEnvelope(data=data, page=page)
    except HANDLED as error:
        raise public_error(error) from None


@router.get("/turns/{turn_id}", response_model=TurnEnvelope)
async def turn(
    report_id: UUID, turn_id: UUID, principal: Principal, service: Service
) -> TurnEnvelope:
    try:
        return TurnEnvelope(data=await service.turn(principal.id, report_id, turn_id))
    except HANDLED as error:
        raise public_error(error) from None


@router.get("/turns/{turn_id}/questions/{question_id}/choices", response_model=ChoicesEnvelope)
async def choices(
    report_id: UUID,
    turn_id: UUID,
    question_id: UUID,
    principal: Principal,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    cursor: str | None = None,
    search: Annotated[str | None, Query(min_length=1, max_length=200)] = None,
) -> ChoicesEnvelope:
    try:
        data, page = await service.choices(
            principal.id, report_id, turn_id, question_id, limit, cursor, search
        )
        return ChoicesEnvelope(data=data, page=page)
    except HANDLED as error:
        raise public_error(error) from None


@router.post(
    "/turns",
    status_code=202,
    response_model=ReceiptEnvelope,
    responses={202: command_responses[202]},
)
async def create(
    report_id: UUID,
    command: CreateTurn,
    principal: Principal,
    service: Service,
    response: Response,
    idempotency_key: Key,
) -> ReceiptEnvelope:
    try:
        receipt, replay = await service.create(principal.id, report_id, command, idempotency_key)
    except HANDLED as error:
        raise public_error(error) from None
    if replay:
        response.headers["Idempotency-Replayed"] = "true"
    return ReceiptEnvelope(data=receipt)


async def mutate(
    service: ConversationServices,
    principal: AuthenticatedPrincipal,
    report_id: UUID,
    turn_id: UUID,
    command: AnswerTurn | RetryTurn | TurnCommand,
    response: Response,
    key: str,
    operation: str,
) -> ReceiptEnvelope:
    try:
        receipt, replay = await service.mutate(
            principal.id, report_id, turn_id, command, key, operation
        )
    except HANDLED as error:
        raise public_error(error) from None
    if replay:
        response.headers["Idempotency-Replayed"] = "true"
    return ReceiptEnvelope(data=receipt)


@router.post(
    "/turns/{turn_id}/answers",
    status_code=202,
    response_model=ReceiptEnvelope,
    responses={202: command_responses[202]},
)
async def answers(
    report_id: UUID,
    turn_id: UUID,
    command: AnswerTurn,
    principal: Principal,
    service: Service,
    response: Response,
    idempotency_key: Key,
) -> ReceiptEnvelope:
    return await mutate(
        service, principal, report_id, turn_id, command, response, idempotency_key, "answers"
    )


@router.post(
    "/turns/{turn_id}/abandon",
    response_model=ReceiptEnvelope,
    responses={200: command_responses[200]},
)
async def abandon(
    report_id: UUID,
    turn_id: UUID,
    command: TurnCommand,
    principal: Principal,
    service: Service,
    response: Response,
    idempotency_key: Key,
) -> ReceiptEnvelope:
    return await mutate(
        service, principal, report_id, turn_id, command, response, idempotency_key, "abandon"
    )


@router.post(
    "/turns/{turn_id}/retry",
    status_code=202,
    response_model=ReceiptEnvelope,
    responses={202: command_responses[202]},
)
async def retry(
    report_id: UUID,
    turn_id: UUID,
    command: RetryTurn,
    principal: Principal,
    service: Service,
    response: Response,
    idempotency_key: Key,
) -> ReceiptEnvelope:
    return await mutate(
        service, principal, report_id, turn_id, command, response, idempotency_key, "retry"
    )
