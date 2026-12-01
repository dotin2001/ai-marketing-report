import { sections, type Collections, type Draft, type DraftPatch, type EditorReport, type Metric } from "./editor-api";
export const fields = ["narrative", "limitations", "claims", "charts"] as const;
export type Field = typeof fields[number];
export type Local<T> = Omit<T, "id"> & { id?: string; key: string };
export type Working = { [K in Field]: Local<Collections[K][number]>[] };
export interface SaveCommand { baseline: Draft; captured: Working; payload: DraftPatch; semantic: string }
export const clone = <T,>(v: T): T => structuredClone(v);
export const semantic = (r: EditorReport) => JSON.stringify([r.id, r.active_draft.id, r.current_source_id, r.current_dataset_id, r.current_metric_result_set_id, r.current_analysis_result_id, r.period, r.objectives]);
export function working(draft: Collections): Working { return Object.fromEntries(fields.map(field => [field, draft[field].map(item => ({ ...clone(item), key: crypto.randomUUID() }))])) as Working; }
/** Backend strips Unicode whitespace (including U+0085 and U+001C..001F). */
export const trim = (s: string) => s.replace(/^[\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/gu, "");
function value(field: Field, raw: object): object {
  const r = raw as Record<string, unknown>;
  const t = (k: string) => trim(r[k] as string);
  if (field === "narrative") return { section: r.section, content: t("content"), classification: r.classification };
  if (field === "limitations") return { content: t("content") };
  if (field === "claims") return { content: t("content"), classification: "user_claim", source_id: r.source_id };
  return { chart_type: r.chart_type, title: t("title"), scope: t("scope"), x_label: r.x_label === null ? null : t("x_label"), y_label: r.y_label === null ? null : t("y_label"), metric_result_ids: r.metric_result_ids };
}
export function normalized(field: Field, entries: readonly object[]): object[] {
  const result = entries.map(entry => value(field, entry));
  // Backend assigns ordinals within a fixed section order.
  return field === "narrative" ? sections.flatMap(section => result.filter(item => (item as { section: string }).section === section)) : result;
}
export const equal = (field: Field, a: readonly object[], b: readonly object[]) => JSON.stringify(normalized(field, a)) === JSON.stringify(normalized(field, b));
export const changed = (base: Collections, current: Working): Field[] => fields.filter(f => !equal(f, base[f], current[f]));
export function serialize(base: Draft, current: Working): DraftPatch {
  const result: DraftPatch = { expected_revision: base.revision };
  for (const field of changed(base, current)) {
    const items = current[field].map(item => {
      const v = value(field, item), previous = base[field].find(p => p.id === item.id);
      return previous && JSON.stringify(value(field, previous)) === JSON.stringify(v) ? { id: previous.id, ...v } : v;
    });
    Object.assign(result, { [field]: normalized(field, items).map((v, index) => {
      // Preserve identity after section grouping by matching original normalized entry.
      const entry = field === "narrative" ? sections.flatMap(s => items.filter(i => (i as { section?: string }).section === s))[index] : items[index];
      return "id" in entry ? { id: entry.id, ...v } : v;
    }) });
  }
  return result;
}
export function capture(base: Draft, current: Working, report: EditorReport): SaveCommand { return { baseline: clone(base), captured: clone(current), payload: serialize(base, current), semantic: semantic(report) }; }
export function acknowledge(command: SaveCommand, returned: Draft, current: Working): { baseline: Draft; current: Working } {
  const next = working(returned);
  for (const field of fields) {
    if (!equal(field, command.captured[field], current[field])) {
      // Keep later edits/removals/order and stable local keys; stale IDs are removed by serialize.
      Object.assign(next, { [field]: clone(current[field]) });
    } else {
      // Reuse keys for acknowledged rows so focus/selection are not stolen.
      const captured = field === "narrative" ? sections.flatMap(s => command.captured.narrative.filter(i => i.section === s)) : command.captured[field];
      next[field].forEach((item, i) => { if (captured[i]) item.key = captured[i].key; });
    }
  }
  return { baseline: returned, current: next };
}
export function reconcile(command: SaveCommand, report: EditorReport): "acknowledged" | "resubmit" | "conflict" {
  const next = report.active_draft;
  if (next.id !== command.baseline.id || semantic(report) !== command.semantic) return "conflict";
  if (next.revision === command.baseline.revision + 1 && fields.every(field => equal(field, next[field], command.payload[field] ?? command.baseline[field]))) return "acknowledged";
  if (next.revision === command.baseline.revision && fields.every(field => equal(field, next[field], command.baseline[field]))) return "resubmit";
  return "conflict";
}
export function move<T>(items: T[], index: number, delta: number): T[] { const next = [...items], target = index + delta; if (target < 0 || target >= next.length) return next; [next[index], next[target]] = [next[target], next[index]]; return next; }
export interface FieldIssue { field: Field; key: string; property: string; message: string }
export function validate(base: Draft, current: Working, metrics: Metric[]): FieldIssue[] {
  const errors: FieldIssue[] = [], metricMap = new Map(metrics.map(m => [m.id, m]));
  const issue = (field: Field, key: string, property: string, message: string) => errors.push({ field, key, property, message });
  for (const field of fields) {
    if (current[field].length > (field === "charts" ? 16 : 100)) issue(field, "", "", "Too many entries.");
    for (const item of current[field]) {
      if ("content" in item && ([...trim(item.content)].length < 1 || [...trim(item.content)].length > 2000)) issue(field, item.key, "content", "Enter 1–2000 characters.");
      if (field === "narrative" && "section" in item && !item.id && item.classification === null) issue(field, item.key, "classification", "Choose a classification.");
    }
  }
  if (changed(base, current).includes("charts")) for (const chart of current.charts) {
    for (const [property, max] of [["title", 160], ["scope", 64]] as const) if (!trim(chart[property]) || [...chart[property]].length > max) issue("charts", chart.key, property, `Enter 1–${max} characters.`);
    for (const property of ["x_label", "y_label"] as const) if ([...(chart[property] ?? "")].length > 80) issue("charts", chart.key, property, "Use at most 80 characters.");
    const ids = chart.metric_result_ids;
    if (ids.length < 1 || ids.length > 8 || new Set(ids).size !== ids.length || ids.some(id => !metricMap.has(id) || metricMap.get(id)?.scope !== trim(chart.scope))) issue("charts", chart.key, "metric_result_ids", "Choose 1–8 unique current metrics matching the chart scope.");
  }
  return errors;
}
