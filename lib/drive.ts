import type { DriveEntry, DriveProjectFile, LabelProject } from "./types";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_NAME = "Tem các khổ";
const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

async function driveRequest<T>(
  token: string,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {})
    }
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Google Drive lỗi (${response.status}): ${detail}`);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function ensureDataFolder(token: string): Promise<string> {
  const sharedFolderId = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_FOLDER_ID?.split(/[?#]/, 1)[0].trim();
  if (sharedFolderId) return sharedFolderId;

  const query = encodeURIComponent(
    `name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const found = await driveRequest<{ files: { id: string }[] }>(
    token,
    `${DRIVE_API}/files?q=${query}&fields=files(id,name)&pageSize=100`
  );
  if (found.files.length > 0) return found.files[0].id;

  const created = await driveRequest<{ id: string }>(token, `${DRIVE_API}/files`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder"
    })
  });
  return created.id;
}

async function loadDriveProjectTemplateName(token: string, fileId: string): Promise<string | undefined> {
  const response = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) {
    throw new Error(`Không thể đọc mẫu tem (${response.status}): ${await response.text()}`);
  }

  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || !("template" in value)) return undefined;
  const template = value.template;
  if (!template || typeof template !== "object" || !("name" in template)) return undefined;
  const name = template.name;
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
}

export async function listDriveEntries(token: string, folderId: string): Promise<DriveEntry[]> {
  const query = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const entries: DriveEntry[] = [];
  let pageToken: string | undefined;
  do {
    const page = await driveRequest<{
      files: DriveEntry[];
      nextPageToken?: string;
    }>(
      token,
      `${DRIVE_API}/files?q=${query}&fields=nextPageToken,files(id,name,mimeType,modifiedTime)&pageSize=100${
        pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""
      }`
    );
    entries.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  const visibleEntries = entries
    .filter(
      (entry) =>
        entry.mimeType === FOLDER_MIME_TYPE ||
        (entry.mimeType !== FOLDER_MIME_TYPE && entry.name.toLowerCase().endsWith(".json"))
    );
  const projectEntries = visibleEntries.filter((entry) => entry.mimeType !== FOLDER_MIME_TYPE);
  const templateNames = new Map<string, string | undefined>();
  for (let index = 0; index < projectEntries.length; index += 6) {
    const batch = projectEntries.slice(index, index + 6);
    const names = await Promise.all(
      batch.map(async (entry) => {
        try {
          return [entry.id, await loadDriveProjectTemplateName(token, entry.id)] as const;
        } catch (error) {
          if (error instanceof Error && error.message.includes("(401)")) throw error;
          return [entry.id, undefined] as const;
        }
      })
    );
    for (const [id, name] of names) templateNames.set(id, name);
  }

  return visibleEntries
    .map((entry) =>
      entry.mimeType === FOLDER_MIME_TYPE
        ? entry
        : { ...entry, templateName: templateNames.get(entry.id) }
    )
    .sort((left, right) => {
      const leftIsFolder = left.mimeType === FOLDER_MIME_TYPE;
      const rightIsFolder = right.mimeType === FOLDER_MIME_TYPE;
      if (leftIsFolder !== rightIsFolder) return leftIsFolder ? -1 : 1;
      return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
    });
}


/** Find one exact, non-trashed child without downloading unrelated label contents. */
export async function findUniqueDriveChild(
  token: string, parentId: string, name: string, folder: boolean
): Promise<DriveEntry | undefined> {
  const escape = (value: string) => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const query = `'${escape(parentId)}' in parents and name='${escape(name)}' and trashed=false and mimeType${folder ? "=" : "!="}'${FOLDER_MIME_TYPE}'`;
  let pageToken: string | undefined;
  let found: DriveEntry | undefined;
  do {
    const page = await driveRequest<{ files: DriveEntry[]; nextPageToken?: string }>(
      token,
      `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=nextPageToken,files(id,name,mimeType)&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`
    );
    for (const entry of page.files) {
      if (found && found.id !== entry.id) throw new Error(`Có nhiều mục "${name}" trên Drive. Vui lòng giữ lại một mục duy nhất.`);
      found = entry;
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return found;
}

export async function createDriveFolder(
  token: string,
  parentFolderId: string,
  name: string
): Promise<DriveEntry> {
  return driveRequest<DriveEntry>(token, `${DRIVE_API}/files`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: name.trim(),
      mimeType: FOLDER_MIME_TYPE,
      parents: [parentFolderId]
    })
  });
}

export async function loadDriveProject(
  token: string,
  fileId: string
): Promise<LabelProject> {
  const response = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) {
    throw new Error(`Không thể mở dự án (${response.status}): ${await response.text()}`);
  }
  const value: unknown = await response.json();
  if (!isLabelProject(value)) {
    throw new Error("Tệp này không có cấu trúc dự án tem nhãn hợp lệ.");
  }
  return value;
}

export async function saveDriveProject(
  token: string,
  folderId: string,
  project: LabelProject,
  fileId?: string,
  contentOnly = false
): Promise<DriveProjectFile> {
  const boundary = `tomy_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const metadata = fileId
    ? (contentOnly ? {} : { name: ensureJsonExtension(project.name) })
    : {
        name: ensureJsonExtension(project.name),
        mimeType: "application/json",
        parents: [folderId]
      };
  const multipartBody = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(project),
    `--${boundary}--`
  ].join("\r\n");
  const endpoint = fileId
    ? `${UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,name,modifiedTime`
    : `${UPLOAD_API}/files?uploadType=multipart&fields=id,name,modifiedTime`;
  return driveRequest<DriveProjectFile>(token, endpoint, {
    method: fileId ? "PATCH" : "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipartBody
  });
}

export async function getDriveProjectMetadata(token: string, fileId: string): Promise<DriveProjectFile & { trashed?: boolean; version?: string }> {
  return driveRequest(token, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,modifiedTime,trashed,version`);
}

export async function renameDriveProject(
  token: string,
  fileId: string,
  name: string,
  isFolder = false
): Promise<void> {
  await driveRequest(token, `${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: isFolder ? name.trim() : ensureJsonExtension(name) })
  });
}

export async function folderHasChildren(token: string, folderId: string): Promise<boolean> {
  const query = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  let pageToken: string | undefined;
  do {
    const page: { files: { id: string }[]; nextPageToken?: string } = await driveRequest(
      token,
      `${DRIVE_API}/files?q=${query}&fields=nextPageToken,files(id)&pageSize=1${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`
    );
    if (!Array.isArray(page.files)) throw new Error("Không thể kiểm tra nội dung thư mục.");
    if (page.files.length) return true;
    pageToken = page.nextPageToken;
  } while (pageToken);
  return false;
}

export async function deleteDriveProject(token: string, fileId: string): Promise<void> {
  await driveRequest(token, `${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true })
  });
}

export function normalizeDriveSearch(value: string): string {
  return value.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
}

export function visibleDriveName(entry: DriveEntry): string {
  return entry.mimeType === FOLDER_MIME_TYPE ? entry.name : entry.name.replace(/\.json$/i, "");
}

export function filterDriveEntries(entries: DriveEntry[], query: string): DriveEntry[] {
  const normalized = normalizeDriveSearch(query);
  return entries.filter((entry) => normalizeDriveSearch(visibleDriveName(entry)).includes(normalized));
}

export function driveNameExists(entries: DriveEntry[], name: string, isFolder: boolean, exceptId?: string): boolean {
  const key = name.trim().normalize("NFC").toLowerCase();
  return entries.some((entry) => entry.id !== exceptId &&
    (entry.mimeType === FOLDER_MIME_TYPE) === isFolder &&
    visibleDriveName(entry).trim().normalize("NFC").toLowerCase() === key);
}

export function duplicateProjectName(entries: DriveEntry[], source: DriveEntry): string {
  const base = `${visibleDriveName(source)} - Bản sao`;
  let name = base;
  let suffix = 2;
  while (driveNameExists(entries, name, false)) name = `${base} (${suffix++})`;
  return name;
}

export function duplicateProjectSnapshot(source: LabelProject, name: string, updatedAt: string): LabelProject {
  const copy = JSON.parse(JSON.stringify(source)) as LabelProject;
  return { ...copy, name, updatedAt };
}

export function ensureJsonExtension(name: string): string {
  const trimmed = name.trim().replace(/\.json$/i, "");
  return `${trimmed || "Du-an-tem"}.json`;
}

export function isLabelProject(value: unknown): value is LabelProject {
  if (!value || typeof value !== "object") return false;
  const project = value as Partial<LabelProject>;
  const template = project.template;
  return (
    project.schemaVersion === 1 &&
    typeof project.name === "string" &&
    Array.isArray(project.cells) &&
    !!template &&
    Number.isInteger(template.cols) &&
    Number.isInteger(template.rows) &&
    project.cells.length === template.cols * template.rows &&
    project.cells.every((cell) => typeof cell === "string") &&
    !!project.format &&
    typeof project.format.fontSize === "number" &&
    Number.isFinite(project.offsetX) &&
    Number.isFinite(project.offsetY)
  );
}
