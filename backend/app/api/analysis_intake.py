"""Authenticated bounded multipart intake without durable side effects."""

from __future__ import annotations

import json
from collections.abc import AsyncGenerator
from typing import Annotated, Any, cast

from fastapi import APIRouter, Depends, Request, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import FormData, UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.api.analysis_intake_schemas import IntakeOptions, IntakePreviewEnvelope, IntakeRequest
from app.api.dependencies import AuthenticatedPrincipal, get_authenticated_principal
from app.api.errors import APIError
from app.api.report_schemas import ErrorEnvelope
from app.domain.analysis_intake import AnalysisIntakeService
from app.domain.import_review import ReviewResponseTooLarge
from app.processing.source_envelope import SourceEnvelopeError

router = APIRouter(prefix="/api/v1/analysis-intake", tags=["analysis-intake"])


def service(request: Request) -> AnalysisIntakeService:
    return cast(AnalysisIntakeService, request.app.state.analysis_intake_service)


def unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON field.")
        result[key] = value
    return result


@router.post(
    "/preview",
    response_model=IntakePreviewEnvelope,
    responses={status: {"model": ErrorEnvelope} for status in (401, 403, 413, 415, 422, 503, 500)},
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file", "request"],
                        "additionalProperties": False,
                        "properties": {
                            "file": {"type": "string", "format": "binary"},
                            "request": {"type": "string", "minLength": 1, "maxLength": 2000},
                            "options": {
                                "type": "string",
                                "description": "Strict JSON: mappings, date_format, period.",
                            },
                        },
                    }
                }
            },
        }
    },
)
async def preview(
    request: Request,
    response: Response,
    principal: Annotated[AuthenticatedPrincipal, Depends(get_authenticated_principal)],
    intake: Annotated[AnalysisIntakeService, Depends(service)],
) -> IntakePreviewEnvelope:
    response.headers["Cache-Control"] = "no-store"
    parser: MultiPartParser | None = None
    form: FormData | None = None
    try:
        if not request.headers.get("content-type", "").lower().startswith("multipart/form-data"):
            raise SourceEnvelopeError("unsupported_media_type")

        async def bounded_stream() -> AsyncGenerator[bytes, None]:
            size = 0
            async for chunk in request.stream():
                size += len(chunk)
                if size > intake.settings.source_csv_max_bytes + 32_768:
                    raise SourceEnvelopeError("payload_too_large")
                yield chunk

        parser = MultiPartParser(
            request.headers, bounded_stream(), max_files=2, max_fields=3, max_part_size=16_384
        )
        form = await parser.parse()
        names = [key for key, _ in form.multi_items()]
        if (
            len(names) != len(set(names))
            or set(names) - {"file", "request", "options"}
            or not {"file", "request"}.issubset(names)
        ):
            raise ValueError("Invalid multipart fields.")
        upload, text = form["file"], form["request"]
        if not isinstance(upload, UploadFile) or not isinstance(text, str):
            raise ValueError("Invalid field types.")
        command = IntakeRequest(request=text)
        options_text = form.get("options", "{}")
        if not isinstance(options_text, str):
            raise ValueError("Options must be JSON text.")
        options = IntakeOptions.model_validate(
            json.loads(options_text, object_pairs_hook=unique_object)
        )
        content = await upload.read(intake.settings.source_csv_max_bytes + 1)
        return await run_in_threadpool(
            intake.preview,
            content,
            upload.content_type or "",
            upload.filename or "",
            command,
            options,
        )
    except SourceEnvelopeError as exc:
        status = {
            "payload_too_large": 413,
            "unsupported_media_type": 415,
            "unsupported_encoding": 415,
        }.get(exc.code, 422)
        raise APIError(status, exc.code, "The CSV input is invalid.") from None
    except ReviewResponseTooLarge:
        raise APIError(
            413,
            "validation_response_too_large",
            "The complete validation result exceeds the response limit.",
        ) from None
    except ValidationError as exc:
        raise APIError(
            422,
            "validation_failed",
            "The intake fields are invalid.",
            details=[
                {
                    "code": "invalid_field",
                    "message": "This field is invalid.",
                    "path": list(e["loc"]),
                }
                for e in exc.errors(include_input=False, include_context=False)
            ],
        ) from None
    except (ValueError, MultiPartException):
        raise APIError(
            422,
            "validation_failed",
            "Provide one CSV, a nonblank request and valid options.",
            details=[
                {
                    "code": "invalid_field",
                    "message": "Check the intake fields.",
                    "path": ["file", "request", "options"],
                }
            ],
        ) from None
    except Exception:
        raise APIError(500, "internal_error", "The intake could not be processed.") from None
    finally:
        try:
            if form is not None:
                await form.close()
        finally:
            if parser is not None:
                # Also close spools if cancellation interrupts asynchronous form cleanup.
                for temporary in parser._files_to_close_on_error:
                    temporary.close()
