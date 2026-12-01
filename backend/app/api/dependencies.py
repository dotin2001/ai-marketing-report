"""Provider-neutral request dependencies."""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from fastapi import Request

from app.domain.assets import AssetServices
from app.domain.pdf_exports import PdfExportServices
from app.domain.reports import ReportServices
from app.domain.version_service import VersionServices


@dataclass(frozen=True, slots=True)
class AuthenticatedPrincipal:
    id: UUID


async def get_authenticated_principal(request: Request) -> AuthenticatedPrincipal:
    from app.api.auth import service
    from app.core.auth_sessions import COOKIE_NAME

    session = await service(request).authenticate(
        request.cookies.get(COOKIE_NAME),
        method=request.method,
        origin=request.headers.get("origin"),
        csrf=request.headers.get("x-csrf-token"),
    )
    return AuthenticatedPrincipal(UUID(session.principal_id))


def get_asset_services(request: Request) -> AssetServices:
    service: AssetServices = request.app.state.asset_services
    return service


def get_report_services(request: Request) -> ReportServices:
    service: ReportServices = request.app.state.report_services
    return service


def get_version_services(request: Request) -> VersionServices:
    service: VersionServices = request.app.state.version_services
    return service


def get_pdf_export_services(request: Request) -> PdfExportServices:
    service: PdfExportServices = request.app.state.pdf_export_services
    return service
