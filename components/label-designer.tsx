"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangeEvent } from "react";
import { SheetCanvas } from "./sheet-canvas";
import {
  deleteDriveProject,
  ensureDataFolder,
  ensureJsonExtension,
  isLabelProject,
  listDriveProjects,
  loadDriveProject,
  renameDriveProject,
  saveDriveProject
} from "@/lib/drive";
import { createEmptyCells, EMPTY_TEMPLATE, templateFitsA4, TOMY_TEMPLATES } from "@/lib/templates";
import { DEFAULT_FORMAT } from "@/lib/types";
import type {
  DriveProjectFile,
  LabelProject,
  LabelTemplate,
  TextFormat
} from "@/lib/types";
import type { GoogleTokenResponse } from "@/lib/google-identity";

const DRAFT_KEY = "tomy-labels-draft-v1";
const PRESETS_KEY = "tomy-labels-custom-presets-v1";
const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "";

type Notice = { kind: "success" | "error" | "info"; message: string };
type FormatControl = keyof TextFormat;

function isTemplate(value: unknown): value is LabelTemplate {
  if (!value || typeof value !== "object") return false;
  const template = value as Partial<LabelTemplate>;
  return (
    Number.isInteger(template.cols) &&
    Number.isInteger(template.rows) &&
    typeof template.labelWidth === "number" &&
    typeof template.labelHeight === "number" &&
    typeof template.marginLeft === "number" &&
    typeof template.marginTop === "number" &&
    typeof template.gapX === "number" &&
    typeof template.gapY === "number" &&
    templateFitsA4(template as LabelTemplate)
  );
}

function validFormat(value: unknown): value is TextFormat {
  if (!value || typeof value !== "object") return false;
  const format = value as Partial<TextFormat>;
  return (
    typeof format.fontSize === "number" &&
    format.fontSize >= 4 &&
    format.fontSize <= 72 &&
    typeof format.bold === "boolean" &&
    ["left", "center", "right"].includes(format.align ?? "") &&
    typeof format.lineSpacing === "number" &&
    format.lineSpacing >= 0.7 &&
    format.lineSpacing <= 3
  );
}

function isValidProject(value: unknown): value is LabelProject {
  if (!isLabelProject(value)) return false;
  if (!isTemplate(value.template) || !validFormat(value.format)) return false;
  const overrides = value.cellFormats ?? {};
  return (
    typeof overrides === "object" &&
    !Array.isArray(overrides) &&
    Object.entries(overrides).every(
      ([index, cellFormat]) =>
        Number.isInteger(Number(index)) &&
        Number(index) >= 0 &&
        Number(index) < value.cells.length &&
        validFormat(cellFormat)
    )
  );
}

function Icon({
  name,
  size = 17
}: {
  name: "print" | "drive" | "folder" | "save" | "plus" | "check" | "trash" | "copy" | "spark";
  size?: number;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const
  };
  const paths = {
    print: <><path d="M7 8V3h10v5" /><path d="M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><path d="M7 14h10v7H7z" /><path d="M17 11h.01" /></>,
    drive: <><path d="m8 3-6 10 5 8h11l4-7-6-11z" /><path d="m8 3 7 11" /><path d="M2 13h13" /><path d="m7 21 5-8" /></>,
    folder: <><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></>,
    save: <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" /><path d="M17 21v-8H7v8M7 3v5h8" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    check: <><path d="m5 12 4 4L19 6" /></>,
    trash: <><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" /></>,
    copy: <><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
    spark: <><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-2-5.8L4 11l6-2.2L12 3Z" /><path d="m19 14 1 2.5 2.5 1-2.5 1L19 21l-1-2.5-2.5-1 2.5-1L19 14Z" /></>
  };
  return <svg {...common}>{paths[name]}</svg>;
}

function ToolbarButton({
  children,
  onClick,
  className = "",
  title,
  disabled = false
}: {
  children: React.ReactNode;
  onClick: () => void;
  className?: string;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`toolbar-button ${className}`}
      onClick={onClick}
      title={title}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

export function LabelDesigner() {
  const [template, setTemplate] = useState<LabelTemplate>(TOMY_TEMPLATES[0]);
  const [cells, setCells] = useState<string[]>(() => createEmptyCells(TOMY_TEMPLATES[0]));
  const [format, setFormat] = useState<TextFormat>(DEFAULT_FORMAT);
  const [cellFormats, setCellFormats] = useState<Record<number, TextFormat>>({});
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [zoom, setZoom] = useState(0.75);
  const [projectName, setProjectName] = useState("Dự án tem mới");
  const [currentFileId, setCurrentFileId] = useState<string>();
  const [formatScope, setFormatScope] = useState<"selected" | "page">("selected");
  const [presets, setPresets] = useState<LabelTemplate[]>([]);
  const [presetName, setPresetName] = useState("");
  const [customEditorOpen, setCustomEditorOpen] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [googleReady, setGoogleReady] = useState(false);
  const [token, setToken] = useState<string>();
  const [driveFiles, setDriveFiles] = useState<DriveProjectFile[]>([]);
  const [driveFolderId, setDriveFolderId] = useState<string>();
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [renameId, setRenameId] = useState<string>();
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const cellCount = template.cols * template.rows;
  const printable = templateFitsA4(template, offsetX, offsetY) && cellCount <= 800;
  const selectedFormat = cellFormats[selectedIndex] ?? format;
  const customValues = useMemo(
    () => ({
      cols: template.cols,
      rows: template.rows,
      labelWidth: template.labelWidth,
      labelHeight: template.labelHeight,
      marginTop: template.marginTop,
      marginLeft: template.marginLeft,
      gapX: template.gapX,
      gapY: template.gapY
    }),
    [template]
  );

  function reportDriveError(error: unknown, fallback: string) {
    const message = error instanceof Error ? error.message : fallback;
    if (message.includes("(401)")) {
      setToken(undefined);
      setDriveFolderId(undefined);
    }
    setNotice({ kind: "error", message });
  }

  useEffect(() => {
    const scriptId = "google-identity-services";
    if (window.google?.accounts?.oauth2) {
      setGoogleReady(true);
      return;
    }
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    const onLoad = () => setGoogleReady(Boolean(window.google?.accounts?.oauth2));
    if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.addEventListener("load", onLoad);
      script.addEventListener("error", () =>
        setNotice({ kind: "error", message: "Không tải được Google Identity Services." })
      );
      document.head.appendChild(script);
    } else {
      script.addEventListener("load", onLoad);
    }
    return () => script?.removeEventListener("load", onLoad);
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DRAFT_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (isValidProject(parsed)) {
          setProjectName(parsed.name);
          setTemplate(parsed.template);
          setCells(parsed.cells.slice(0, 800));
          setFormat(parsed.format);
          setCellFormats(parsed.cellFormats ?? {});
          setOffsetX(parsed.offsetX);
          setOffsetY(parsed.offsetY);
          setCustomEditorOpen(Boolean(parsed.template.custom));
        } else {
          setNotice({ kind: "error", message: "Bản nháp trên thiết bị không hợp lệ." });
        }
      }
      const savedPresets = window.localStorage.getItem(PRESETS_KEY);
      if (savedPresets) {
        const parsed: unknown = JSON.parse(savedPresets);
        if (Array.isArray(parsed) && parsed.every(isTemplate)) setPresets(parsed);
      }
    } catch (error) {
      setNotice({
        kind: "error",
        message: `Không đọc được dữ liệu trên thiết bị: ${
          error instanceof Error ? error.message : "lỗi không xác định"
        }`
      });
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const draft: LabelProject = {
      schemaVersion: 1,
      name: projectName,
      template,
      offsetX,
      offsetY,
      cells,
      format,
      cellFormats,
      updatedAt: new Date().toISOString()
    };
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch (error) {
      setNotice({
        kind: "error",
        message: `Không thể lưu bản nháp cục bộ: ${
          error instanceof Error ? error.message : "bộ nhớ trình duyệt không khả dụng"
        }`
      });
    }
  }, [hydrated, projectName, template, offsetX, offsetY, cells, format, cellFormats]);

  const setCell = useCallback((index: number, value: string) => {
    setCells((previous) => {
      if (index < 0 || index >= previous.length) return previous;
      const next = [...previous];
      next[index] = value;
      return next;
    });
  }, []);

  function changeTemplate(nextTemplate: LabelTemplate) {
    setTemplate(nextTemplate);
    setCells((previous) =>
      Array.from({ length: nextTemplate.cols * nextTemplate.rows }, (_, index) => previous[index] ?? "")
    );
    setCellFormats((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([index]) => Number(index) < nextTemplate.cols * nextTemplate.rows)
      )
    );
    setSelectedIndex(0);
  }

  function changeCustomValue(key: keyof typeof customValues, event: ChangeEvent<HTMLInputElement>) {
    const rawValue = Number(event.target.value);
    if (!event.target.value.trim()) return;
    const value = key === "cols" || key === "rows" ? Math.round(rawValue) : rawValue;
    if (!Number.isFinite(value)) return;
    const next = { ...template, [key]: value, id: "custom", name: "Tùy chỉnh", custom: true };
    if (
      next.cols < 1 ||
      next.cols > 20 ||
      next.rows < 1 ||
      next.rows > 40 ||
      next.cols * next.rows > 800 ||
      next.labelWidth <= 0 ||
      next.labelHeight <= 0 ||
      next.marginLeft < 0 ||
      next.marginTop < 0 ||
      next.gapX < 0 ||
      next.gapY < 0
    ) {
      setNotice({
        kind: "error",
        message: "Số cột/hàng hoặc kích thước mẫu không hợp lệ (tối đa 800 tem)."
      });
      return;
    }
    setTemplate(next);
    setCells((previous) =>
      Array.from({ length: next.cols * next.rows }, (_, index) => previous[index] ?? "")
    );
    if (!templateFitsA4(next)) {
      setNotice({
        kind: "error",
        message: "Kích thước hoặc lề vượt khổ A4; hãy điều chỉnh thông số trước khi in."
      });
    } else {
      setNotice(undefined);
    }
  }

  function updateFormat<K extends FormatControl>(key: K, value: TextFormat[K]) {
    const next = { ...selectedFormat, [key]: value };
    if (formatScope === "page") {
      setFormat(next);
      setCellFormats({});
    } else {
      setCellFormats((previous) => ({ ...previous, [selectedIndex]: next }));
    }
  }

  function duplicateSelected() {
    const value = cells[selectedIndex] ?? "";
    setCells(Array.from({ length: cellCount }, () => value));
    setCellFormats({});
    setNotice({ kind: "success", message: "Đã nhân bản nội dung ô đang chọn ra toàn bộ trang." });
  }

  function fillBlanks() {
    const seed = cells.find((cell) => cell.trim().length > 0);
    if (!seed) {
      setNotice({ kind: "info", message: "Hãy nhập nội dung vào ít nhất một ô trước." });
      return;
    }
    let previous = seed;
    setCells((current) =>
      current.map((cell) => {
        if (cell.trim()) {
          previous = cell;
          return cell;
        }
        return previous;
      })
    );
    setNotice({ kind: "success", message: "Đã điền các ô trống theo nội dung gần nhất." });
  }

  function clearAll() {
    if (!window.confirm("Xóa nội dung của tất cả tem trên trang?")) return;
    setCells(createEmptyCells(template));
    setCellFormats({});
    setNotice({ kind: "success", message: "Đã xóa nội dung toàn bộ trang." });
  }

  function pasteGrid(startIndex: number, rows: string[][]) {
    const next = [...cells];
    const startRow = Math.floor(startIndex / template.cols);
    const startColumn = startIndex % template.cols;
    rows.forEach((row, rowOffset) => {
      row.forEach((value, columnOffset) => {
        const targetRow = startRow + rowOffset;
        const targetColumn = startColumn + columnOffset;
        if (targetRow < template.rows && targetColumn < template.cols) {
          next[targetRow * template.cols + targetColumn] = value;
        }
      });
    });
    setCells(next);
  }

  function saveCustomPreset() {
    const name = presetName.trim();
    if (!name) {
      setNotice({ kind: "error", message: "Nhập tên cho mẫu giấy tùy chỉnh." });
      return;
    }
    if (!templateFitsA4(template) || cellCount > 800) {
      setNotice({ kind: "error", message: "Thông số mẫu giấy không hợp lệ hoặc vượt khổ A4." });
      return;
    }
    const preset = { ...template, id: `custom-${Date.now()}`, name, custom: true };
    const next = [...presets.filter((item) => item.name !== name), preset];
    setPresets(next);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
      setPresetName("");
      setNotice({ kind: "success", message: `Đã lưu mẫu "${name}" trên thiết bị này.` });
    } catch (error) {
      setNotice({
        kind: "error",
        message: `Không thể lưu mẫu: ${error instanceof Error ? error.message : "lỗi bộ nhớ"}`
      });
    }
  }

  function connectGoogle() {
    if (!clientId) {
      setNotice({
        kind: "error",
        message: "Chưa cấu hình NEXT_PUBLIC_GOOGLE_CLIENT_ID; bạn vẫn có thể thiết kế và in."
      });
      return;
    }
    const oauth = window.google?.accounts?.oauth2;
    if (!oauth) {
      setNotice({ kind: "error", message: "Google Identity Services chưa sẵn sàng, hãy thử lại." });
      return;
    }
    const client = oauth.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_SCOPE,
      callback: (response: GoogleTokenResponse) => {
        if (response.error || !response.access_token) {
          setNotice({
            kind: "error",
            message: response.error_description ?? response.error ?? "Đăng nhập Google thất bại."
          });
          return;
        }
        setToken(response.access_token);
        void (async () => {
          try {
            setBusy(true);
            const folderId = await ensureDataFolder(response.access_token!);
            setDriveFolderId(folderId);
            setDriveFiles(await listDriveProjects(response.access_token!));
            setNotice({ kind: "success", message: "Đã kết nối Google Drive." });
          } catch (error) {
            setToken(undefined);
            setNotice({
              kind: "error",
              message: error instanceof Error ? error.message : "Không thể mở thư mục Google Drive."
            });
          } finally {
            setBusy(false);
          }
        })();
      },
      error_callback: (error) =>
        setNotice({ kind: "error", message: error.message ?? "Không thể đăng nhập Google." })
    });
    client.requestAccessToken({ prompt: "consent" });
  }

  function currentProject(): LabelProject {
    return {
      schemaVersion: 1,
      name: projectName.trim() || "Dự án tem mới",
      template,
      offsetX,
      offsetY,
      cells,
      format,
      cellFormats,
      updatedAt: new Date().toISOString()
    };
  }

  async function saveToDrive() {
    if (!token || !driveFolderId) {
      setNotice({ kind: "info", message: "Kết nối Google Drive trước khi lưu dự án." });
      return;
    }
    setBusy(true);
    try {
      const saved = await saveDriveProject(token, driveFolderId, currentProject(), currentFileId);
      setCurrentFileId(saved.id);
      setProjectName(saved.name.replace(/\.json$/i, ""));
      setDriveFiles(await listDriveProjects(token));
      setNotice({ kind: "success", message: "Đã lưu dự án lên Google Drive." });
    } catch (error) {
      reportDriveError(error, "Lưu dự án thất bại.");
    } finally {
      setBusy(false);
    }
  }

  async function openDriveList() {
    if (!token) {
      setNotice({ kind: "info", message: "Kết nối Google Drive để xem danh sách dự án." });
      return;
    }
    setBusy(true);
    try {
      setDriveFiles(await listDriveProjects(token));
      setDriveModalOpen(true);
    } catch (error) {
      reportDriveError(error, "Không tải được danh sách.");
    } finally {
      setBusy(false);
    }
  }

  async function openProject(file: DriveProjectFile) {
    if (!token) return;
    setBusy(true);
    try {
      const loaded = await loadDriveProject(token, file.id);
      if (!isValidProject(loaded) || loaded.cells.length > 800) {
        throw new Error("Dự án có thông số sai hoặc vượt giới hạn lưới.");
      }
      setProjectName(file.name.replace(/\.json$/i, ""));
      setTemplate(loaded.template);
      setCells(loaded.cells);
      setFormat(loaded.format);
      setCellFormats(loaded.cellFormats ?? {});
      setOffsetX(loaded.offsetX);
      setOffsetY(loaded.offsetY);
      setSelectedIndex(0);
      setCurrentFileId(file.id);
      setCustomEditorOpen(Boolean(loaded.template.custom));
      setDriveModalOpen(false);
      setNotice({ kind: "success", message: `Đã mở "${file.name}".` });
    } catch (error) {
      reportDriveError(error, "Mở dự án thất bại.");
    } finally {
      setBusy(false);
    }
  }

  async function renameFile(file: DriveProjectFile) {
    if (!token || !renameValue.trim()) return;
    setBusy(true);
    try {
      const nextName = ensureJsonExtension(renameValue);
      await renameDriveProject(token, file.id, renameValue);
      setDriveFiles((current) =>
        current.map((item) => (item.id === file.id ? { ...item, name: nextName } : item))
      );
      if (currentFileId === file.id) setProjectName(nextName.replace(/\.json$/i, ""));
      setRenameId(undefined);
      setNotice({ kind: "success", message: "Đã đổi tên dự án." });
    } catch (error) {
      reportDriveError(error, "Đổi tên thất bại.");
    } finally {
      setBusy(false);
    }
  }

  async function removeFile(file: DriveProjectFile) {
    if (!token || !window.confirm(`Xóa vĩnh viễn "${file.name}" khỏi Google Drive?`)) return;
    setBusy(true);
    try {
      await deleteDriveProject(token, file.id);
      setDriveFiles((current) => current.filter((item) => item.id !== file.id));
      if (currentFileId === file.id) setCurrentFileId(undefined);
      setNotice({ kind: "success", message: "Đã xóa dự án khỏi Google Drive." });
    } catch (error) {
      reportDriveError(error, "Xóa dự án thất bại.");
    } finally {
      setBusy(false);
    }
  }

  function applyTemplateOption(value: string) {
    if (value === "custom") {
      const existing = template.custom ? template : EMPTY_TEMPLATE;
      changeTemplate(existing);
      setCustomEditorOpen(true);
      return;
    }
    const selected =
      TOMY_TEMPLATES.find((item) => item.id === value) ??
      presets.find((item) => item.id === value);
    if (selected) {
      changeTemplate(selected);
      setCustomEditorOpen(Boolean(selected.custom));
    }
  }

  const templateSelectValue =
    TOMY_TEMPLATES.some((item) => item.id === template.id) || presets.some((item) => item.id === template.id)
      ? template.id
      : template.custom
        ? "custom"
        : template.id;

  return (
    <main className="app-shell">
      <header className="topbar no-print">
        <div className="brand-lockup">
          <div className="brand-mark"><Icon name="spark" size={20} /></div>
          <div>
            <div className="brand-name">tomy<span>studio</span></div>
            <div className="brand-caption">LABEL DESIGNER</div>
          </div>
        </div>
        <div className="topbar-divider" />
        <div className="document-title">
          <input
            aria-label="Tên dự án"
            value={projectName}
            onChange={(event) => setProjectName(event.target.value)}
            maxLength={100}
          />
          <span className="draft-state"><i /> Bản nháp tự động lưu</span>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className={`google-button${token ? " connected" : ""}`}
            onClick={token ? openDriveList : connectGoogle}
            disabled={busy || (!googleReady && Boolean(clientId))}
          >
            <Icon name={token ? "folder" : "drive"} />
            {token ? "Drive của tôi" : "Kết nối Drive"}
          </button>
          <button type="button" className="primary-button" onClick={saveToDrive} disabled={busy}>
            <Icon name="save" />
            {currentFileId ? "Cập nhật" : "Lưu dự án"}
          </button>
          <button
            type="button"
            className="print-button"
            onClick={() => window.print()}
            disabled={!printable}
            title={!printable ? "Thông số hoặc Offset đang vượt vùng in A4" : "In tem"}
          >
            <Icon name="print" />
            <span>In tem</span>
          </button>
        </div>
      </header>

      <section className="format-ribbon no-print" aria-label="Định dạng tem">
        <div className="ribbon-group template-picker">
          <span className="ribbon-label">MẪU GIẤY</span>
          <select
            value={templateSelectValue}
            onChange={(event) => applyTemplateOption(event.target.value)}
            aria-label="Chọn mẫu giấy Tomy"
          >
            <optgroup label="Mẫu Tomy">
              {TOMY_TEMPLATES.map((item) => (
                <option value={item.id} key={item.id}>{item.name}</option>
              ))}
            </optgroup>
            {presets.length > 0 && (
              <optgroup label="Mẫu tùy chỉnh đã lưu">
                {presets.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
              </optgroup>
            )}
            <option value="custom">Tùy chỉnh thông số…</option>
          </select>
        </div>
        <div className="ribbon-separator" />
        <div className="ribbon-group text-tools">
          <span className="ribbon-label">ĐỊNH DẠNG</span>
          <div className="format-controls">
            <label className="font-size-control">
              <input
                type="number"
                min={4}
                max={72}
                step={0.5}
                value={selectedFormat.fontSize}
                onChange={(event) => updateFormat("fontSize", Math.min(72, Math.max(4, Number(event.target.value))))}
                aria-label="Cỡ chữ, pt"
              />
              <span>pt</span>
            </label>
            <button
              type="button"
              className={`format-icon-button${selectedFormat.bold ? " active" : ""}`}
              onClick={() => updateFormat("bold", !selectedFormat.bold)}
              aria-label="In đậm"
              title="In đậm"
            ><strong>B</strong></button>
            <span className="format-mini-separator" />
            {(["left", "center", "right"] as const).map((alignment) => (
              <button
                type="button"
                key={alignment}
                className={`format-icon-button align-icon${selectedFormat.align === alignment ? " active" : ""}`}
                onClick={() => updateFormat("align", alignment)}
                aria-label={`Căn ${alignment === "left" ? "trái" : alignment === "center" ? "giữa" : "phải"}`}
                title={`Căn ${alignment === "left" ? "trái" : alignment === "center" ? "giữa" : "phải"}`}
              ><span className={`align-glyph ${alignment}`} /></button>
            ))}
            <label className="line-spacing-control" title="Khoảng cách dòng">
              <span>↕</span>
              <input
                type="number"
                min={0.7}
                max={3}
                step={0.05}
                value={selectedFormat.lineSpacing}
                onChange={(event) => updateFormat("lineSpacing", Math.min(3, Math.max(0.7, Number(event.target.value))))}
                aria-label="Khoảng cách dòng"
              />
            </label>
          </div>
        </div>
        <div className="ribbon-separator" />
        <div className="ribbon-group apply-scope">
          <span className="ribbon-label">ÁP DỤNG CHO</span>
          <div className="segmented-control">
            <button type="button" className={formatScope === "selected" ? "active" : ""} onClick={() => setFormatScope("selected")}>Ô chọn</button>
            <button type="button" className={formatScope === "page" ? "active" : ""} onClick={() => setFormatScope("page")}>Toàn trang</button>
          </div>
        </div>
        <div className="ribbon-spacer" />
        <div className="zoom-control">
          <span>ZOOM</span>
          {[0.75, 1, 1.25].map((scale) => (
            <button
              type="button"
              key={scale}
              className={zoom === scale ? "active" : ""}
              onClick={() => setZoom(scale)}
              aria-label={`Phóng to ${scale * 100}%`}
            >{scale * 100}%</button>
          ))}
        </div>
      </section>

      <div className="workspace">
        <aside className="settings-sidebar no-print">
          <div className="sidebar-heading">
            <div>
              <span className="eyebrow">THIẾT LẬP TRANG</span>
              <h1>Khổ giấy &amp; căn chỉnh</h1>
            </div>
            <span className="paper-icon">A4</span>
          </div>

          <div className="sidebar-section">
            <div className="section-title"><span>Thông số tem</span><span className="unit-tag">mm</span></div>
            <div className="metric-grid">
              <Metric label="Số cột" value={template.cols} />
              <Metric label="Số hàng" value={template.rows} />
              <Metric label="Rộng tem" value={template.labelWidth} />
              <Metric label="Cao tem" value={template.labelHeight} />
              <Metric label="Khoảng ngang" value={template.gapX} />
              <Metric label="Khoảng dọc" value={template.gapY} />
            </div>
          </div>

          <div className="sidebar-section calibration-section">
            <div className="section-title">
              <span>Hiệu chỉnh máy in</span>
              <span className="calibration-indicator"><i /> LIVE</span>
            </div>
            <p className="section-help">Bù trừ lệch cơ học trên máy in của bạn.</p>
            <div className="offset-fields">
              <label>
                <span>Offset X</span>
                <div><input type="number" step={0.5} value={offsetX} onChange={(event) => setOffsetX(Number(event.target.value) || 0)} /><b>mm</b></div>
              </label>
              <label>
                <span>Offset Y</span>
                <div><input type="number" step={0.5} value={offsetY} onChange={(event) => setOffsetY(Number(event.target.value) || 0)} /><b>mm</b></div>
              </label>
            </div>
            <button type="button" className="reset-offset" onClick={() => { setOffsetX(0); setOffsetY(0); }}>Đặt lại về 0 mm</button>
            {!templateFitsA4(template, offsetX, offsetY) && (
              <p className="validation-error">Offset hiện tại đẩy tem ra ngoài khổ A4.</p>
            )}
          </div>

          <div className="sidebar-section actions-section">
            <div className="section-title"><span>Thao tác nhanh</span></div>
            <ToolbarButton onClick={duplicateSelected}><Icon name="copy" size={16} /> Nhân bản ô đang chọn</ToolbarButton>
            <ToolbarButton onClick={fillBlanks}><Icon name="check" size={16} /> Điền dữ liệu ô trống</ToolbarButton>
            <ToolbarButton onClick={clearAll} className="danger-action"><Icon name="trash" size={16} /> Xóa toàn bộ nội dung</ToolbarButton>
          </div>

          <div className="sidebar-footer">
            <div className="local-badge"><span /> Đang lưu trên thiết bị</div>
            <span>Chỉ bạn mới xem được bản nháp này.</span>
          </div>
        </aside>

        <section className="canvas-workspace" aria-label="Bản thiết kế tem">
          <div className="canvas-toolbar no-print">
            <div className="canvas-heading">
              <span className="canvas-dot" />
              <strong>{template.name}</strong>
              <span className="canvas-dimensions">A4 · 210 × 297 mm</span>
            </div>
            <div className="canvas-meta">
              <span className="selected-cell">Ô {selectedIndex + 1} / {cellCount}</span>
              <span className="meta-divider" />
              <span>Click vào tem để nhập nội dung</span>
            </div>
          </div>

          {customEditorOpen && (
            <div className="custom-panel no-print">
              <div className="custom-panel-heading">
                <div><strong>Thông số mẫu tùy chỉnh</strong><span>Đơn vị mm · tối đa 800 tem</span></div>
                <button type="button" className="close-button" onClick={() => setCustomEditorOpen(false)} aria-label="Đóng">×</button>
              </div>
              <div className="custom-fields">
                {(Object.keys(customValues) as Array<keyof typeof customValues>).map((key) => (
                  <label key={key}>
                    <span>{customLabel(key)}</span>
                    <input
                      type="number"
                      min={key === "cols" || key === "rows" ? 1 : 0}
                      max={key === "cols" ? 20 : key === "rows" ? 40 : undefined}
                      step={key === "cols" || key === "rows" ? 1 : 0.1}
                      value={customValues[key]}
                      onChange={(event) => changeCustomValue(key, event)}
                    />
                  </label>
                ))}
              </div>
              <div className="preset-save-row">
                <input value={presetName} onChange={(event) => setPresetName(event.target.value)} placeholder="Tên mẫu riêng, ví dụ: Tem kho" aria-label="Tên mẫu tùy chỉnh" />
                <button type="button" className="small-primary" onClick={saveCustomPreset}><Icon name="plus" size={14} /> Lưu mẫu</button>
              </div>
              {!templateFitsA4(template) && <p className="validation-error">Kích thước hiện tại vượt vùng in A4. Vui lòng chỉnh lại các thông số.</p>}
            </div>
          )}

          {notice && (
            <div className={`notice no-print ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
              <span>{notice.kind === "success" ? "✓" : notice.kind === "error" ? "!" : "i"}</span>
              <p>{notice.message}</p>
              <button type="button" onClick={() => setNotice(undefined)} aria-label="Đóng thông báo">×</button>
            </div>
          )}

          <div className="sheet-scroll-area">
            <SheetCanvas
              template={template}
              cells={cells}
              format={format}
              cellFormats={cellFormats}
              selectedIndex={selectedIndex}
              offsetX={offsetX}
              offsetY={offsetY}
              zoom={zoom}
              onSelect={setSelectedIndex}
              onChange={setCell}
              onPasteGrid={pasteGrid}
            />
          </div>
          <div className="canvas-hint no-print">
            <span className="keyboard-hint"><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> Di chuyển ô</span>
            <span className="keyboard-hint"><kbd>Tab</kbd> Ô kế tiếp</span>
            <span className="paste-hint">Dán vùng Excel / Google Sheets bằng <kbd>Ctrl</kbd> + <kbd>V</kbd></span>
          </div>
        </section>
      </div>

      {driveModalOpen && (
        <div className="modal-backdrop no-print" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setDriveModalOpen(false);
        }}>
          <section className="drive-dialog" role="dialog" aria-modal="true" aria-labelledby="drive-dialog-title">
            <div className="dialog-heading">
              <div className="dialog-icon"><Icon name="drive" size={20} /></div>
              <div><h2 id="drive-dialog-title">Dự án trên Google Drive</h2><p>Thư mục Tomy_Labels_Data</p></div>
              <button type="button" className="close-button" onClick={() => setDriveModalOpen(false)} aria-label="Đóng">×</button>
            </div>
            {driveFiles.length === 0 ? (
              <div className="empty-drive"><Icon name="folder" size={28} /><strong>Chưa có dự án nào</strong><span>Lưu dự án đầu tiên để xem tại đây.</span></div>
            ) : (
              <div className="drive-file-list">
                {driveFiles.map((file) => (
                  <div className="drive-file-row" key={file.id}>
                    <div className="file-type-icon">JSON</div>
                    <div className="file-name-area">
                      {renameId === file.id ? (
                        <form onSubmit={(event) => { event.preventDefault(); void renameFile(file); }}>
                          <input value={renameValue} onChange={(event) => setRenameValue(event.target.value)} autoFocus aria-label="Tên mới" />
                        </form>
                      ) : <strong title={file.name}>{file.name}</strong>}
                      <span>{file.modifiedTime ? new Date(file.modifiedTime).toLocaleString("vi-VN") : "Tệp dự án"}</span>
                    </div>
                    {renameId === file.id ? (
                      <button type="button" className="file-action save-rename" disabled={busy} onClick={() => void renameFile(file)} aria-label="Lưu tên"><Icon name="check" size={16} /></button>
                    ) : (
                      <button type="button" className="file-action" disabled={busy} onClick={() => { setRenameId(file.id); setRenameValue(file.name.replace(/\.json$/i, "")); }} aria-label="Đổi tên"><span>Đổi tên</span></button>
                    )}
                    <button type="button" className="file-action delete-file" disabled={busy} onClick={() => void removeFile(file)} aria-label={`Xóa ${file.name}`}><Icon name="trash" size={16} /></button>
                    <button type="button" className="open-file" disabled={busy} onClick={() => void openProject(file)}>Mở</button>
                  </div>
                ))}
              </div>
            )}
            <div className="dialog-footer">
              <span>{driveFolderId ? "Đồng bộ trực tiếp với Google Drive" : "Chọn một dự án để mở"}</span>
              <button type="button" className="secondary-button" onClick={() => setDriveModalOpen(false)}>Đóng</button>
            </div>
          </section>
        </div>
      )}
      <div className="print-project-name print-only">{projectName}</div>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="metric"><span>{label}</span><strong>{value}</strong></div>;
}

function customLabel(key: keyof {
  cols: number;
  rows: number;
  labelWidth: number;
  labelHeight: number;
  marginTop: number;
  marginLeft: number;
  gapX: number;
  gapY: number;
}) {
  const labels = {
    cols: "Số cột",
    rows: "Số hàng",
    labelWidth: "Rộng tem (mm)",
    labelHeight: "Cao tem (mm)",
    marginTop: "Lề trên (mm)",
    marginLeft: "Lề trái (mm)",
    gapX: "Khoảng ngang (mm)",
    gapY: "Khoảng dọc (mm)"
  };
  return labels[key];
}
