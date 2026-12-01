import { describe, expect, it } from "vitest";
import { preview } from "@/lib/chart-preview";
import { metric, id } from "./editor-fixtures";
const chart = { chart_type: "bar" as const, scope: "report", metric_result_ids: [id(6), id(5)] };
describe("chart preview semantics and bounded exact scaling", () => {
  it("uses reference order and never modifies exact labels", () => { const a = metric({ value: "0.10" }), b = metric({ id: id(6), value: "0.20" }); const p = preview(chart, [a, b]); expect(p.coordinates).toEqual([100, 50]); expect(p.rows.map(m => m?.availability === "available" ? m.value : null)).toEqual(["0.20", "0.10"]); expect(a.availability === "available" && a.value).toBe("0.10"); });
  it.each(["metric_name", "scope", "unit", "currency", "period_start", "period_end", "canonical_data_identity", "calculation_version"])("falls back for incompatible %s", key => { const a = metric(), b = { ...metric({ id: id(6) }), [key]: "different" }; expect(preview(chart, [a, b]).coordinates).toBeNull(); });
  it.each(["table", "line", "bar"] as const)("supports %s with all-zero fallback", chart_type => { expect(preview({ ...chart, chart_type }, [metric({ value: "0" }), metric({ id: id(6), value: "0.000" })]).coordinates).toBeNull(); });
  it("renders compatible line values in declaration order and keeps tiny/huge exact strings", () => { for (const [a, b] of [["1e1000", "2e1000"], ["0." + "0".repeat(1000) + "1", "0." + "0".repeat(1000) + "2"]]) { const p = preview({ ...chart, chart_type: "line" }, [metric({ value: a }), metric({ id: id(6), value: b })]); expect(p.coordinates).toEqual([100, 50]); } });
  it.each(["-1", "NaN", "1e999999999", "9".repeat(5000)])("safely falls back for %s", value => { expect(preview(chart, [metric({ value }), metric({ id: id(6) })]).coordinates).toBeNull(); });
  it("never substitutes missing or unavailable references", () => { expect(preview(chart, [metric()]).rows[0]).toBeNull(); const unavailable = { ...metric({ id: id(6) }), availability: "unavailable" as const, unavailable_reason: "zero_denominator" as const, supporting_field: "impressions" }; expect(preview(chart, [metric(), unavailable]).reason).toMatch(/Unavailable/); });
});
