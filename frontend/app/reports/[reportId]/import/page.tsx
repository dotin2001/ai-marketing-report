import { ImportPage } from "./report-import";

export default async function ReportImportRoute({ params, searchParams }: { params: Promise<{ reportId: string }>; searchParams: Promise<{ returnTo?: string; intentTurn?: string }> }) {
  const { reportId } = await params;
  const query = await searchParams;
  const intentTurn = query.intentTurn && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(query.intentTurn) ? query.intentTurn : undefined;
  return <main><ImportPage reportId={reportId} returnToAnalysis={query.returnTo === "analysis"} intentTurn={intentTurn} /></main>;
}
