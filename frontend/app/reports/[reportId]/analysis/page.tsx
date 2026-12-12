import { AnalysisPage } from "./report-analysis";
import { ConversationPanel } from "./conversation-panel";
export default async function ReportAnalysisRoute({ params, searchParams }: { params: Promise<{ reportId: string }>; searchParams: Promise<{ continueTurn?: string }> }) {
  const { reportId } = await params;
  const query = await searchParams;
  const continuationTurnId = query.continueTurn && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(query.continueTurn) ? query.continueTurn : undefined;
  return <main><AnalysisPage reportId={reportId}><ConversationPanel reportId={reportId} continuationTurnId={continuationTurnId} /></AnalysisPage></main>;
}
