import { afterEach, describe, expect, it, vi } from "vitest";
import { createDriveFolder, ensureDataFolder, listDriveEntries, deleteDriveProject, duplicateProjectName, duplicateProjectSnapshot, filterDriveEntries, folderHasChildren, renameDriveProject, saveDriveProject } from "./drive";
import { DEFAULT_FORMAT, type DriveEntry, type LabelProject } from "./types";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Google Drive browser", () => {
  it("uses the configured shared folder ID without searching or creating a per-user folder", async () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_DRIVE_FOLDER_ID", "shared-folder-id?hl=vi");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(ensureDataFolder("access-token")).resolves.toBe("shared-folder-id");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("lists nested folders and project files across pages, omitting unrelated files", async () => {
    const responses = [
      new Response(
        JSON.stringify({
          files: [
            {
              id: "project-b",
              name: "Beta.json",
              mimeType: "application/json",
              modifiedTime: "2026-01-02T00:00:00.000Z"
            },
            { id: "folder-b", name: "Beta folder", mimeType: "application/vnd.google-apps.folder" },
            { id: "ignored", name: "notes.txt", mimeType: "text/plain" }
          ],
          nextPageToken: "page-2"
        }),
        { status: 200 }
      ),
      new Response(
        JSON.stringify({
          files: [
            { id: "project-a", name: "Alpha.json", mimeType: "application/json" },
            { id: "folder-a", name: "Alpha folder", mimeType: "application/vnd.google-apps.folder" }
          ]
        }),
        { status: 200 }
      )
    ];
    const requestUrls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      requestUrls.push(url);
      if (url.includes("?alt=media")) {
        const templateName = url.includes("project-a") ? "Tomy 140" : "Tomy 135";
        return new Response(JSON.stringify({ template: { name: templateName } }), { status: 200 });
      }
      const response = responses.shift();
      if (!response) throw new Error("Unexpected extra Drive request.");
      return response;
    });

    await expect(listDriveEntries("access-token", "parent-folder")).resolves.toEqual([
      { id: "folder-a", name: "Alpha folder", mimeType: "application/vnd.google-apps.folder" },
      { id: "folder-b", name: "Beta folder", mimeType: "application/vnd.google-apps.folder" },
      { id: "project-a", name: "Alpha.json", mimeType: "application/json", templateName: "Tomy 140" },
      {
        id: "project-b",
        name: "Beta.json",
        mimeType: "application/json",
        modifiedTime: "2026-01-02T00:00:00.000Z",
        templateName: "Tomy 135"
      }
    ]);
    expect(requestUrls).toHaveLength(4);
    expect(requestUrls[1]).toContain("pageToken=page-2");
    expect(requestUrls[0]).toContain("parent-folder");
    expect(requestUrls.slice(2).every((url) => url.includes("?alt=media"))).toBe(true);
  });

  it("creates a subfolder under the currently open folder", async () => {
    let requestBody = "";
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = String(init?.body);
      return new Response(
        JSON.stringify({
          id: "new-folder",
          name: "Labels",
          mimeType: "application/vnd.google-apps.folder"
        }),
        { status: 200 }
      );
    });

    await expect(createDriveFolder("access-token", "parent-folder", " Labels ")).resolves.toEqual({
      id: "new-folder",
      name: "Labels",
      mimeType: "application/vnd.google-apps.folder"
    });
    expect(JSON.parse(requestBody)).toEqual({
      name: "Labels",
      mimeType: "application/vnd.google-apps.folder",
      parents: ["parent-folder"]
    });
  });
});


describe("Safe Drive file operations", () => {
  const folder: DriveEntry = { id: "folder", name: "Đặng Ánh", mimeType: "application/vnd.google-apps.folder" };
  const file: DriveEntry = { id: "file", name: "Mạc áo.json", mimeType: "application/json" };
  const project: LabelProject = { schemaVersion: 1, name: "Mạc áo", template: { id: "x", name: "X", cols: 1, rows: 1, labelWidth: 50, labelHeight: 30, gapX: 0, gapY: 0, marginTop: 0, marginLeft: 0 }, cells: ["Cotton"], format: DEFAULT_FORMAT, cellFormats: { 0: { ...DEFAULT_FORMAT, bold: true } }, cellTextRuns: { 0: [{ text: "Cotton", format: { bold: true } }] }, cellLineAlignments: { 0: { 0: "center" } }, offsetX: 1, offsetY: 2, updatedAt: "2026-01-01" };
  it("searches visible names without Vietnamese accents or file extension", () => {
    expect(filterDriveEntries([folder, file], " DANG ANH ")).toEqual([folder]);
    expect(filterDriveEntries([folder, file], "mac ao")).toEqual([file]);
    expect(filterDriveEntries([folder, file], ".json")).toEqual([]);
  });
  it("suggests a unique duplicate name", () => {
    expect(duplicateProjectName([file, { ...file, id: "copy", name: "Mạc áo - Bản sao.json" }], file)).toBe("Mạc áo - Bản sao (2)");
  });
  it("preserves the entire document and creates independent formatting objects", () => {
    const copy = duplicateProjectSnapshot(project, "Mạc mới", "2026-02-01");
    expect(copy).toEqual({ ...project, name: "Mạc mới", updatedAt: "2026-02-01" });
    copy.cellFormats[0].bold = false;
    expect(project.cellFormats[0].bold).toBe(true);
  });
  it("uses PATCH for trash and does not add a JSON extension to folder names", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    await renameDriveProject("t", "folder", "Tên mới", true);
    await renameDriveProject("t", "file", "Tem mới");
    await deleteDriveProject("t", "file");
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(JSON.parse(String(calls[0][1].body))).toEqual({ name: "Tên mới" });
    expect(JSON.parse(String(calls[1][1].body))).toEqual({ name: "Tem mới.json" });
    expect(calls[2][1].method).toBe("PATCH");
    expect(JSON.parse(String(calls[2][1].body))).toEqual({ trashed: true });
  });
  it("checks all children, including non-JSON files and later pages", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ files: [], nextPageToken: "next" }))).mockResolvedValueOnce(new Response(JSON.stringify({ files: [{ id: "notes" }] })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(folderHasChildren("t", "folder")).resolves.toBe(true);
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("mimeType");
    expect(String(fetchMock.mock.calls[1][0])).toContain("pageToken=next");
  });
  it("fails closed when folder contents cannot be checked", async () => {
    vi.stubGlobal("fetch", async () => new Response("Forbidden", { status: 403 }));
    await expect(folderHasChildren("t", "folder")).rejects.toThrow("403");
  });
  it("does not hide the entire folder when one project's metadata fails", async () => {
    vi.stubGlobal("fetch", async (url: string) => url.includes("alt=media") ? new Response("invalid JSON") : new Response(JSON.stringify({ files: [folder, file] })));
    await expect(listDriveEntries("t", "root")).resolves.toEqual([folder, { ...file, templateName: undefined }]);
  });
  it("creates a new file with a POST and the original folder as parent", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "new-id", name: "New.json" })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(saveDriveProject("t", "folder", duplicateProjectSnapshot(project, "New", "2026-02-01"))).resolves.toMatchObject({ id: "new-id" });
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0][1].method).toBe("POST");
    expect(String(calls[0][1].body)).toContain('"parents":["folder"]');
  });
});


describe("autosave content updates", () => {
  it("updates the existing file without replacing Drive metadata names", async () => {
    const project: LabelProject = { schemaVersion: 1, name: "Tem", template: { id:"x",name:"X",cols:1,rows:1,labelWidth:30,labelHeight:20,marginLeft:0,marginTop:0,gapX:0,gapY:0 }, offsetX:0,offsetY:0,cells:["A\nB"],format:DEFAULT_FORMAT,cellFormats:{0:{...DEFAULT_FORMAT,lineScales:{0:200}}},updatedAt:"2026-12-07" };
    let body = ""; let url = ""; let method = "";
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => { url = input; body = String(init?.body); method = String(init?.method); return new Response(JSON.stringify({id:"same",name:"Tem.json"})); });
    await saveDriveProject("token", "folder", project, "same", true);
    expect(method).toBe("PATCH"); expect(url).toContain("/files/same?");
    const parts = body.split("\r\n").filter(line=>line.startsWith("{"));
    expect(JSON.parse(parts[0])).toEqual({}); expect(JSON.parse(parts[1])).toEqual(project);
    expect(duplicateProjectSnapshot(project,"Copy","2026-12-07").cellFormats[0].lineScales).toEqual({0:200});
  });
});
