import { describe, expect, it } from "vitest";
import {
  adjustTextRunFontSizes,
  createFillHandlePlan,
  createPastePlan,
  draftStorageKey,
  formatAtTextRange,
  formatTextRunRange,
  getSelectedLineIndices,
  isGridClipboard,
  isLocalDraftNewer,
  reconcileLineAlignments,
  reconcileTextRuns,
  wouldDiscardGridData
} from "./editor-operations";
import { templateFitsA4 } from "./templates";

describe("label editor operations", () => {
  it("repeats a selected cell pattern into the dragged range", () => {
    expect(
      createFillHandlePlan([0, 1, 4, 5], 11, { cols: 4, rows: 3 })
    ).toEqual({
      updates: [
        { index: 2, sourceIndex: 0 },
        { index: 3, sourceIndex: 1 },
        { index: 6, sourceIndex: 4 },
        { index: 7, sourceIndex: 5 },
        { index: 8, sourceIndex: 0 },
        { index: 9, sourceIndex: 1 },
        { index: 10, sourceIndex: 0 },
        { index: 11, sourceIndex: 1 }
      ],
      selectionEnd: 11
    });
  });

  it("formats only the selected substring", () => {
    const runs = formatTextRunRange(undefined, "This label", 0, 4, {
      fontFamily: "Arial",
      fontSize: 20,
      bold: true
    });

    expect(runs).toEqual([
      { text: "This", format: { fontFamily: "Arial", fontSize: 20, bold: true } },
      { text: " label" }
    ]);
  });

  it("applies a whole-cell format consistently across mixed text runs", () => {
    const runs = formatTextRunRange(
      [
        { text: "Small", format: { fontSize: 12, fontFamily: "Arial" } },
        { text: " Large", format: { fontSize: 20, fontFamily: "Verdana" } }
      ],
      "Small Large",
      0,
      11,
      { fontSize: 16 }
    );

    expect(runs).toEqual([
      { text: "Small", format: { fontSize: 16, fontFamily: "Arial" } },
      { text: " Large", format: { fontSize: 16, fontFamily: "Verdana" } }
    ]);
  });

  it("adjusts font sizes relatively without flattening differently sized text", () => {
    expect(adjustTextRunFontSizes(undefined, "Ten", 10, 0.5)).toEqual([
      { text: "Ten", format: { fontSize: 10.5 } }
    ]);
    expect(adjustTextRunFontSizes(undefined, "Nine", 9, 0.5)).toEqual([
      { text: "Nine", format: { fontSize: 9.5 } }
    ]);
    expect(
      adjustTextRunFontSizes(
        [
          { text: "Ten", format: { fontSize: 10 } },
          { text: " Nine", format: { fontSize: 9 } }
        ],
        "Ten Nine",
        10,
        -0.5
      )
    ).toEqual([
      { text: "Ten", format: { fontSize: 9.5 } },
      { text: " Nine", format: { fontSize: 8.5 } }
    ]);
  });

  it("reads selected run styles and distinguishes cell line breaks from spreadsheet grids", () => {
    const runs = [
      { text: "This", format: { fontFamily: "Arial" as const, fontSize: 20, bold: true } },
      { text: " label", format: { fontFamily: "Roboto" as const, fontSize: 12, bold: false } }
    ];

    expect(
      formatAtTextRange(runs, "This label", 5, 10, {
        fontFamily: "Arial",
        fontSize: 10,
        bold: false
      })
    ).toEqual({ fontFamily: "Roboto", fontSize: 12, bold: false });
    expect(isGridClipboard("line one\nline two", "")).toBe(false);
    expect(isGridClipboard("one\ttwo", "")).toBe(true);
    expect(isGridClipboard("one\ntwo", "<table><tr><td>one</td></tr></table>")).toBe(true);
  });

  it("keeps unaffected styles when new text and line breaks are inserted", () => {
    const runs = reconcileTextRuns(
      [{ text: "first", format: { fontFamily: "Roboto", fontSize: 20, bold: true } }, { text: " last" }],
      "first last",
      "first\nnew last",
      10
    );

    expect(runs.map((run) => run.text).join("")).toBe("first\nnew last");
    expect(runs[0].format).toEqual({ fontFamily: "Roboto", fontSize: 20, bold: true });
    expect(runs[runs.length - 1]).toEqual({ text: "\nnew last" });
  });

  it("preserves per-line alignment when lines are inserted or removed", () => {
    expect(
      reconcileLineAlignments("first\nsecond\nthird", "first\nnew\nsecond\nthird", {
        0: "center",
        2: "right"
      })
    ).toEqual({ 0: "center", 3: "right" });

    expect(
      reconcileLineAlignments("first\nsecond\nthird", "first\nthird", {
        1: "center",
        2: "right"
      })
    ).toEqual({ 1: "right" });
  });

  it("maps a text selection to the lines it touches", () => {
    expect(getSelectedLineIndices("first\nsecond\nthird", 2, 9)).toEqual([0, 1]);
    expect(getSelectedLineIndices("first\nsecond", 7, 2)).toEqual([0, 1]);
    expect(getSelectedLineIndices("first\nsecond", 5, 6)).toEqual([0]);
    expect(getSelectedLineIndices("first\nsecond", 4, 4)).toEqual([]);
  });

  it("keeps new unformatted text inheriting its cell's format", () => {
    expect(reconcileTextRuns(undefined, "", "new text", 8)).toEqual([{ text: "new text" }]);
  });

  it("reports overwritten and out-of-bounds cells when pasting at the edge", () => {
    const plan = createPastePlan(
      5,
      [["replacement", "new"], ["skipped", "skipped"]],
      { cols: 3, rows: 2 },
      ["", "", "", "", "", "old"]
    );

    expect(plan).toEqual({
      updates: [{ index: 5, value: "replacement" }],
      skipped: 3,
      overwritten: 1
    });
  });

  it("detects data lost by shrinking a grid", () => {
    expect(wouldDiscardGridData(["", "keep"], {}, { 2: [{ text: "formatted" }] }, 2)).toBe(true);
    expect(wouldDiscardGridData(["", ""], {}, {}, 1)).toBe(false);
  });

  it("isolates each Drive project's local draft and recovers only newer drafts", () => {
    expect(draftStorageKey("draft", "file-1")).toBe("draft-drive-file-1");
    expect(draftStorageKey("draft")).toBe("draft");
    expect(isLocalDraftNewer("2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z")).toBe(true);
    expect(isLocalDraftNewer("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z")).toBe(false);
  });

  it("rejects label layouts that extend beyond the A4 page", () => {
    expect(templateFitsA4({
      id: "test",
      name: "test",
      cols: 2,
      rows: 1,
      labelWidth: 100,
      labelHeight: 20,
      marginLeft: 10,
      marginTop: 10,
      gapX: 1,
      gapY: 0
    })).toBe(false);
  });
});


describe("vertical scaling line mappings", () => {
  it("moves line scale overrides when inserting a logical line", () => {
    expect(reconcileLineAlignments("first\nsecond", "first\nnew\nsecond", {0: 200, 1: 150})).toEqual({0: 200, 2: 150});
  });
  it("removes obsolete line scale overrides when deleting a line", () => {
    expect(reconcileLineAlignments("first\nsecond\nthird", "first\nthird", {0: 200, 1: 175, 2: 150})).toEqual({0: 200, 1: 150});
  });
});
