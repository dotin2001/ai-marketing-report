import { VersionDetailPage } from "./version-detail";
export default async function SavedVersionRoute({ params }: { params: Promise<{ reportId: string; versionId: string }> }) {
  const { reportId, versionId } = await params;
  return <main><VersionDetailPage key={`${reportId}:${versionId}`} reportId={reportId} versionId={versionId} /></main>;
}
