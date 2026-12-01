import { EditorPage } from "./report-editor";
export default async function ReportEditorRoute({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  return <main><EditorPage key={reportId} reportId={reportId} /></main>;
}
