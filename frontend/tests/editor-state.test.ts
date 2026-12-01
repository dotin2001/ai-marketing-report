import { describe, expect, it } from "vitest";
import { acknowledge, capture, changed, move, reconcile, serialize, validate, working } from "@/lib/editor-state";
import { draft, id, report, metric } from "./editor-fixtures";
describe("editor state and immutable save command", () => {
  it("normalizes text and reverts to clean; IDs/keys never create dirty state", () => {
    const base = draft({ narrative: [{ id: id(9), section: "summary", content: "Résumé 😀", classification: null }] }), w = working(base);
    w.narrative[0].content = " \u0085Résumé 😀\u001f "; expect(changed(base, w)).toEqual([]);
    w.narrative[0].content = "new"; expect(changed(base, w)).toEqual(["narrative"]); w.narrative[0].content = base.narrative[0].content; expect(changed(base, w)).toEqual([]);
  });
  it("sends complete changed collections, retaining only unchanged IDs; clearing is explicit", () => {
    const base = draft({ limitations: [{ id: id(10), content: "First" }, { id: id(11), content: "Second" }], claims: [{ id: id(12), content: "claim", classification: "user_claim", source_id: id(20) }] }), w = working(base);
    w.limitations[1].content = "Changed"; w.limitations = move(w.limitations, 1, -1); w.claims = [];
    expect(serialize(base, w)).toEqual({ expected_revision: 1, limitations: [{ content: "Changed" }, { id: id(10), content: "First" }], claims: [] });
    expect(JSON.stringify(serialize(base, w))).not.toMatch(/source_id|ordinal|objectives|owner|metric|revision":2/);
  });
  it("groups narrative sections and preserves order inside each section", () => {
    const base = draft(), w = working(base);
    w.narrative = [{ key: "1", section: "findings", content: "f", classification: "hypothesis" }, { key: "2", section: "summary", content: "s", classification: "observation" }, { key: "3", section: "findings", content: "f2", classification: "user_claim" }];
    expect(serialize(base, w).narrative?.map(n => n.content)).toEqual(["s", "f", "f2"]);
  });
  it.each(["type", "remove", "reorder"])("keeps later %s work after acknowledgement", action => {
    const base = draft({ limitations: [{ id: id(10), content: "First" }, { id: id(11), content: "Second" }] }), w = working(base); w.limitations[0].content = "saved";
    const command = capture(base, w, report()), newer = structuredClone(w);
    if (action === "type") newer.limitations[0].content = "later"; if (action === "remove") newer.limitations.shift(); if (action === "reorder") newer.limitations.reverse();
    const returned = draft({ revision: 2, limitations: [{ id: id(30), content: "saved" }, base.limitations[1]] });
    const next = acknowledge(command, returned, newer); expect(next.current.limitations).toEqual(newer.limitations); expect(changed(next.baseline, next.current)).toEqual(["limitations"]); expect(command.payload.limitations?.[0].content).toBe("saved");
    expect(JSON.stringify(serialize(next.baseline, next.current))).not.toContain(id(10));
  });
  it("adopts returned IDs while retaining local keys", () => {
    const base = draft(), w = working(base); w.limitations.push({ key: "stable", content: "x" }); const command = capture(base, w, report());
    const next = acknowledge(command, draft({ revision: 2, limitations: [{ id: id(40), content: "x" }] }), w);
    expect(next.current.limitations[0]).toEqual({ key: "stable", id: id(40), content: "x" }); expect(changed(next.baseline, next.current)).toEqual([]);
  });
  it("reconciles only exact next revision and full collections, never arbitrary matching text", () => {
    const base = draft(), w = working(base); w.limitations.push({ key: "x", content: "  x  " }); const cmd = capture(base, w, report());
    expect(reconcile(cmd, report())).toBe("resubmit");
    expect(reconcile(cmd, report({ active_draft: draft({ revision: 2, limitations: [{ id: id(30), content: "x" }] }) }))).toBe("acknowledged");
    for (const revision of [2, 3]) expect(reconcile(cmd, report({ active_draft: draft({ revision }) }))).toBe("conflict");
    expect(reconcile(cmd, report({ active_draft: draft({ revision: 3, limitations: [{ id: id(30), content: "x" }] }) }))).toBe("conflict");
    expect(reconcile(cmd, report({ current_source_id: id(31) }))).toBe("conflict");
  });
  it("validates Unicode code points, classifications, bounds and current charts", () => {
    const base = draft(), w = working(base); w.narrative.push({ key: "n", section: "summary", content: "😀".repeat(2000), classification: "hypothesis" }); expect(validate(base, w, [])).toEqual([]);
    w.narrative[0].content += "😀"; w.narrative[0].classification = null; expect(validate(base, w, [])).toHaveLength(2);
    w.charts.push({ key: "c", chart_type: "bar", title: " ", scope: "report", x_label: "x".repeat(81), y_label: null, metric_result_ids: [id(5), id(5)] }); expect(validate(base, w, [metric()]).filter(e => e.field === "charts")).toHaveLength(3);
  });
  it("omits unchanged stale charts in narrative saves but requires repair for changed charts", () => {
    const base = draft({ charts: [{ id: id(50), chart_type: "table", title: "Old", scope: "report", x_label: null, y_label: null, metric_result_ids: [id(999)] }] }), w = working(base);
    w.limitations.push({ key: "x", content: "x" }); expect(validate(base, w, [])).toEqual([]); expect(serialize(base, w).charts).toBeUndefined(); w.charts[0].title = "changed"; expect(validate(base, w, [])).toHaveLength(1);
  });
});
