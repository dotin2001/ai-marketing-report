import { AnalysisPage } from "./report-analysis";
export default async function ReportAnalysisRoute({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  return <main><AnalysisPage reportId={reportId} /></main>;
}
