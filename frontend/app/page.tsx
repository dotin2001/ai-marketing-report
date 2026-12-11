import { ReportListing } from "./report-listing";
import { AnalysisIntake } from "./analysis-intake";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReportsPage({
  searchParams,
}: {
  searchParams?: Promise<{ created?: string }>;
}) {
  const params = await searchParams;
  const createdId = params?.created && UUID_PATTERN.test(params.created) ? params.created : undefined;
  return <main><AnalysisIntake /><section id="existing-reports" aria-label="Existing reports"><ReportListing createdId={createdId} secondary /></section></main>;
}

