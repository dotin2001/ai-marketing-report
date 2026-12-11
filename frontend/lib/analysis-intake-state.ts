/** One in-memory durable intent. Never persisted or resumed by a render/effect. */
import { ReportApiError, invalidResponse } from "./api-client";
import type { IntakePreview } from "./analysis-intake-api";
import { getImportConfiguration, saveImportConfiguration, validateImport, type ImportConfiguration, type ImportSettings, type ImportValidation } from "./imports-api";
import { createReport, getReport, type CreateReportCommand, type ReportDetail } from "./reports-api";
import { attachCsv, type SourceDetail } from "./sources-api";

export type IntakeStep = "Creating report…" | "Uploading original CSV…" | "Checking current input…" | "Saving mapping…" | "Reading saved mapping…" | "Validating saved data…";
export interface PersistedReview { report: ReportDetail; source: SourceDetail; configuration: ImportConfiguration; validation: ImportValidation }
export function sameSettings(a: ImportSettings, b: ImportSettings) {
  const key = (x: ImportSettings) => JSON.stringify({ policy: x.normalization_policy_version, date: x.date_format, mappings: [...x.mappings].sort((a, b) => a.source_column_ordinal - b.source_column_ordinal) });
  return key(a) === key(b);
}
export class IntakeSession {
  readonly createKey = crypto.randomUUID();
  readonly uploadKey = crypto.randomUUID();
  readonly command: CreateReportCommand;
  readonly settings: ImportSettings;
  report: ReportDetail | null = null;
  source: SourceDetail | null = null;
  configuration: ImportConfiguration | null = null;
  validation: ImportValidation | null = null;
  private uncertainMapping = false;
  private inFlight = false;
  blocked = false;

  constructor(readonly file: File, readonly preview: IntakePreview) {
    if (preview.status !== "ready_for_review" || !preview.metadata.period || !preview.validation || preview.validation.confirmation_blocked) throw invalidResponse();
    this.command = { name: preview.metadata.name, period: { ...preview.metadata.period }, objectives: [preview.request] };
    this.settings = { normalization_policy_version: preview.normalization_policy_version, date_format: preview.date_format, mappings: preview.mappings.map(m => ({ ...m })) };
  }
  async advance(onStep: (step: IntakeStep) => void): Promise<PersistedReview> {
    if (this.inFlight || this.blocked) throw new ReportApiError(409, "revision_conflict", "Review the existing report before continuing.", false);
    this.inFlight = true;
    try {
      if (!this.report) { onStep("Creating report…"); this.report = await createReport(this.command, this.createKey); }
      if (!this.source) { onStep("Uploading original CSV…"); this.source = await attachCsv(this.report.id, this.file, this.uploadKey, () => {}); }
      if (this.source.report_id !== this.report.id || this.source.source_type !== "csv" || this.source.checksum_sha256 !== this.preview.file_checksum_sha256) throw new ReportApiError(409, "stale_input", "The uploaded source differs from the reviewed CSV. Open the partial report or restart explicitly.", false);
      onStep("Checking current input…");
      this.report = await getReport(this.report.id);
      if (this.report.current_source_id !== this.source.id || this.report.period.start_date !== this.command.period.start_date || this.report.period.end_date !== this.command.period.end_date || this.report.objectives.length !== 1 || this.report.objectives[0] !== this.command.objectives[0]) throw new ReportApiError(409, "stale_input", "The report input changed. Review the existing report before continuing.", false);
      if (this.uncertainMapping) {
        onStep("Reading saved mapping…");
        const current = await getImportConfiguration(this.report.id, this.source.id);
        if (current && (current.revision !== 1 || !sameSettings(current, this.settings))) throw new ReportApiError(409, "revision_conflict", "The saved mapping differs. Open the report to review the conflict.", false);
        this.configuration = current; this.uncertainMapping = false;
      }
      if (!this.configuration) {
        onStep("Saving mapping…"); this.uncertainMapping = true;
        this.configuration = await saveImportConfiguration(this.report.id, this.source.id, { ...this.settings, expected_revision: 0 });
        this.uncertainMapping = false;
      }
      onStep("Validating saved data…");
      this.validation = await validateImport(this.report.id, this.source.id, this.configuration.revision);
      const v = this.validation, c = this.configuration;
      if (v.configuration_id !== c.id || v.revision !== c.revision || v.source_checksum_sha256 !== this.preview.file_checksum_sha256 || v.period_start !== this.command.period.start_date || v.period_end !== this.command.period.end_date) throw new ReportApiError(409, "stale_input", "Saved validation no longer matches this intent. Review the existing report.", false);
      return { report: this.report, source: this.source, configuration: c, validation: v };
    } catch (cause) {
      if (cause instanceof ReportApiError && [404, 409].includes(cause.status)) this.blocked = true;
      throw cause;
    } finally { this.inFlight = false; }
  }
}
