"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import Image from "next/image";
import { SheetCanvas } from "./sheet-canvas";
import {
  createDriveFolder,
  deleteDriveProject,
  ensureDataFolder,
  ensureJsonExtension,
  isLabelProject,
  listDriveEntries,
  loadDriveProject,
  renameDriveProject,
  saveDriveProject
} from "@/lib/drive";
import { createEmptyCells, EMPTY_TEMPLATE, templateFitsA4, TOMY_TEMPLATES } from "@/lib/templates";
import { DEFAULT_FORMAT, FONT_FAMILIES } from "@/lib/types";
import {
  createFillHandlePlan,
  createPastePlan,
  draftStorageKey,
  adjustTextRunFontSizes,
  formatAtTextRange,
  formatTextRunRange,
  getSelectedLineIndices,
  isLocalDraftNewer,
  reconcileLineAlignments,
  reconcileTextRuns,
  wouldDiscardGridData
} from "@/lib/editor-operations";
import type {
  DriveEntry,
  DriveProjectFile,
  CellLineAlignments,
  InlineTextFormat,
  LabelProject,
  LabelTemplate,
  TextFormat,
  TextRun
} from "@/lib/types";
import type { GoogleTokenResponse } from "@/lib/google-identity";

const DRAFT_KEY = "tomy-labels-draft-v1";
const PRESETS_KEY = "tomy-labels-custom-presets-v1";
const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive";
const DRIVE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
const NOTICE_DURATION_MS = 4000;
const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "";

type Notice = { kind: "success" | "error" | "info" | "warning"; message: string };
type DriveFolderCrumb = { id: string; name: string };
type FormatControl = keyof TextFormat;
type TextSelection = { index: number; start: number; end: number };
type UndoSnapshot = {
  template: LabelTemplate;
  cells: string[];
  format: TextFormat;
  cellFormats: Record<number, TextFormat>;
  cellTextRuns: Record<number, TextRun[]>;
  cellLineAlignments: CellLineAlignments;
};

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
    (format.fontFamily === undefined ||
      Object.prototype.hasOwnProperty.call(FONT_FAMILIES, format.fontFamily)) &&
    typeof format.fontSize === "number" &&
    format.fontSize >= 4 &&
    format.fontSize <= 72 &&
    typeof format.bold === "boolean" &&
    ["left", "center", "right", "justify"].includes(format.align ?? "") &&
    (format.verticalAlign === undefined ||
      ["top", "middle", "bottom"].includes(format.verticalAlign)) &&
    typeof format.lineSpacing === "number" &&
    format.lineSpacing >= 0.7 &&
    format.lineSpacing <= 3
  );
}

function normalizeFormat(value: TextFormat): TextFormat {
  return { ...DEFAULT_FORMAT, ...value };
}

function projectSnapshot(project: LabelProject): string {
  return JSON.stringify({
    name: project.name.trim().replace(/\.json$/i, "") || "Tem mới",
    template: project.template,
    offsetX: project.offsetX,
    offsetY: project.offsetY,
    cells: project.cells,
    cellLineAlignments: project.cellLineAlignments ?? {},
    format: normalizeFormat(project.format),
    cellFormats: Object.fromEntries(
      Object.entries(project.cellFormats ?? {}).map(([index, format]) => [
        index,
        normalizeFormat(format)
      ])
    ),
    cellTextRuns: project.cellTextRuns ?? {}
  });
}

function containDialogFocus(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.key === "Escape") {
    event.preventDefault();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) => element.getClientRects().length > 0);
  if (focusable.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || !event.currentTarget.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !event.currentTarget.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
}

function restoreSavedTemplate(template: LabelTemplate): LabelTemplate {
  if (template.custom || template.id === "custom") return template;
  const builtIn = TOMY_TEMPLATES.find((preset) => preset.id === template.id);
  if (builtIn) return builtIn;
  return { ...template, id: "custom", name: "Tùy chỉnh", custom: true };
}

function boundedNumber(draft: string, current: number, min: number, max: number) {
  const parsed = Number(draft.trim().replace(",", "."));
  if (!draft.trim() || !Number.isFinite(parsed)) return current;
  return Math.min(max, Math.max(min, parsed));
}

function validTextRuns(value: unknown, cellCount: number): value is Record<number, TextRun[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([index, runs]) => {
    if (!Number.isInteger(Number(index)) || Number(index) < 0 || Number(index) >= cellCount) {
      return false;
    }
    return Array.isArray(runs) && runs.every((run) => {
      if (!run || typeof run !== "object" || typeof run.text !== "string") return false;
      if (run.format === undefined) return true;
      if (!run.format || typeof run.format !== "object" || Array.isArray(run.format)) return false;
      const { fontFamily, fontSize, bold } = run.format;
      return (
        (fontFamily === undefined || Object.prototype.hasOwnProperty.call(FONT_FAMILIES, fontFamily)) &&
        (fontSize === undefined || (typeof fontSize === "number" && fontSize >= 4 && fontSize <= 72)) &&
        (bold === undefined || typeof bold === "boolean")
      );
    });
  });
}

function validCellLineAlignments(value: unknown, cells: string[]): value is CellLineAlignments {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([cellIndex, lines]) => {
    const index = Number(cellIndex);
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (!lines || typeof lines !== "object" || Array.isArray(lines)) return false;
    return Object.entries(lines).every(([lineIndex, alignment]) =>
      Number.isInteger(Number(lineIndex)) &&
      Number(lineIndex) >= 0 &&
      Number(lineIndex) < cells[index].split("\n").length &&
      ["left", "center", "right", "justify"].includes(String(alignment))
    );
  });
}

function isValidProject(value: unknown): value is LabelProject {
  if (!isLabelProject(value)) return false;
  if (
    !isTemplate(value.template) ||
    !validFormat(value.format)
  ) return false;
  const overrides = value.cellFormats ?? {};
  const textRuns = value.cellTextRuns ?? {};
  return (
    typeof overrides === "object" &&
    !Array.isArray(overrides) &&
    Object.entries(overrides).every(
      ([index, cellFormat]) =>
        Number.isInteger(Number(index)) &&
        Number(index) >= 0 &&
        Number(index) < value.cells.length &&
        validFormat(cellFormat)
    ) &&
    validTextRuns(textRuns, value.cells.length) &&
    (value.cellLineAlignments === undefined ||
      validCellLineAlignments(value.cellLineAlignments, value.cells))
  );
}

function Icon({
  name,
  size = 17
}: {
  name: "print" | "drive" | "folder" | "save" | "plus" | "check" | "trash" | "copy" | "spark" | "refresh" | "label";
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
    spark: <><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-2-5.8L4 11l6-2.2L12 3Z" /><path d="m19 14 1 2.5 2.5 1-2.5 1L19 21l-1-2.5-2.5-1 2.5-1L19 14Z" /></>,
    refresh: <><path d="M20 7v5h-5" /><path d="M20 12a8 8 0 1 1-2.34-5.66L20 9" /></>,
    label: <><path d="M20.59 13.41 11 3.83A2 2 0 0 0 9.59 3H4a1 1 0 0 0-1 1v5.59a2 2 0 0 0 .59 1.41l9.58 9.59a2 2 0 0 0 2.83 0l3.59-3.59a2 2 0 0 0 0-2.59Z" /><circle cx="7.5" cy="7.5" r="1" /></>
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
  const [cellTextRuns, setCellTextRuns] = useState<Record<number, TextRun[]>>({});
  const [cellLineAlignments, setCellLineAlignments] = useState<CellLineAlignments>({});
  const [lineAlignmentChangeToken, setLineAlignmentChangeToken] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedCellIndices, setSelectedCellIndices] = useState<number[]>([0]);
  const [textSelection, setTextSelection] = useState<TextSelection>();
  const [selectionRestoreToken, setSelectionRestoreToken] = useState(0);
  const [fontSizeDraft, setFontSizeDraft] = useState("10");
  const [lineSpacingDraft, setLineSpacingDraft] = useState("1.15");
  const fontSizeInput = useRef<HTMLInputElement>(null);
  const lineSpacingInput = useRef<HTMLInputElement>(null);
  const driveDialogRef = useRef<HTMLElement>(null);
  const unsavedDialogRef = useRef<HTMLElement>(null);
  const savedDriveProjectRef = useRef<LabelProject | undefined>(undefined);
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshot>();
  const [overflowIndices, setOverflowIndices] = useState<number[]>([]);
  const [calibrationMode, setCalibrationMode] = useState(false);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [projectName, setProjectName] = useState("Tem mới");
  const [currentFileId, setCurrentFileId] = useState<string>();
  const [currentFileName, setCurrentFileName] = useState<string>();
  const [savedDriveSnapshot, setSavedDriveSnapshot] = useState<string>();
  const [presets, setPresets] = useState<LabelTemplate[]>([]);
  const [presetName, setPresetName] = useState("");
  const [customEditorOpen, setCustomEditorOpen] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [googleReady, setGoogleReady] = useState(false);
  const [token, setToken] = useState<string>();
  const [driveFiles, setDriveFiles] = useState<DriveEntry[]>([]);
  const [driveFolderId, setDriveFolderId] = useState<string>();
  const [driveFolderPath, setDriveFolderPath] = useState<DriveFolderCrumb[]>([]);
  const [driveModalOpen, setDriveModalOpen] = useState(true);
  const [unsavedPromptOpen, setUnsavedPromptOpen] = useState(false);
  const [folderNameDraft, setFolderNameDraft] = useState("");
  const [folderCreatorOpen, setFolderCreatorOpen] = useState(false);
  const [newProjectNameDraft, setNewProjectNameDraft] = useState("");
  const [projectCreatorOpen, setProjectCreatorOpen] = useState(false);
  const [renameId, setRenameId] = useState<string>();
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const handleCellSelectionChange = useCallback((indices: number[]) => {
    setSelectedCellIndices(indices);
  }, []);

  const cellCount = template.cols * template.rows;
  const printable = templateFitsA4(template, offsetX, offsetY) && cellCount <= 800;
  const draftKey = draftStorageKey(DRAFT_KEY, currentFileId);
  const currentProjectSnapshot = useMemo(
    () => projectSnapshot({
      schemaVersion: 1,
      name: projectName,
      template,
      offsetX,
      offsetY,
      cells,
      cellLineAlignments,
      format,
      cellFormats,
      cellTextRuns,
      updatedAt: ""
    }),
    [
      projectName,
      template,
      offsetX,
      offsetY,
      cells,
      cellLineAlignments,
      format,
      cellFormats,
      cellTextRuns
    ]
  );
  const hasUnsavedDriveChanges = Boolean(
    currentFileId && savedDriveSnapshot !== currentProjectSnapshot
  );
  const baseSelectedFormat = normalizeFormat(cellFormats[selectedIndex] ?? format);
  const activeTextSelection = textSelection?.index === selectedIndex ? textSelection : undefined;
  const activeLineIndices =
    activeTextSelection && selectedCellIndices.length === 1
      ? getSelectedLineIndices(
        cells[selectedIndex] ?? "",
        activeTextSelection.start,
        activeTextSelection.end
      )
      : [];
  const selectedInlineFormat = activeTextSelection
    ? formatAtTextRange(
      cellTextRuns[selectedIndex],
      cells[selectedIndex] ?? "",
      activeTextSelection.start,
      activeTextSelection.end,
      baseSelectedFormat
    )
    : undefined;
  const activeLineAlignments = activeLineIndices.map(
    (lineIndex) => cellLineAlignments[selectedIndex]?.[lineIndex] ?? baseSelectedFormat.align
  );
  const selectedLineAlignment =
    activeLineAlignments.length > 0 &&
    activeLineAlignments.every((alignment) => alignment === activeLineAlignments[0])
      ? activeLineAlignments[0]
      : undefined;
  const selectedFormat = {
    ...baseSelectedFormat,
    ...selectedInlineFormat,
    ...(selectedLineAlignment ? { align: selectedLineAlignment } : {})
  };
  const alignmentTargetDescription = activeLineIndices.length
    ? "dòng đã chọn"
    : selectedCellIndices.length > 1
      ? "các ô đã chọn"
      : "toàn bộ ô";
  const alignmentLabels: Record<TextFormat["align"], string> = {
    left: "trái",
    center: "giữa",
    right: "phải",
    justify: "đều hai bên"
  };
  useEffect(() => {
    if (document.activeElement !== fontSizeInput.current) {
      setFontSizeDraft(String(selectedFormat.fontSize));
    }
  }, [selectedFormat.fontSize]);
  useEffect(() => {
    if (document.activeElement !== lineSpacingInput.current) {
      setLineSpacingDraft(String(selectedFormat.lineSpacing));
    }
  }, [selectedFormat.lineSpacing]);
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
      setDriveFolderPath([]);
      setDriveFiles([]);
      setDriveModalOpen(true);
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
    if (!notice || notice.kind === "warning") return;
    const timeout = window.setTimeout(() => {
      setNotice((current) => current === notice ? undefined : current);
    }, NOTICE_DURATION_MS);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    if (!driveModalOpen && !unsavedPromptOpen) return;
    const bodyOverflow = document.body.style.overflow;
    const documentOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    const activeDialog = unsavedPromptOpen ? unsavedDialogRef.current : driveDialogRef.current;
    activeDialog
      ?.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled)")
      ?.focus();
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = documentOverflow;
    };
  }, [driveModalOpen, unsavedPromptOpen]);

  useEffect(() => {
    if (!calibrationMode) return;
    const printTimer = window.setTimeout(() => window.print(), 100);
    const resetCalibrationMode = () => setCalibrationMode(false);
    window.addEventListener("afterprint", resetCalibrationMode);
    return () => {
      window.clearTimeout(printTimer);
      window.removeEventListener("afterprint", resetCalibrationMode);
    };
  }, [calibrationMode]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DRAFT_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (isValidProject(parsed)) {
          setProjectName(parsed.name);
          setTemplate(restoreSavedTemplate(parsed.template));
          setCells(parsed.cells.slice(0, 800));
          setFormat(normalizeFormat(parsed.format));
          setCellFormats(
            Object.fromEntries(
              Object.entries(parsed.cellFormats ?? {}).map(([index, cellFormat]) => [
                index,
                normalizeFormat(cellFormat)
              ])
            )
          );
          setCellTextRuns(parsed.cellTextRuns ?? {});
          setCellLineAlignments(parsed.cellLineAlignments ?? {});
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
        message: `Không đọc được dữ liệu trên thiết bị: ${error instanceof Error ? error.message : "lỗi không xác định"
          }`
      });
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (currentFileId && !hasUnsavedDriveChanges) {
      try {
        window.localStorage.removeItem(draftKey);
      } catch (error) {
        setNotice({
          kind: "error",
          message: `Không thể xóa bản nháp đã lưu: ${error instanceof Error ? error.message : "bộ nhớ trình duyệt không khả dụng"
            }`
        });
      }
      return;
    }
    const draft: LabelProject = {
      schemaVersion: 1,
      name: projectName,
      template,
      offsetX,
      offsetY,
      cells,
      cellLineAlignments,
      format,
      cellFormats,
      cellTextRuns,
      updatedAt: new Date().toISOString()
    };
    try {
      window.localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch (error) {
      setNotice({
        kind: "error",
        message: `Không thể lưu bản nháp cục bộ: ${error instanceof Error ? error.message : "bộ nhớ trình duyệt không khả dụng"
          }`
      });
    }
  }, [
    hydrated,
    currentFileId,
    hasUnsavedDriveChanges,
    projectName,
    template,
    offsetX,
    offsetY,
    cells,
    cellLineAlignments,
    format,
    cellFormats,
    cellTextRuns,
    draftKey
  ]);

  const setCell = useCallback((index: number, value: string, selectionStart: number) => {
    if (index < 0 || index >= cells.length) return;
    const oldValue = cells[index] ?? "";
    const nextRuns = reconcileTextRuns(
      cellTextRuns[index],
      oldValue,
      value,
      selectionStart
    );
    setCells((previous) => {
      if (index < 0 || index >= previous.length) return previous;
      const next = [...previous];
      next[index] = value;
      return next;
    });
    setCellTextRuns((previous) => {
      const next = { ...previous };
      if (nextRuns.length) next[index] = nextRuns;
      else delete next[index];
      return next;
    });
    setCellLineAlignments((previous) => {
      const current = previous[index];
      if (!current) return previous;
      const reconciled = reconcileLineAlignments(oldValue, value, current);
      const next = { ...previous };
      if (reconciled) next[index] = reconciled;
      else delete next[index];
      return next;
    });
    setUndoSnapshot(undefined);
  }, [cells, cellTextRuns, cellFormats, format]);

  function setCellLineAlignment(
    cellIndex: number,
    lineIndices: number[],
    alignment: TextFormat["align"]
  ) {
    setCellLineAlignments((previous) => {
      const lines = { ...(previous[cellIndex] ?? {}) };
      lineIndices.forEach((lineIndex) => {
        lines[lineIndex] = alignment;
      });
      const next = { ...previous };
      if (Object.keys(lines).length) next[cellIndex] = lines;
      else delete next[cellIndex];
      return next;
    });
    setLineAlignmentChangeToken((current) => current + 1);
    setUndoSnapshot(undefined);
  }

  function rememberBulkEdit() {
    setUndoSnapshot({
      template,
      cells,
      format,
      cellFormats,
      cellTextRuns,
      cellLineAlignments
    });
  }

  function undoBulkEdit() {
    if (!undoSnapshot) return;
    setTemplate(undoSnapshot.template);
    setCells(undoSnapshot.cells);
    setFormat(undoSnapshot.format);
    setCellFormats(undoSnapshot.cellFormats);
    setCellTextRuns(undoSnapshot.cellTextRuns);
    setCellLineAlignments(undoSnapshot.cellLineAlignments);
    setUndoSnapshot(undefined);
    setSelectedIndex(0);
    setNotice({ kind: "success", message: "Đã hoàn tác thao tác hàng loạt gần nhất." });
  }

  function printCalibrationSheet() {
    setCalibrationMode(true);
  }

  function changeTemplate(nextTemplate: LabelTemplate) {
    const nextCellCount = nextTemplate.cols * nextTemplate.rows;
    const discardsLineAlignments = Object.entries(cellLineAlignments).some(
      ([index, lines]) => Number(index) >= nextCellCount && Object.keys(lines).length > 0
    );
    if (
      (wouldDiscardGridData(cells, cellFormats, cellTextRuns, nextCellCount) ||
        discardsLineAlignments) &&
      !window.confirm("Mẫu mới nhỏ hơn và sẽ xóa nội dung hoặc định dạng ở các tem ngoài lưới. Tiếp tục?")
    ) {
      return false;
    }
    rememberBulkEdit();
    setTemplate(nextTemplate);
    setCells((previous) =>
      Array.from({ length: nextCellCount }, (_, index) => previous[index] ?? "")
    );
    setCellFormats((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([index]) => Number(index) < nextCellCount)
      )
    );
    setCellTextRuns((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([index]) => Number(index) < nextCellCount)
      )
    );
    setCellLineAlignments((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([index]) => Number(index) < nextCellCount)
      )
    );
    setSelectedIndex(0);
    return true;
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
    const nextCellCount = next.cols * next.rows;
    const discardsLineAlignments = Object.entries(cellLineAlignments).some(
      ([index, lines]) => Number(index) >= nextCellCount && Object.keys(lines).length > 0
    );
    if (
      (wouldDiscardGridData(cells, cellFormats, cellTextRuns, nextCellCount) ||
        discardsLineAlignments) &&
      !window.confirm("Giảm số tem sẽ xóa nội dung hoặc định dạng ngoài lưới mới. Tiếp tục?")
    ) {
      return;
    }
    rememberBulkEdit();
    setTemplate(next);
    setCells((previous) =>
      Array.from({ length: nextCellCount }, (_, index) => previous[index] ?? "")
    );
    setCellFormats((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([index]) => Number(index) < nextCellCount))
    );
    setCellTextRuns((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([index]) => Number(index) < nextCellCount))
    );
    setCellLineAlignments((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([index]) => Number(index) < nextCellCount))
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
    if (key === "align" && activeLineIndices.length > 0) {
      setCellLineAlignment(selectedIndex, activeLineIndices, value as TextFormat["align"]);
      return;
    }

    if (
      selectedCellIndices.length === 1 &&
      activeTextSelection &&
      activeTextSelection.start !== activeTextSelection.end &&
      ["fontFamily", "fontSize", "bold"].includes(key)
    ) {
      const patch: Partial<InlineTextFormat> = {};
      if (key === "fontFamily") patch.fontFamily = value as InlineTextFormat["fontFamily"];
      if (key === "fontSize") patch.fontSize = value as InlineTextFormat["fontSize"];
      if (key === "bold") patch.bold = value as InlineTextFormat["bold"];
      setCellTextRuns((previous) => ({
        ...previous,
        [selectedIndex]: formatTextRunRange(
          previous[selectedIndex],
          cells[selectedIndex] ?? "",
          activeTextSelection.start,
          activeTextSelection.end,
          patch
        )
      }));
      setSelectionRestoreToken((current) => current + 1);
      setUndoSnapshot(undefined);
      return;
    }
    const targetIndices = selectedCellIndices.length > 1
      ? selectedCellIndices
      : [selectedIndex];
    const inlinePatch: Partial<InlineTextFormat> = {};
    if (key === "fontFamily") inlinePatch.fontFamily = value as InlineTextFormat["fontFamily"];
    if (key === "fontSize") inlinePatch.fontSize = value as InlineTextFormat["fontSize"];
    if (key === "bold") inlinePatch.bold = value as InlineTextFormat["bold"];

    setCellFormats((previous) => {
      const updated = { ...previous };
      targetIndices.forEach((index) => {
        updated[index] = normalizeFormat({
          ...(previous[index] ?? format),
          [key]: value
        });
      });
      return updated;
    });

    if (key === "align") {
      setCellLineAlignments((previous) => {
        const updated = { ...previous };
        targetIndices.forEach((index) => delete updated[index]);
        return updated;
      });
    }

    if (Object.keys(inlinePatch).length) {
      setCellTextRuns((previous) => {
        const updated = { ...previous };
        targetIndices.forEach((index) => {
          const text = cells[index] ?? "";
          if (text) {
            updated[index] = formatTextRunRange(
              previous[index],
              text,
              0,
              text.length,
              inlinePatch
            );
          }
        });
        return updated;
      });
    }
    setSelectionRestoreToken((current) => current + 1);
    setUndoSnapshot(undefined);
  }

  function changeFontSizeDraft(value: string) {
    setFontSizeDraft(value);
    const parsed = Number(value.trim().replace(",", "."));
    if (Number.isFinite(parsed) && parsed >= 4 && parsed <= 72) {
      updateFormat("fontSize", parsed);
    }
  }

  function commitFontSizeDraft() {
    const value = boundedNumber(fontSizeDraft, selectedFormat.fontSize, 4, 72);
    setFontSizeDraft(String(value));
    updateFormat("fontSize", value);
  }

  function adjustFontSize(amount: number) {
    const adjust = (current: number) =>
      Math.min(72, Math.max(4, Math.round((current + amount) * 100) / 100));
    const value = adjust(selectedFormat.fontSize);
    setFontSizeDraft(String(value));

    if (
      selectedCellIndices.length === 1 &&
      activeTextSelection &&
      activeTextSelection.start !== activeTextSelection.end
    ) {
      const index = selectedIndex;
      const text = cells[index] ?? "";
      const baseFontSize = (cellFormats[index] ?? format).fontSize;
      setCellTextRuns((previous) => ({
        ...previous,
        [index]: adjustTextRunFontSizes(
          previous[index],
          text,
          baseFontSize,
          amount,
          activeTextSelection.start,
          activeTextSelection.end
        )
      }));
    } else {
      const targetIndices = selectedCellIndices.length > 1
        ? selectedCellIndices
        : [selectedIndex];

      setCellFormats((previous) => {
        const updated = { ...previous };
        targetIndices.forEach((index) => {
          const current = previous[index] ?? format;
          updated[index] = normalizeFormat({
            ...current,
            fontSize: adjust(current.fontSize)
          });
        });
        return updated;
      });

      setCellTextRuns((previous) => {
        const updated = { ...previous };
        targetIndices.forEach((index) => {
          const text = cells[index] ?? "";
          if (!text) return;
          const baseFontSize = (cellFormats[index] ?? format).fontSize;
          updated[index] = adjustTextRunFontSizes(
            previous[index],
            text,
            baseFontSize,
            amount
          );
        });
        return updated;
      });
    }

    setSelectionRestoreToken((current) => current + 1);
    setUndoSnapshot(undefined);
  }

  function changeLineSpacingDraft(value: string) {
    setLineSpacingDraft(value);
    const parsed = Number(value.trim().replace(",", "."));
    if (Number.isFinite(parsed) && parsed >= 0.7 && parsed <= 3) {
      updateFormat("lineSpacing", parsed);
    }
  }

  function commitLineSpacingDraft() {
    const value = boundedNumber(lineSpacingDraft, selectedFormat.lineSpacing, 0.7, 3);
    setLineSpacingDraft(String(value));
    updateFormat("lineSpacing", value);
  }

  function adjustLineSpacing(amount: number) {
    const base = boundedNumber(lineSpacingDraft, selectedFormat.lineSpacing, 0.7, 3);
    const value = Math.min(
      3,
      Math.max(0.7, Math.round((base + amount) * 100) / 100)
    );
    setLineSpacingDraft(String(value));
    updateFormat("lineSpacing", value);
  }

  function duplicateSelected() {
    const value = cells[selectedIndex] ?? "";
    rememberBulkEdit();
    setCells(Array.from({ length: cellCount }, () => value));
    setCellFormats(
      cellFormats[selectedIndex]
        ? Object.fromEntries(Array.from({ length: cellCount }, (_, index) => [index, cellFormats[selectedIndex]]))
        : {}
    );
    setCellTextRuns(
      cellTextRuns[selectedIndex]
        ? Object.fromEntries(Array.from({ length: cellCount }, (_, index) => [index, cellTextRuns[selectedIndex]]))
        : {}
    );
    setCellLineAlignments(
      selectedIndex in cellLineAlignments
        ? Object.fromEntries(
          Array.from({ length: cellCount }, (_, index) => [
            index,
            cellLineAlignments[selectedIndex]
          ])
        )
        : {}
    );
    setNotice({ kind: "success", message: "Đã nhân bản nội dung ô đang chọn ra toàn bộ trang." });
  }

  function fillBlanks() {
    const seed = cells.find((cell) => cell.trim().length > 0);
    if (!seed) {
      setNotice({ kind: "info", message: "Hãy nhập nội dung vào ít nhất một ô trước." });
      return;
    }
    rememberBulkEdit();
    let previous = seed;
    const nextCells = cells.map((cell) => {
      if (cell.trim()) {
        previous = cell;
        return cell;
      }
      return previous;
    });
    setCells(nextCells);
    let previousIndex = cells.findIndex((cell) => cell.trim().length > 0);
    const nextFormats = { ...cellFormats };
    const nextRuns = { ...cellTextRuns };
    const nextLineAlignments = { ...cellLineAlignments };
    nextCells.forEach((cell, index) => {
      if (cell.trim()) {
        previousIndex = index;
      } else {
        if (cellFormats[previousIndex]) nextFormats[index] = cellFormats[previousIndex];
        if (cellTextRuns[previousIndex]) nextRuns[index] = cellTextRuns[previousIndex];
      }
    });
    previousIndex = -1;
    cells.forEach((cell, index) => {
      if (cell.trim()) {
        previousIndex = index;
      } else if (previousIndex >= 0 && cellLineAlignments[previousIndex]) {
        nextLineAlignments[index] = cellLineAlignments[previousIndex];
      } else {
        delete nextLineAlignments[index];
      }
    });
    setCellFormats(nextFormats);
    setCellTextRuns(nextRuns);
    setCellLineAlignments(nextLineAlignments);
    setNotice({ kind: "success", message: "Đã điền các ô trống theo nội dung gần nhất." });
  }

  function clearAll() {
    if (!window.confirm("Xóa nội dung của tất cả tem trên trang?")) return;
    rememberBulkEdit();
    setCells(createEmptyCells(template));
    setCellFormats({});
    setCellTextRuns({});
    setCellLineAlignments({});
    setNotice({ kind: "success", message: "Đã xóa nội dung toàn bộ trang." });
  }

  function pasteGrid(startIndex: number, rows: string[][]) {
    const plan = createPastePlan(startIndex, rows, template, cells);
    if (plan.updates.length) {
      rememberBulkEdit();
      const next = [...cells];
      const nextRuns = { ...cellTextRuns };
      const nextLineAlignments = { ...cellLineAlignments };
      plan.updates.forEach(({ index, value }) => {
        next[index] = value;
        delete nextRuns[index];
        delete nextLineAlignments[index];
      });
      setCells(next);
      setCellTextRuns(nextRuns);
      setCellLineAlignments(nextLineAlignments);
    }
    setNotice({
      kind: "info",
      message: `Đã dán ${plan.updates.length} ô${plan.overwritten ? `, ghi đè ${plan.overwritten} ô` : ""}${plan.skipped ? `, bỏ qua ${plan.skipped} ô vượt ngoài lưới` : ""
        }.`
    });
  }

  function fillRange(indices: number[], direction: "down" | "right") {
    if (indices.length < 2) return;
    rememberBulkEdit();
    const top = Math.min(...indices.map((index) => Math.floor(index / template.cols)));
    const left = Math.min(...indices.map((index) => index % template.cols));
    setCells((current) => {
      const next = [...current];
      indices.forEach((index) => {
        const row = Math.floor(index / template.cols);
        const column = index % template.cols;
        const source = direction === "down"
          ? top * template.cols + column
          : row * template.cols + left;
        if (source !== index) next[index] = current[source];
      });
      return next;
    });
    setCellTextRuns((current) => {
      const next = { ...current };
      indices.forEach((index) => {
        const row = Math.floor(index / template.cols);
        const column = index % template.cols;
        const source = direction === "down"
          ? top * template.cols + column
          : row * template.cols + left;
        if (source !== index) {
          if (current[source]) next[index] = current[source];
          else delete next[index];
        }
      });
      return next;
    });
    setCellFormats((current) => {
      const next = { ...current };
      indices.forEach((index) => {
        const row = Math.floor(index / template.cols);
        const column = index % template.cols;
        const source = direction === "down"
          ? top * template.cols + column
          : row * template.cols + left;
        if (source !== index) {
          if (current[source]) next[index] = current[source];
          else delete next[index];
        }
      });
      return next;
    });
    setCellLineAlignments((current) => {
      const next = { ...current };
      indices.forEach((index) => {
        const row = Math.floor(index / template.cols);
        const column = index % template.cols;
        const source = direction === "down"
          ? top * template.cols + column
          : row * template.cols + left;
        if (source !== index) {
          if (current[source]) next[index] = current[source];
          else delete next[index];
        }
      });
      return next;
    });
  }

  function fillHandle(sourceIndices: number[], destinationIndex: number) {
    const plan = createFillHandlePlan(sourceIndices, destinationIndex, template);
    if (!plan.updates.length) return;
    rememberBulkEdit();
    setCells((current) => {
      const next = [...current];
      plan.updates.forEach(({ index, sourceIndex }) => {
        next[index] = current[sourceIndex] ?? "";
      });
      return next;
    });
    setCellTextRuns((current) => {
      const next = { ...current };
      plan.updates.forEach(({ index, sourceIndex }) => {
        if (current[sourceIndex]) next[index] = current[sourceIndex];
        else delete next[index];
      });
      return next;
    });
    setCellFormats((current) => {
      const next = { ...current };
      plan.updates.forEach(({ index, sourceIndex }) => {
        if (current[sourceIndex]) next[index] = current[sourceIndex];
        else delete next[index];
      });
      return next;
    });
    setCellLineAlignments((current) => {
      const next = { ...current };
      plan.updates.forEach(({ index, sourceIndex }) => {
        if (current[sourceIndex]) next[index] = current[sourceIndex];
        else delete next[index];
      });
      return next;
    });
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
        message: "Chưa cấu hình NEXT_PUBLIC_GOOGLE_CLIENT_ID. Hãy cấu hình OAuth để tiếp tục."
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
            setDriveFolderPath([{ id: folderId, name: "Tem các khổ" }]);
            setDriveFiles(await listDriveEntries(response.access_token!, folderId));
            setDriveModalOpen(true);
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
    client.requestAccessToken({ prompt: "" });
  }

  function currentProject(): LabelProject {
    return {
      schemaVersion: 1,
      name: projectName.trim() || "Tem mới",
      template,
      offsetX,
      offsetY,
      cells,
      cellLineAlignments,
      format,
      cellFormats,
      cellTextRuns,
      updatedAt: new Date().toISOString()
    };
  }

  async function saveToDrive(): Promise<boolean> {
    if (!token || !driveFolderId) {
      setNotice({ kind: "info", message: "Kết nối Google Drive trước khi lưu dự án." });
      setDriveModalOpen(true);
      return false;
    }
    setBusy(true);
    try {
      const project = currentProject();
      const saved = await saveDriveProject(token, driveFolderId, project, currentFileId);
      const savedProject = {
        ...project,
        name: saved.name.replace(/\.json$/i, "")
      };
      savedDriveProjectRef.current = savedProject;
      setSavedDriveSnapshot(projectSnapshot(savedProject));
      setCurrentFileId(saved.id);
      setCurrentFileName(saved.name);
      setProjectName(savedProject.name);
      try {
        setDriveFiles(await listDriveEntries(token, driveFolderId));
        setNotice({ kind: "success", message: "Đã lưu dự án lên Google Drive." });
      } catch (error) {
        reportDriveError(error, "Đã lưu tem lên Drive nhưng không tải mới được danh sách.");
      }
      return true;
    } catch (error) {
      reportDriveError(error, "Lưu dự án thất bại.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function openDriveList(skipUnsavedCheck = false) {
    if (!skipUnsavedCheck && currentFileId && hasUnsavedDriveChanges) {
      setUnsavedPromptOpen(true);
      return;
    }
    if (!token) {
      setDriveModalOpen(true);
      return;
    }
    setBusy(true);
    try {
      const folderId = driveFolderId ?? await ensureDataFolder(token);
      setDriveFolderId(folderId);
      if (driveFolderPath.length === 0) {
        setDriveFolderPath([{ id: folderId, name: "Tem các khổ" }]);
      }
      setDriveFiles(await listDriveEntries(token, folderId));
      setDriveModalOpen(true);
    } catch (error) {
      reportDriveError(error, "Không tải được danh sách.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshDriveList() {
    if (!token || !driveFolderId) return;
    setBusy(true);
    try {
      setDriveFiles(await listDriveEntries(token, driveFolderId));
      setNotice({ kind: "success", message: "Đã làm mới danh sách Google Drive." });
    } catch (error) {
      reportDriveError(error, "Không thể làm mới danh sách.");
    } finally {
      setBusy(false);
    }
  }

  async function openDriveFolder(folder: DriveEntry) {
    if (!token || folder.mimeType !== DRIVE_FOLDER_MIME_TYPE) return;
    setBusy(true);
    try {
      setDriveFiles(await listDriveEntries(token, folder.id));
      setDriveFolderId(folder.id);
      setDriveFolderPath((path) => [...path, { id: folder.id, name: folder.name }]);
    } catch (error) {
      reportDriveError(error, "Không thể mở thư mục.");
    } finally {
      setBusy(false);
    }
  }

  async function navigateToDriveFolder(index: number) {
    if (!token) return;
    const folder = driveFolderPath[index];
    if (!folder) return;
    setBusy(true);
    try {
      setDriveFiles(await listDriveEntries(token, folder.id));
      setDriveFolderId(folder.id);
      setDriveFolderPath((path) => path.slice(0, index + 1));
    } catch (error) {
      reportDriveError(error, "Không thể mở thư mục.");
    } finally {
      setBusy(false);
    }
  }

  async function discardDriveChangesAndContinue() {
    const savedProject = savedDriveProjectRef.current;
    if (!savedProject) {
      setNotice({ kind: "error", message: "Không tìm thấy phiên bản đã lưu để khôi phục." });
      return;
    }

    setProjectName(savedProject.name);
    setTemplate(savedProject.template);
    setCells(savedProject.cells);
    setCellLineAlignments(savedProject.cellLineAlignments ?? {});
    setFormat(normalizeFormat(savedProject.format));
    setCellFormats(
      Object.fromEntries(
        Object.entries(savedProject.cellFormats ?? {}).map(([index, cellFormat]) => [
          index,
          normalizeFormat(cellFormat)
        ])
      )
    );
    setCellTextRuns(savedProject.cellTextRuns ?? {});
    setOffsetX(savedProject.offsetX);
    setOffsetY(savedProject.offsetY);
    setSelectedIndex(0);
    setSelectedCellIndices([0]);
    setTextSelection(undefined);
    setUndoSnapshot(undefined);
    setOverflowIndices([]);
    setSavedDriveSnapshot(projectSnapshot(savedProject));
    setCustomEditorOpen(Boolean(savedProject.template.custom));
    setUnsavedPromptOpen(false);
    await openDriveList(true);
  }

  async function saveDriveChangesAndContinue() {
    const saved = await saveToDrive();
    if (!saved) return;
    setUnsavedPromptOpen(false);
    await openDriveList(true);
  }

  async function createDriveSubfolder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = folderNameDraft.trim();
    if (!token || !driveFolderId || !name) return;
    setBusy(true);
    try {
      await createDriveFolder(token, driveFolderId, name);
      setDriveFiles(await listDriveEntries(token, driveFolderId));
      setFolderNameDraft("");
      setFolderCreatorOpen(false);
      setNotice({ kind: "success", message: `Đã tạo thư mục "${name}".` });
    } catch (error) {
      reportDriveError(error, "Tạo thư mục thất bại.");
    } finally {
      setBusy(false);
    }
  }

  async function createNewDriveProject(enteredName: string) {
    const name = enteredName.trim().replace(/\.json$/i, "").trim();
    if (!token || !driveFolderId || !name) return;
    setBusy(true);
    const freshProject: LabelProject = {
      schemaVersion: 1,
      name,
      template,
      offsetX: 0,
      offsetY: 0,
      cells: createEmptyCells(template),
      cellLineAlignments: {},
      format: DEFAULT_FORMAT,
      cellFormats: {},
      cellTextRuns: {},
      updatedAt: new Date().toISOString()
    };
    try {
      const saved = await saveDriveProject(token, driveFolderId, freshProject);
      savedDriveProjectRef.current = freshProject;
      setSavedDriveSnapshot(projectSnapshot(freshProject));
      setProjectName(freshProject.name);
      setCurrentFileId(saved.id);
      setCurrentFileName(saved.name);
      setTemplate(freshProject.template);
      setCells(freshProject.cells);
      setCellLineAlignments({});
      setFormat(DEFAULT_FORMAT);
      setCellFormats({});
      setCellTextRuns({});
      setOffsetX(0);
      setOffsetY(0);
      setSelectedIndex(0);
      setSelectedCellIndices([0]);
      setTextSelection(undefined);
      setUndoSnapshot(undefined);
      setOverflowIndices([]);
      setCustomEditorOpen(Boolean(freshProject.template.custom));
      setDriveFiles(await listDriveEntries(token, driveFolderId));
      setDriveModalOpen(false);
      setProjectCreatorOpen(false);
      setNewProjectNameDraft("");
      setNotice({ kind: "success", message: "Đã tạo tem mới trong thư mục đang mở." });
    } catch (error) {
      reportDriveError(error, "Tạo tem mới thất bại.");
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
      const driveVersion = {
        ...loaded,
        name: loaded.name || file.name.replace(/\.json$/i, "")
      };
      savedDriveProjectRef.current = driveVersion;
      setSavedDriveSnapshot(projectSnapshot(driveVersion));
      let project = driveVersion;
      let recoveredLocalDraft = false;
      let draftWarning: string | undefined;
      try {
        const draft = window.localStorage.getItem(draftStorageKey(DRAFT_KEY, file.id));
        if (draft) {
          const parsed: unknown = JSON.parse(draft);
          if (!isValidProject(parsed) || parsed.cells.length > 800) {
            draftWarning = "Bản nháp cục bộ của dự án không hợp lệ. Đã mở phiên bản Google Drive.";
          } else {
            if (isLocalDraftNewer(parsed.updatedAt, file.modifiedTime ?? loaded.updatedAt)) {
              project = parsed;
              recoveredLocalDraft = true;
            }
          }
        }
      } catch (error) {
        draftWarning = `Không thể đọc bản nháp riêng của dự án: ${error instanceof Error ? error.message : "lỗi không xác định"
          }. Đã mở phiên bản Google Drive.`;
      }
      setProjectName(project.name || file.name.replace(/\.json$/i, ""));
      setTemplate(project.template);
      setCells(project.cells);
      setCellLineAlignments(project.cellLineAlignments ?? {});
      setFormat(normalizeFormat(project.format));
      setCellFormats(
        Object.fromEntries(
          Object.entries(project.cellFormats ?? {}).map(([index, cellFormat]) => [
            index,
            normalizeFormat(cellFormat)
          ])
        )
      );
      setCellTextRuns(project.cellTextRuns ?? {});
      setOffsetX(project.offsetX);
      setOffsetY(project.offsetY);
      setSelectedIndex(0);
      setTextSelection(undefined);
      setUndoSnapshot(undefined);
      setCurrentFileId(file.id);
      setCurrentFileName(file.name);
      setCustomEditorOpen(Boolean(project.template.custom));
      setDriveModalOpen(false);
      setProjectCreatorOpen(false);
      setNewProjectNameDraft("");
      setNotice(draftWarning
        ? { kind: "error", message: draftWarning }
        : {
          kind: "success",
          message: recoveredLocalDraft
            ? `Đã khôi phục bản nháp cục bộ mới hơn cho "${file.name}".`
            : `Đã mở "${file.name}".`
        });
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
      if (currentFileId === file.id) {
        setCurrentFileName(nextName);
        setProjectName(nextName.replace(/\.json$/i, ""));
      }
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
      if (currentFileId === file.id) {
        setCurrentFileId(undefined);
        setCurrentFileName(undefined);
        savedDriveProjectRef.current = undefined;
        setSavedDriveSnapshot(undefined);
      }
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
          <Image
            className="brand-logo"
            src="/anthinh-logo.png"
            alt="AnThinh"
            width={1782}
            height={520}
            loading="eager"
          />
        </div>
        {/* <div className="topbar-divider" /> */}
        <div className="header-format-tools" aria-label="Định dạng tem">
          <div className="ribbon-group template-picker">
            <span className="ribbon-label">MẪU GIẤY</span>
            <select
              value={templateSelectValue}
              onChange={(event) => applyTemplateOption(event.target.value)}
              aria-label="Chọn mẫu giấy"
            >
              {/* <optgroup label="Mẫu giấy Tomy">
              {TOMY_TEMPLATES.map((item) => (
                <option value={item.id} key={item.id}>{item.name}</option>
              ))}
            </optgroup>
            {presets.length > 0 && (
              <optgroup label="Mẫu tùy chỉnh đã lưu">
                {presets.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
              </optgroup>
            )}
            <option value="custom">Tùy chỉnh thông số…</option> */}
              {TOMY_TEMPLATES.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}

              {presets.length > 0 && (
                <>
                  {presets.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>
          <div className="ribbon-separator" />
          <div className="ribbon-group text-tools">
            <span className="ribbon-label">ĐỊNH DẠNG</span>
            <div className="format-controls">
              <label className="font-family-control">
                <select
                  value={selectedFormat.fontFamily}
                  onChange={(event) =>
                    updateFormat("fontFamily", event.target.value as TextFormat["fontFamily"])
                  }
                  aria-label="Phông chữ"
                  title="Phông chữ"
                >
                  {Object.keys(FONT_FAMILIES).map((family) => (
                    <option value={family} key={family}>{family}</option>
                  ))}
                </select>
              </label>
              <div className="font-size-control" title="Cỡ chữ từ 4 đến 72 pt">
                <button
                  type="button"
                  className="number-stepper-button"
                  aria-label="Giảm cỡ chữ"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => adjustFontSize(-0.5)}
                >−</button>
                <input
                  ref={fontSizeInput}
                  type="text"
                  inputMode="decimal"
                  value={fontSizeDraft}
                  onChange={(event) => changeFontSizeDraft(event.target.value)}
                  onBlur={commitFontSizeDraft}
                  aria-label="Cỡ chữ, pt"
                />
                <span>pt</span>
                <button
                  type="button"
                  className="number-stepper-button"
                  aria-label="Tăng cỡ chữ"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => adjustFontSize(0.5)}
                >+</button>
              </div>
              <button
                type="button"
                className={`format-icon-button${selectedFormat.bold ? " active" : ""}`}
                onClick={() => updateFormat("bold", !selectedFormat.bold)}
                aria-label="In đậm"
                title="In đậm"
              ><strong>B</strong></button>
              <span className="format-mini-separator" />
              {(["left", "center", "right", "justify"] as const).map((alignment) => (
                <button
                  type="button"
                  key={alignment}
                  className={`format-icon-button align-icon${selectedFormat.align === alignment ? " active" : ""}`}
                  onClick={() => updateFormat("align", alignment)}
                  aria-label={`Căn ${alignmentLabels[alignment]} ${alignmentTargetDescription}`}
                  title={`Căn ${alignmentLabels[alignment]} ${alignmentTargetDescription}`}
                ><span className={`align-glyph ${alignment}`} /></button>
              ))}
              <label className="vertical-align-control">
                <select
                  value={selectedFormat.verticalAlign}
                  onChange={(event) =>
                    updateFormat("verticalAlign", event.target.value as TextFormat["verticalAlign"])
                  }
                  aria-label="Căn dọc"
                  title="Căn dọc trong tem"
                >
                  <option value="top">Trên</option>
                  <option value="middle">Giữa</option>
                  <option value="bottom">Dưới</option>
                </select>
              </label>
              <div className="line-spacing-control" title="Khoảng cách dòng từ 0,7 đến 3">
                <span>↕</span>
                <button
                  type="button"
                  className="number-stepper-button"
                  aria-label="Giảm khoảng cách dòng"
                  onClick={() => adjustLineSpacing(-0.05)}
                >−</button>
                <input
                  ref={lineSpacingInput}
                  type="text"
                  inputMode="decimal"
                  value={lineSpacingDraft}
                  onChange={(event) => changeLineSpacingDraft(event.target.value)}
                  onBlur={commitLineSpacingDraft}
                  aria-label="Khoảng cách dòng"
                />
                <button
                  type="button"
                  className="number-stepper-button"
                  aria-label="Tăng khoảng cách dòng"
                  onClick={() => adjustLineSpacing(0.05)}
                >+</button>
              </div>
            </div>
          </div>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className={`google-button${token ? " connected" : ""}`}
            onClick={() => void openDriveList()}
            disabled={busy || (!googleReady && Boolean(clientId))}
            style={{ fontSize: "10px" }}
          >
            <Icon name={token ? "folder" : "drive"} />
            {token ? "Drive" : "Kết nối Drive"}
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => void saveToDrive()}
            disabled={busy || Boolean(currentFileId && !hasUnsavedDriveChanges)}
            title={currentFileId && !hasUnsavedDriveChanges ? "Tem đã được cập nhật trên Drive" : "Lưu thay đổi lên Google Drive"}
            style={{ fontSize: "10px" }}
          >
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
            <span>In</span>
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className="settings-sidebar no-print">
          <div className="sidebar-section sidebar-project-section">
            <div className="section-title">
              <span>Tên tem</span>
            </div>
            <button
              type="button"
              className="sidebar-project-file"
              disabled={busy}
              title={currentFileName?.replace(/\.json$/i, "") ?? "Chưa mở file JSON"}
              onClick={() => void openDriveList()}
            >
              <Icon name="save" size={15} />
              <span>{currentFileName?.replace(/\.json$/i, "") ?? "Chưa mở file JSON"}</span>
            </button>
          </div>
          <div className="sidebar-section">
            <div className="section-title"><span>Thông số tem</span></div>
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
              {/* <span className="calibration-indicator"><i /> LIVE</span> */}
            </div>
            {/* <p className="section-help">Bù trừ lệch cơ học trên máy in của bạn.</p> */}
            <div className="offset-fields">
              <label>
                <span>Trái / Phải</span>
                <div className="offset-stepper">
                  <button type="button" className="offset-step-button" aria-label="Dịch tem sang trái thêm 0,5 mm" onClick={() => setOffsetX((value) => Number((value - 0.5).toFixed(2)))}>−</button>
                  <input type="number" step={0.5} value={offsetX} aria-label="Điều chỉnh trái hoặc phải" onChange={(event) => setOffsetX(Number(event.target.value) || 0)} />
                  <b>mm</b>
                  <button type="button" className="offset-step-button" aria-label="Dịch tem sang phải thêm 0,5 mm" onClick={() => setOffsetX((value) => Number((value + 0.5).toFixed(2)))}>+</button>
                </div>
                <small className="offset-field-hint">+ sang phải · − sang trái</small>
              </label>
              <label>
                <span>Trên / Dưới</span>
                <div className="offset-stepper">
                  <button type="button" className="offset-step-button" aria-label="Dịch tem lên trên thêm 0,5 mm" onClick={() => setOffsetY((value) => Number((value - 0.5).toFixed(2)))}>−</button>
                  <input type="number" step={0.5} value={offsetY} aria-label="Điều chỉnh lên trên hoặc xuống dưới" onChange={(event) => setOffsetY(Number(event.target.value) || 0)} />
                  <b>mm</b>
                  <button type="button" className="offset-step-button" aria-label="Dịch tem xuống dưới thêm 0,5 mm" onClick={() => setOffsetY((value) => Number((value + 0.5).toFixed(2)))}>+</button>
                </div>
                <small className="offset-field-hint">+ xuống dưới · − lên trên</small>
              </label>
            </div>
            {/* <p className="offset-directions">
              <strong>Cách bù lệch:</strong> Bản in lệch lên → nhập số dương ở ô Trên / Dưới để đẩy tem xuống;
              lệch xuống → số âm để đẩy tem lên. Bản in lệch trái → số dương ở ô Trái / Phải;
              lệch phải → số âm.
            </p> */}
            <button type="button" className="reset-offset" onClick={() => { setOffsetX(0); setOffsetY(0); }}>Đặt lại về 0 mm</button>
            {!templateFitsA4(template, offsetX, offsetY) && (
              <p className="validation-error">Offset hiện tại đẩy tem ra ngoài khổ A4.</p>
            )}
          </div>

          {/* <div className="sidebar-section actions-section">
            <div className="section-title"><span>Thao tác nhanh</span></div>
            <ToolbarButton onClick={duplicateSelected}><Icon name="copy" size={16} /> Nhân bản ô đang chọn</ToolbarButton>
            <ToolbarButton onClick={fillBlanks}><Icon name="check" size={16} /> Điền dữ liệu ô trống</ToolbarButton>
            <ToolbarButton onClick={undoBulkEdit} disabled={!undoSnapshot}>Hoàn tác thao tác hàng loạt</ToolbarButton>
            <ToolbarButton onClick={clearAll} className="danger-action"><Icon name="trash" size={16} /> Xóa toàn bộ nội dung</ToolbarButton>
          </div> */}

          {/* <div className="sidebar-footer">
            <div className="local-badge"><span /> Đang lưu trên thiết bị</div>
            <span>Chỉ bạn mới xem được bản nháp này.</span>
          </div> */}
        </aside>

        <section className="canvas-workspace" aria-label="Bản thiết kế tem">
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

          <div className="sheet-scroll-area">
            <SheetCanvas
              template={template}
              cells={cells}
              format={format}
              cellFormats={cellFormats}
              cellTextRuns={cellTextRuns}
              cellLineAlignments={cellLineAlignments}
              selectedIndex={selectedIndex}
              calibrationMode={calibrationMode}
              selectionRestoreToken={selectionRestoreToken}
              lineAlignmentChangeToken={lineAlignmentChangeToken}
              textSelection={textSelection}
              offsetX={offsetX}
              offsetY={offsetY}
              onSelect={setSelectedIndex}
              onCellSelectionChange={handleCellSelectionChange}
              onChange={setCell}
              onTextSelection={(index, start, end) => {
                setTextSelection({ index, start, end });
              }}
              onPasteGrid={pasteGrid}
              onFillRange={fillRange}
              onFillHandle={fillHandle}
              onOverflowChange={setOverflowIndices}
            />
          </div>
          {/* <div className="canvas-hint no-print">
            <span className="keyboard-hint">Chọn đoạn chữ để đổi phông, cỡ chữ hoặc in đậm riêng</span>
            <span className="keyboard-hint"><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> Di chuyển con trỏ chữ</span>
            <span className="keyboard-hint"><kbd>Shift</kbd> + click chọn vùng · <kbd>Ctrl</kbd> + <kbd>D</kbd> điền xuống</span>
            <span className="keyboard-hint">Giữ và kéo chấm xanh; vùng màu cam là nơi sẽ được sao chép</span>
            <span className="keyboard-hint"><kbd>Enter</kbd> xuống ô bên dưới · <kbd>Ctrl</kbd> + <kbd>Enter</kbd> xuống dòng</span>
            <span className="keyboard-hint">Click lần 1 chọn ô · click lần 2 để sửa</span>
            <span className="keyboard-hint"><kbd>Tab</kbd> Ô kế tiếp</span>
            <span className="paste-hint">Sao chép / dán vùng Excel bằng <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>V</kbd></span>
          </div> */}
        </section>
      </div>

      {(notice || overflowIndices.length > 0) && (
        <div className="toast-stack no-print">
          {notice && (
            <div
              className={`notice ${notice.kind}`}
              role={notice.kind === "error" || notice.kind === "warning" ? "alert" : "status"}
            >
              <span>
                {notice.kind === "success"
                  ? "✓"
                  : notice.kind === "error" || notice.kind === "warning"
                    ? "!"
                    : "i"}
              </span>
              <p>{notice.message}</p>
              <button type="button" onClick={() => setNotice(undefined)} aria-label="Đóng thông báo">×</button>
            </div>
          )}
          {overflowIndices.length > 0 && (
            <div className="notice warning" role="status">
              <span>!</span>
              <p>
                Có thể bị cắt nội dung ở {overflowIndices.length} tem:{" "}
                {overflowIndices.slice(0, 8).map((index) => index + 1).join(", ")}
                {overflowIndices.length > 8 ? ", …" : ""}. Hãy giảm cỡ chữ hoặc rút ngắn nội dung trước khi in.
              </p>
            </div>
          )}
        </div>
      )}

      {unsavedPromptOpen && (
        <div className="modal-backdrop no-print" role="presentation">
          <section
            ref={unsavedDialogRef}
            className="unsaved-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="unsaved-dialog-title"
            onKeyDown={containDialogFocus}
          >
            <div className="dialog-heading">
              <div className="dialog-icon"><Icon name="save" size={20} /></div>
              <div>
                <h2 id="unsaved-dialog-title">Tem đang có thay đổi chưa cập nhật</h2>
                <p>{currentFileName?.replace(/\.json$/i, "") ?? "Tem hiện tại"}</p>
              </div>
            </div>
            <p className="unsaved-dialog-message">
              Chọn cách xử lý trước khi mở tem khác. Bản nháp trên thiết bị vẫn được lưu riêng.
            </p>
            <div className="unsaved-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => setUnsavedPromptOpen(false)}
              >
                Ở lại tem này
              </button>
              <button
                type="button"
                className="secondary-button discard-changes-button"
                disabled={busy}
                onClick={() => void discardDriveChangesAndContinue()}
              >
                Bỏ thay đổi
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={busy || !token || !driveFolderId}
                onClick={() => void saveDriveChangesAndContinue()}
              >
                Cập nhật & chọn tem khác
              </button>
            </div>
          </section>
        </div>
      )}

      {driveModalOpen && (
        <div className="modal-backdrop no-print" role="presentation">
          <section
            ref={driveDialogRef}
            className="drive-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="drive-dialog-title"
            onKeyDown={containDialogFocus}
          >
            <div className="dialog-heading">
              <div className="dialog-icon"><Icon name="drive" size={20} /></div>
              <div>
                <h2 id="drive-dialog-title">{token ? "Google Drive của bạn" : "Kết nối Google Drive"}</h2>
                <p>
                  {token
                    ? currentFileId
                      ? driveFolderPath.map((folder) => folder.name).join(" / ")
                      : "Chọn tem đã đặt tên hoặc tạo tem mới để bắt đầu chỉnh sửa."
                    : "Cần kết nối Drive để tiếp tục."}
                </p>
              </div>
              {token && currentFileId && (
                <button type="button" className="close-button" onClick={() => setDriveModalOpen(false)} aria-label="Đóng">×</button>
              )}
            </div>
            {!token ? (
              <div className="drive-connect-state">
                {!clientId ? (
                  <div className="drive-auth-error">
                    Chưa cấu hình NEXT_PUBLIC_GOOGLE_CLIENT_ID. Hãy cấu hình OAuth để tiếp tục.
                  </div>
                ) : notice?.kind === "error" ? (
                  <div className="drive-auth-error">{notice.message}</div>
                ) : null}
                <button
                  type="button"
                  className="primary-button"
                  onClick={connectGoogle}
                  disabled={busy || !clientId || !googleReady}
                >
                  <Icon name="drive" />
                  {busy
                    ? "Đang kết nối..."
                    : !clientId
                      ? "Chưa cấu hình OAuth"
                      : googleReady
                        ? "Kết nối Google Drive"
                        : "Đang tải Google..."}
                </button>
              </div>
            ) : (
              <>
                {notice?.kind === "error" && (
                  <div className="drive-auth-error drive-browser-error" role="alert">
                    {notice.message}
                  </div>
                )}
                <div className="drive-browser-toolbar">
                  <nav className="drive-breadcrumbs" aria-label="Đường dẫn thư mục">
                    {driveFolderPath.map((folder, index) => (
                      <button
                        key={folder.id}
                        type="button"
                        className="folder-crumb"
                        disabled={busy || index === driveFolderPath.length - 1}
                        onClick={() => void navigateToDriveFolder(index)}
                      >
                        {index > 0 && <span aria-hidden="true">/</span>}
                        {folder.name}
                      </button>
                    ))}
                  </nav>
                  <div className="drive-browser-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => {
                        if (folderCreatorOpen) {
                          setFolderCreatorOpen(false);
                          setFolderNameDraft("");
                        } else {
                          setFolderCreatorOpen(true);
                          setProjectCreatorOpen(false);
                          setNewProjectNameDraft("");
                          setFolderNameDraft("");
                        }
                      }}
                    >
                      + Thư mục
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy || !driveFolderId}
                      onClick={() => void refreshDriveList()}
                      title="Làm mới danh sách Drive"
                    >
                      <Icon name="refresh" size={14} />
                      Làm mới
                    </button>
                    <button
                      type="button"
                      className="small-primary"
                      disabled={busy || !driveFolderId}
                      onClick={() => {
                        if (projectCreatorOpen) {
                          setProjectCreatorOpen(false);
                          setNewProjectNameDraft("");
                        } else {
                          setProjectCreatorOpen(true);
                          setFolderCreatorOpen(false);
                          setFolderNameDraft("");
                          setNewProjectNameDraft("");
                        }
                      }}
                    >
                      <Icon name="plus" size={14} />
                      Tem mới
                    </button>
                  </div>
                </div>
                {folderCreatorOpen && (
                  <form className="folder-create-form" onSubmit={(event) => void createDriveSubfolder(event)}>
                    <input
                      autoFocus
                      value={folderNameDraft}
                      onChange={(event) => setFolderNameDraft(event.target.value)}
                      aria-label="Tên thư mục mới"
                      placeholder="Tên thư mục mới"
                    />
                    <button type="submit" className="small-primary" disabled={busy || !folderNameDraft.trim()}>
                      Tạo thư mục
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => setFolderCreatorOpen(false)}
                    >
                      Hủy
                    </button>
                  </form>
                )}
                {projectCreatorOpen && (
                  <form
                    className="project-create-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void createNewDriveProject(newProjectNameDraft);
                    }}
                  >
                    <input
                      autoFocus
                      required
                      value={newProjectNameDraft}
                      onChange={(event) => setNewProjectNameDraft(event.target.value)}
                      aria-label="Tên file tem mới"
                      placeholder="Tên file mới (không cần nhập .json)"
                    />
                    <button
                      type="submit"
                      className="small-primary"
                      disabled={busy || !newProjectNameDraft.trim().replace(/\.json$/i, "").trim()}
                    >
                      Tạo file
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => {
                        setProjectCreatorOpen(false);
                        setNewProjectNameDraft("");
                      }}
                    >
                      Hủy
                    </button>
                  </form>
                )}
                <div className="drive-file-list">
                  {driveFiles.length === 0 ? (
                    <div className="empty-drive">
                      <Icon name="folder" size={28} />
                      <strong>Thư mục này đang trống</strong>
                      <span>Tạo thư mục con hoặc tạo tem mới để bắt đầu.</span>
                    </div>
                  ) : driveFiles.map((entry) => {
                    const isFolder = entry.mimeType === DRIVE_FOLDER_MIME_TYPE;
                    const displayName = isFolder ? entry.name : entry.name.replace(/\.json$/i, "");
                    return (
                      <div className={`drive-file-row${isFolder ? " drive-folder-row" : ""}`} key={entry.id}>
                        <div
                          className={`file-type-icon${isFolder ? " folder-type-icon" : " label-type-icon"}`}
                          title={isFolder ? "Thư mục" : "Tem nhãn"}
                        >
                          {isFolder ? <Icon name="folder" size={16} /> : <Icon name="label" size={18} />}
                        </div>
                        <div className="file-name-area">
                          <div className="file-name-heading">
                            {renameId === entry.id ? (
                              <form onSubmit={(event) => { event.preventDefault(); void renameFile(entry); }}>
                                <input value={renameValue} onChange={(event) => setRenameValue(event.target.value)} autoFocus aria-label="Tên mới" />
                              </form>
                            ) : <strong title={displayName}>{displayName}</strong>}
                            {!isFolder && (
                              <span
                                className="file-template-badge"
                                title={entry.templateName ? `Mẫu tem: ${entry.templateName}` : "Chưa xác định được mẫu tem"}
                              >
                                {entry.templateName ?? "Chưa rõ mẫu"}
                              </span>
                            )}
                          </div>
                          <span>
                            {isFolder
                              ? "Thư mục"
                              : entry.modifiedTime
                                ? new Date(entry.modifiedTime).toLocaleString("vi-VN")
                                : "Dự án tem"}
                          </span>
                        </div>
                        {isFolder ? (
                          <button
                            type="button"
                            className="open-file"
                            disabled={busy}
                            onClick={() => void openDriveFolder(entry)}
                          >
                            Mở thư mục
                          </button>
                        ) : (
                          <>
                            {renameId === entry.id ? (
                              <button type="button" className="file-action save-rename" disabled={busy} onClick={() => void renameFile(entry)} aria-label="Lưu tên">
                                <Icon name="check" size={16} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="file-action rename-file"
                                disabled={busy}
                                onClick={() => { setRenameId(entry.id); setRenameValue(entry.name.replace(/\.json$/i, "")); }}
                                aria-label="Đổi tên"
                                title="Đổi tên file"
                              >
                                <span>Đổi tên</span>
                              </button>
                            )}
                            <button type="button" className="file-action delete-file" disabled={busy} onClick={() => void removeFile(entry)} aria-label={`Xóa ${entry.name}`}>
                              <Icon name="trash" size={16} />
                            </button>
                            <button type="button" className="open-file" disabled={busy} onClick={() => void openProject(entry)}>
                              Mở
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="dialog-footer">
                  <span>Chỉ liệt kê thư mục và dự án tem trong vùng AnThinh.</span>
                  {currentFileId && (
                    <button type="button" className="secondary-button" onClick={() => setDriveModalOpen(false)}>Đóng</button>
                  )}
                </div>
              </>
            )}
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
