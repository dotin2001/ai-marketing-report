import { VersionHistory } from "./version-history";
export default async function VersionHistoryRoute({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  return <main><VersionHistory key={reportId} reportId={reportId} /></main>;
}
