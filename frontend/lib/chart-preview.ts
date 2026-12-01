import type { Chart, Metric } from "./editor-api";
export interface Preview { rows: (Metric | null)[]; coordinates: number[] | null; reason: string | null }
/** Bound decimal-string expansion before BigInt scaling. Values in the model stay untouched. */
function decimal(v: string): { coefficient: bigint; exponent: number } | null {
  if (v.length > 4096) return null;
  const m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(v); if (!m) return null;
  const exp = Number(m[3] ?? 0) - (m[2]?.length ?? 0);
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > 4096) return null;
  return { coefficient: BigInt(m[1] + (m[2] ?? "")), exponent: exp };
}
export function preview(chart: Pick<Chart, "chart_type" | "scope" | "metric_result_ids">, metrics: Metric[]): Preview {
  const map = new Map(metrics.map(m => [m.id, m]));
  const rows = chart.metric_result_ids.map(id => map.get(id) ?? null);
  const fallback = (reason: string): Preview => ({ rows, coordinates: null, reason });
  if (rows.length < 1 || rows.length > 8 || new Set(chart.metric_result_ids).size !== rows.length) return fallback("Select 1–8 unique metrics.");
  if (rows.some(m => !m)) return fallback("A metric reference is stale or unavailable. Remap or remove it.");
  if (chart.chart_type === "table") return fallback("Table presentation selected.");
  const available = rows.filter((m): m is Metric & { availability: "available" } => m?.availability === "available");
  if (available.length !== rows.length) return fallback("Unavailable metrics are shown in the table without a numeric value.");
  const first = available[0];
  const identity = (m: typeof first) => JSON.stringify([m.metric_name, m.scope, m.unit, m.currency, m.period_start, m.period_end, m.canonical_data_identity, m.calculation_version]);
  if (available.some(m => m.scope !== chart.scope || identity(m) !== identity(first))) return fallback("These metrics have incompatible definitions, scopes, units, currencies, periods or provenance.");
  const decimals = available.map(m => decimal(m.value)); if (decimals.some(d => !d)) return fallback("Exact values cannot be safely scaled; use the table.");
  const parts = decimals as NonNullable<ReturnType<typeof decimal>>[];
  const exponent = Math.min(...parts.map(d => d.exponent));
  if (parts.some(d => d.exponent - exponent > 4096)) return fallback("Exact values cannot be safely scaled; use the table.");
  const numbers = parts.map(d => d.coefficient * 10n ** BigInt(d.exponent - exponent)), max = numbers.reduce((a, b) => a > b ? a : b, 0n);
  if (max === 0n) return fallback("All values are zero; see exact values in the table.");
  return { rows, reason: null, coordinates: numbers.map(n => Number(n * 10000n / max) / 100) };
}
