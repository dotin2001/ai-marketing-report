import type { IntakePreview } from "@/lib/analysis-intake-api";
import { configuration, preview, report, source, validation } from "./import-fixtures";

export const intake: IntakePreview = {
  status: "ready_for_review", confirmed: false, request: "Explain  growth\nwithout invented values",
  file_checksum_sha256: source.checksum_sha256, display_filename: "test.csv", total_records: 2,
  raw_preview: preview, mappings: configuration.mappings, date_format: null, normalization_policy_version: "normalize-v1",
  metadata: { name: "Explain growth", period: report.period, name_provenance: "request_prefix", period_provenance: "csv_date_extent" },
  questions: [], validation: { total_records: 2, accepted_row_count: 0, rejected_row_count: 0, row_count_explanation: "The whole revision awaits confirmation.", error_count: 0, warning_count: 0, confirmation_blocked: false, confirmed: false, issues: [], normalized_preview: validation.normalized_preview },
};
export function csvFile() { return new File(["date,campaign_name,currency,clicks\n2026-01-01,A,USD,0"], "test.csv", { type: "text/csv" }); }
export const intakeReport = { ...report, objectives: [intake.request] };
