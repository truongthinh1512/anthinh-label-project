import { afterEach, describe, expect, it, vi } from "vitest";
import { createDriveFolder, listDriveEntries } from "./drive";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Google Drive browser", () => {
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
      requestUrls.push(String(input));
      const response = responses.shift();
      if (!response) throw new Error("Unexpected extra Drive request.");
      return response;
    });

    await expect(listDriveEntries("access-token", "parent-folder")).resolves.toEqual([
      { id: "folder-a", name: "Alpha folder", mimeType: "application/vnd.google-apps.folder" },
      { id: "folder-b", name: "Beta folder", mimeType: "application/vnd.google-apps.folder" },
      { id: "project-a", name: "Alpha.json", mimeType: "application/json" },
      {
        id: "project-b",
        name: "Beta.json",
        mimeType: "application/json",
        modifiedTime: "2026-01-02T00:00:00.000Z"
      }
    ]);
    expect(requestUrls).toHaveLength(2);
    expect(requestUrls[1]).toContain("pageToken=page-2");
    expect(requestUrls[0]).toContain("parent-folder");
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
