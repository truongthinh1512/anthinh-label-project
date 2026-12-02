import type { InlineTextFormat, LabelTemplate, TextFormat, TextRun } from "./types";

export type PastePlan = {
  updates: Array<{ index: number; value: string }>;
  skipped: number;
  overwritten: number;
};

export type FillHandlePlan = {
  updates: Array<{ index: number; sourceIndex: number }>;
  selectionEnd: number;
};

export function getSelectedLineIndices(text: string, start: number, end: number): number[] {
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)));
  const to = Math.max(from, Math.min(text.length, Math.max(start, end)));
  if (from === to) return [];

  const selected = new Set<number>();
  let lineIndex = 0;
  for (let offset = 0; offset < text.length; offset += 1) {
    if (offset >= from && offset < to) selected.add(lineIndex);
    if (text[offset] === "\n") lineIndex += 1;
  }
  return [...selected];
}

export function reconcileLineAlignments(
  oldValue: string,
  newValue: string,
  alignments: Record<number, TextFormat["align"]>
): Record<number, TextFormat["align"]> | undefined {
  const oldLines = oldValue.split("\n");
  const newLines = newValue.split("\n");
  if (oldLines.length === newLines.length) return alignments;

  let prefixLength = 0;
  while (
    prefixLength < oldLines.length &&
    prefixLength < newLines.length &&
    oldLines[prefixLength] === newLines[prefixLength]
  ) {
    prefixLength += 1;
  }
  let suffixLength = 0;
  while (
    suffixLength < oldLines.length - prefixLength &&
    suffixLength < newLines.length - prefixLength &&
    oldLines[oldLines.length - suffixLength - 1] ===
      newLines[newLines.length - suffixLength - 1]
  ) {
    suffixLength += 1;
  }

  const next: Record<number, TextFormat["align"]> = {};
  Object.entries(alignments).forEach(([lineIndex, alignment]) => {
    const oldIndex = Number(lineIndex);
    let nextIndex: number | undefined;
    if (oldIndex < prefixLength) {
      nextIndex = oldIndex;
    } else if (oldIndex >= oldLines.length - suffixLength) {
      nextIndex = oldIndex - oldLines.length + newLines.length;
    } else {
      const candidate = Math.min(oldIndex, newLines.length - 1);
      if (!(candidate in next)) nextIndex = candidate;
    }
    if (nextIndex !== undefined && nextIndex >= 0) next[nextIndex] = alignment;
  });
  return Object.keys(next).length ? next : undefined;
}

export function createFillHandlePlan(
  sourceIndices: number[],
  destinationIndex: number,
  template: Pick<LabelTemplate, "cols" | "rows">
): FillHandlePlan {
  if (
    !sourceIndices.length ||
    destinationIndex < 0 ||
    destinationIndex >= template.cols * template.rows
  ) {
    return { updates: [], selectionEnd: destinationIndex };
  }

  const sourceSet = new Set(sourceIndices);
  const sourceRows = sourceIndices.map((index) => Math.floor(index / template.cols));
  const sourceColumns = sourceIndices.map((index) => index % template.cols);
  const top = Math.min(...sourceRows);
  const bottom = Math.max(...sourceRows);
  const left = Math.min(...sourceColumns);
  const right = Math.max(...sourceColumns);
  const destinationRow = Math.floor(destinationIndex / template.cols);
  const destinationColumn = destinationIndex % template.cols;
  const fillBottom = Math.max(bottom, destinationRow);
  const fillRight = Math.max(right, destinationColumn);
  const updates: FillHandlePlan["updates"] = [];

  for (let row = top; row <= fillBottom; row += 1) {
    for (let column = left; column <= fillRight; column += 1) {
      const index = row * template.cols + column;
      if (sourceSet.has(index)) continue;
      const sourceRow = top + ((row - top) % (bottom - top + 1));
      const sourceColumn = left + ((column - left) % (right - left + 1));
      updates.push({ index, sourceIndex: sourceRow * template.cols + sourceColumn });
    }
  }

  return {
    updates,
    selectionEnd: fillBottom * template.cols + fillRight
  };
}

export function isGridClipboard(text: string, html: string): boolean {
  return text.includes("\t") || /<(?:table|tr|td)\b/i.test(html);
}

function sameFormat(left: TextRun["format"], right: TextRun["format"]): boolean {
  return (
    left?.fontFamily === right?.fontFamily &&
    left?.fontSize === right?.fontSize &&
    left?.bold === right?.bold
  );
}

function appendRun(target: TextRun[], text: string, format?: TextRun["format"]) {
  if (!text) return;
  const previous = target[target.length - 1];
  if (previous && sameFormat(previous.format, format)) {
    previous.text += text;
  } else {
    target.push({ text, ...(format ? { format: { ...format } } : {}) });
  }
}

export function normalizeTextRuns(runs: TextRun[] | undefined, text: string): TextRun[] {
  if (!runs?.length) return text ? [{ text }] : [];
  const normalized: TextRun[] = [];
  let remaining = text.length;
  for (const run of runs) {
    if (!remaining) break;
    const piece = run.text.slice(0, remaining);
    appendRun(normalized, piece, run.format);
    remaining -= piece.length;
  }
  if (remaining > 0) appendRun(normalized, text.slice(text.length - remaining));
  return normalized;
}

function sliceRuns(runs: TextRun[], start: number, end: number): TextRun[] {
  const result: TextRun[] = [];
  let position = 0;
  for (const run of runs) {
    const runEnd = position + run.text.length;
    const from = Math.max(start, position);
    const to = Math.min(end, runEnd);
    if (from < to) appendRun(result, run.text.slice(from - position, to - position), run.format);
    position = runEnd;
    if (position >= end) break;
  }
  return result;
}

export function formatTextRunRange(
  currentRuns: TextRun[] | undefined,
  text: string,
  start: number,
  end: number,
  patch: Partial<InlineTextFormat>
): TextRun[] {
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)));
  const to = Math.max(from, Math.min(text.length, Math.max(start, end)));
  if (from === to) return normalizeTextRuns(currentRuns, text);

  const runs = normalizeTextRuns(currentRuns, text);
  const formatted = sliceRuns(runs, from, to).map((run) => ({
    ...run,
    format: { ...run.format, ...patch }
  }));
  return [
    ...sliceRuns(runs, 0, from),
    ...formatted,
    ...sliceRuns(runs, to, text.length)
  ].reduce<TextRun[]>((result, run) => {
    appendRun(result, run.text, run.format);
    return result;
  }, []);
}

export function adjustTextRunFontSizes(
  currentRuns: TextRun[] | undefined,
  text: string,
  baseFontSize: number,
  amount: number,
  start = 0,
  end = text.length
): TextRun[] {
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)));
  const to = Math.max(from, Math.min(text.length, Math.max(start, end)));
  const runs = normalizeTextRuns(currentRuns, text);
  if (from === to) return runs;

  let position = 0;
  return runs.reduce<TextRun[]>((result, run) => {
    const runStart = position;
    const runEnd = runStart + run.text.length;
    position = runEnd;
    const selectedStart = Math.max(0, from - runStart);
    const selectedEnd = Math.min(run.text.length, to - runStart);
    if (selectedStart >= selectedEnd) {
      appendRun(result, run.text, run.format);
      return result;
    }

    appendRun(result, run.text.slice(0, selectedStart), run.format);
    const currentSize = run.format?.fontSize ?? baseFontSize;
    const fontSize = Math.min(
      72,
      Math.max(4, Math.round((currentSize + amount) * 100) / 100)
    );
    appendRun(result, run.text.slice(selectedStart, selectedEnd), {
      ...(run.format ?? {}),
      fontSize
    });
    appendRun(result, run.text.slice(selectedEnd), run.format);
    return result;
  }, []);
}

export function formatAtTextPosition(
  runs: TextRun[] | undefined,
  text: string,
  position: number,
  fallback: InlineTextFormat
): InlineTextFormat {
  const bounded = Math.max(0, Math.min(text.length, position));
  let cursor = 0;
  const normalized = normalizeTextRuns(runs, text);
  const run = normalized.find((item) => {
    const contains = bounded < cursor + item.text.length || cursor + item.text.length === text.length;
    cursor += item.text.length;
    return contains;
  });
  return { ...fallback, ...run?.format };
}

export function formatAtTextRange(
  runs: TextRun[] | undefined,
  text: string,
  start: number,
  end: number,
  fallback: InlineTextFormat
): InlineTextFormat {
  const normalized = normalizeTextRuns(runs, text);
  const from = Math.max(0, Math.min(text.length, Math.min(start, end)));
  const to = Math.max(from, Math.min(text.length, Math.max(start, end)));
  if (from === to) return formatAtTextPosition(normalized, text, from, fallback);

  let position = 0;
  for (const run of normalized) {
    if (position + run.text.length > from) return { ...fallback, ...run.format };
    position += run.text.length;
  }
  return fallback;
}

function explicitFormatAtTextPosition(
  runs: TextRun[],
  text: string,
  position: number
): TextRun["format"] | undefined {
  const bounded = Math.max(0, Math.min(text.length, position));
  let cursor = 0;
  for (const run of runs) {
    const end = cursor + run.text.length;
    if (bounded < end || end === text.length) return run.format;
    cursor = end;
  }
  return undefined;
}

export function reconcileTextRuns(
  currentRuns: TextRun[] | undefined,
  oldText: string,
  newText: string,
  insertionPosition: number
): TextRun[] {
  if (!newText) return [];
  const runs = normalizeTextRuns(currentRuns, oldText);
  let prefix = 0;
  while (prefix < oldText.length && prefix < newText.length && oldText[prefix] === newText[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldText.length - prefix &&
    suffix < newText.length - prefix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const inserted = newText.slice(prefix, newText.length - suffix);
  const inherited = explicitFormatAtTextPosition(
    runs,
    oldText,
    Math.min(prefix, insertionPosition),
  );
  const result = [
    ...sliceRuns(runs, 0, prefix),
    ...(inserted ? [{ text: inserted, ...(inherited ? { format: inherited } : {}) }] : []),
    ...sliceRuns(runs, oldText.length - suffix, oldText.length)
  ];
  return result.reduce<TextRun[]>((normalized, run) => {
    appendRun(normalized, run.text, run.format);
    return normalized;
  }, []);
}

export function createPastePlan(
  startIndex: number,
  rows: string[][],
  template: Pick<LabelTemplate, "cols" | "rows">,
  cells: string[]
): PastePlan {
  const updates: PastePlan["updates"] = [];
  let skipped = 0;
  let overwritten = 0;
  const startRow = Math.floor(startIndex / template.cols);
  const startColumn = startIndex % template.cols;

  rows.forEach((row, rowOffset) => {
    row.forEach((value, columnOffset) => {
      const targetRow = startRow + rowOffset;
      const targetColumn = startColumn + columnOffset;
      if (targetRow >= template.rows || targetColumn >= template.cols) {
        skipped += 1;
        return;
      }
      const index = targetRow * template.cols + targetColumn;
      if (cells[index]?.length) overwritten += 1;
      updates.push({ index, value });
    });
  });

  return { updates, skipped, overwritten };
}

export function wouldDiscardGridData(
  cells: string[],
  cellFormats: Record<number, unknown>,
  cellTextRuns: Record<number, TextRun[]>,
  newCellCount: number
): boolean {
  return cells.slice(newCellCount).some(Boolean) ||
    Object.keys(cellFormats).some((index) => Number(index) >= newCellCount) ||
    Object.entries(cellTextRuns).some(
      ([index, runs]) => Number(index) >= newCellCount && runs.some((run) => run.text.length > 0)
    );
}

export function draftStorageKey(baseKey: string, fileId?: string): string {
  return fileId ? `${baseKey}-drive-${fileId}` : baseKey;
}

export function isLocalDraftNewer(localUpdatedAt: string, remoteUpdatedAt?: string): boolean {
  const localTime = Date.parse(localUpdatedAt);
  const remoteTime = Date.parse(remoteUpdatedAt ?? "");
  return Number.isFinite(localTime) && (!Number.isFinite(remoteTime) || localTime > remoteTime);
}
