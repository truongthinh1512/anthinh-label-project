import { afterEach, describe, expect, it, vi } from "vitest";
import { createDriveFolder, ensureDataFolder, listDriveEntries } from "./drive";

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
