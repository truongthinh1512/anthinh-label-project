import { afterEach, describe, expect, it, vi } from "vitest";
import { createLabelFromSample, loadLabelSample, sampleFileName } from "./label-presets";
import { TOMY_TEMPLATES } from "./templates";
import { DEFAULT_FORMAT, type LabelProject } from "./types";

const template = TOMY_TEMPLATES[0];
const sample: LabelProject = {
  schemaVersion: 1, name: "Mẫu tem 132", template, offsetX: 0, offsetY: 0,
  cells: Array.from({ length: template.cols * template.rows }, (_, i) => i === 0 ? "ABC" : ""),
  format: DEFAULT_FORMAT, cellFormats: { 0: { ...DEFAULT_FORMAT, verticalScale: 150, lineScales: { 0: 200 } } },
  cellTextRuns: { 0: [{ text: "ABC", format: { bold: true } }] },
  cellLineAlignments: { 0: { 0: "center" } }, updatedAt: "2026-01-01T00:00:00Z"
};

afterEach(() => vi.unstubAllGlobals());

describe("Drive label samples", () => {
  it("maps all seven built-in papers and does not map a custom paper", () => {
    expect(TOMY_TEMPLATES.map(sampleFileName)).toEqual(["Mẫu tem 132.json", "Mẫu tem 135.json", "Mẫu tem 140.json", "Mẫu tem 141.json", "Mẫu tem 145.json", "Mẫu tem 146.json", "Mẫu tem thùng.json"]);
    expect(sampleFileName({ ...template, custom: true })).toBeUndefined();
  });

  it("creates an independent clone preserving all formatting", () => {
    const copy = createLabelFromSample("New", template, sample, "now");
    expect(copy).toEqual({ ...sample, name: "New", updatedAt: "now" });
    copy.cells[0] = "Changed";
    copy.cellFormats[0].lineScales![0] = 250;
    expect(sample.cells[0]).toBe("ABC");
    expect(sample.cellFormats[0].lineScales![0]).toBe(200);
  });

  it("can create a blank project without using a sample", () => {
    const blank = createLabelFromSample("New", template);
    expect(blank.cells).toHaveLength(template.rows * template.cols);
    expect(blank.cells.every(cell => cell === "")).toBe(true);
    expect(blank.cellFormats).toEqual({});
  });

  function stubDrive(project = sample, folders = [{ id: "samples", name: "Mẫu tem", mimeType: "application/vnd.google-apps.folder" }]) {
    const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      const url = new URL(String(input));
      if (url.searchParams.get("alt") === "media") return Response.json(project);
      const query = url.searchParams.get("q") ?? "";
      if (query.includes("'root' in parents")) return Response.json({ files: folders });
      if (query.includes("'samples' in parents") && query.includes("Mẫu tem 132.json")) {
        return Response.json({ files: [{ id: "sample132", name: "Mẫu tem 132.json", mimeType: "application/json" }] });
      }
      throw new Error("Unexpected request: " + url);
    });
    vi.stubGlobal("fetch", mock);
    return mock;
  }

  it("reads the correct source by root and paper code without modifying Drive", async () => {
    const mock = stubDrive();
    await expect(loadLabelSample("token", "root", template)).resolves.toEqual(sample);
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("rejects wrong paper dimensions", async () => {
    stubDrive({ ...sample, template: { ...template, labelWidth: template.labelWidth + 1 } });
    await expect(loadLabelSample("token", "root", template)).rejects.toThrow("không khớp");
  });

  it("rejects missing or ambiguous sample folders", async () => {
    stubDrive(sample, []);
    await expect(loadLabelSample("token", "root", template)).rejects.toThrow("Chưa có thư mục");
    stubDrive(sample, [
      { id: "a", name: "Mẫu tem", mimeType: "application/vnd.google-apps.folder" },
      { id: "b", name: "Mẫu tem", mimeType: "application/vnd.google-apps.folder" }
    ]);
    await expect(loadLabelSample("token", "root", template)).rejects.toThrow("Có nhiều mục");
  });
});
