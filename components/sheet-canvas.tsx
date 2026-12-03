"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  ClipboardEvent,
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent
} from "react";
import { DEFAULT_FORMAT, FONT_FAMILIES } from "@/lib/types";
import { createFillHandlePlan, isGridClipboard } from "@/lib/editor-operations";
import type { CellLineAlignments, LabelTemplate, TextFormat, TextRun } from "@/lib/types";

type SheetCanvasProps = {
  template: LabelTemplate;
  cells: string[];
  format: TextFormat;
  cellFormats: Record<number, TextFormat>;
  cellTextRuns: Record<number, TextRun[]>;
  cellLineAlignments: CellLineAlignments;
  selectedIndex: number;
  calibrationMode: boolean;
  selectionRestoreToken: number;
  lineAlignmentChangeToken: number;
  textSelection?: { index: number; start: number; end: number };
  offsetX: number;
  offsetY: number;
  onSelect: (index: number) => void;
  onCellSelectionChange: (indices: number[]) => void;
  onChange: (index: number, value: string, selectionStart: number) => void;
  onTextSelection: (index: number, start: number, end: number) => void;
  onPasteGrid: (startIndex: number, rows: string[][]) => void;
  onFillRange: (indices: number[], direction: "down" | "right") => void;
  onFillHandle: (sourceIndices: number[], destinationIndex: number) => void;
  onOverflowChange: (indices: number[]) => void;
};

function readEditorSelection(editor: HTMLDivElement) {
  const selection = window.getSelection();
  const anchorNode = selection?.anchorNode;
  const focusNode = selection?.focusNode;
  if (
    !selection?.rangeCount ||
    !anchorNode ||
    !focusNode ||
    !editor.contains(anchorNode) ||
    !editor.contains(focusNode)
  ) {
    return { start: 0, end: 0 };
  }
  const offsetOf = (node: Node, offset: number) => {
    const element = node instanceof Element ? node : node.parentElement;
    const line = element?.closest<HTMLElement>(".label-text-line[data-line-index]");
    if (line && editor.contains(line)) {
      const lineIndex = Number(line.dataset.lineIndex);
      const lines = Array.from(
        editor.querySelectorAll<HTMLElement>(".label-text-line[data-line-index]")
      );
      const lineStart = lines.slice(0, lineIndex).reduce(
        (total, previousLine) => total + (previousLine.textContent?.length ?? 0) + 1,
        0
      );
      const range = document.createRange();
      range.selectNodeContents(line);
      range.setEnd(node, offset);
      return lineStart + range.toString().length;
    }
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.setEnd(node, offset);
    return range.toString().length;
  };
  return {
    start: offsetOf(anchorNode, selection.anchorOffset),
    end: offsetOf(focusNode, selection.focusOffset)
  };
}

function readEditorText(editor: HTMLDivElement) {
  const lines = Array.from(
    editor.querySelectorAll<HTMLElement>(".label-text-line[data-line-index]")
  );
  return lines.length
    ? lines.map((line) => line.textContent ?? "").join("\n")
    : editor.textContent ?? "";
}

function restoreEditorSelection(editor: HTMLDivElement, start: number, end: number) {
  const lines = Array.from(
    editor.querySelectorAll<HTMLElement>(".label-text-line[data-line-index]")
  );
  if (lines.length) {
    function pointInLine(line: HTMLElement, offset: number): [Node, number] {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      const textNodes: Text[] = [];
      let node = walker.nextNode();
      while (node) {
        textNodes.push(node as Text);
        node = walker.nextNode();
      }
      if (!textNodes.length) return [line, 0];

      let remaining = Math.max(0, offset);
      for (const textNode of textNodes) {
        if (remaining <= textNode.length) return [textNode, remaining];
        remaining -= textNode.length;
      }
      const last = textNodes[textNodes.length - 1];
      return [last, last.length];
    }

    function pointAt(offset: number): [Node, number] {
      let remaining = Math.max(0, offset);
      for (let index = 0; index < lines.length; index += 1) {
        const lineLength = lines[index].textContent?.length ?? 0;
        if (remaining <= lineLength) return pointInLine(lines[index], remaining);
        remaining -= lineLength;
        if (index < lines.length - 1) remaining -= 1;
      }
      const last = lines[lines.length - 1];
      return pointInLine(last, last.textContent?.length ?? 0);
    }

    const range = document.createRange();
    const [startNode, startOffset] = pointAt(Math.min(start, end));
    const [endNode, endOffset] = pointAt(Math.max(start, end));
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return;
  }

  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let node = walker.nextNode();
  while (node) {
    textNodes.push(node as Text);
    node = walker.nextNode();
  }
  if (!textNodes.length) return;

  function pointAt(offset: number): [Text, number] {
    let remaining = Math.max(0, offset);
    for (const textNode of textNodes) {
      if (remaining <= textNode.length) return [textNode, remaining];
      remaining -= textNode.length;
    }
    const last = textNodes[textNodes.length - 1];
    return [last, last.length];
  }

  const range = document.createRange();
  const [startNode, startOffset] = pointAt(Math.min(start, end));
  const [endNode, endOffset] = pointAt(Math.max(start, end));
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderTextRunsHtml(
  runs: TextRun[],
  cellFormat: TextFormat,
  selectionRange?: [number, number]
) {
  let position = 0;
  return runs.map((run) => {
    const runStart = position;
    const runEnd = runStart + run.text.length;
    position = runEnd;
    const selectedStart = selectionRange
      ? Math.max(0, Math.min(run.text.length, selectionRange[0] - runStart))
      : run.text.length;
    const selectedEnd = selectionRange
      ? Math.max(0, Math.min(run.text.length, selectionRange[1] - runStart))
      : 0;
    const segments = selectedStart < selectedEnd
      ? [
          { text: run.text.slice(0, selectedStart), selected: false },
          { text: run.text.slice(selectedStart, selectedEnd), selected: true },
          { text: run.text.slice(selectedEnd), selected: false }
        ]
      : [{ text: run.text, selected: false }];
    const fontFamily = FONT_FAMILIES[
      run.format?.fontFamily ?? cellFormat.fontFamily ?? DEFAULT_FORMAT.fontFamily
    ];
    const fontSize = run.format?.fontSize ?? cellFormat.fontSize;
    const fontWeight = (run.format?.bold ?? cellFormat.bold) ? 700 : 400;

    return segments
      .filter((segment) => segment.text)
      .map((segment) =>
        `<span${segment.selected ? ' class="text-selection-highlight"' : ""} style="font-family:${escapeHtml(fontFamily)};font-size:${fontSize}pt;font-weight:${fontWeight}">${escapeHtml(segment.text)}</span>`
      )
      .join("");
  }).join("");
}

function sliceTextRuns(runs: TextRun[], start: number, end: number) {
  let position = 0;
  const sliced: TextRun[] = [];
  runs.forEach((run) => {
    const runStart = position;
    const runEnd = runStart + run.text.length;
    const overlapStart = Math.max(start, runStart);
    const overlapEnd = Math.min(end, runEnd);
    if (overlapStart < overlapEnd) {
      sliced.push({
        ...run,
        text: run.text.slice(overlapStart - runStart, overlapEnd - runStart)
      });
    }
    position = runEnd;
  });
  return sliced;
}

function renderAlignedTextRunsHtml(
  runs: TextRun[],
  cellFormat: TextFormat,
  lineAlignments: Record<number, TextFormat["align"]>,
  selectionRange?: [number, number]
) {
  const text = runs.map((run) => run.text).join("");
  const lineRanges: Array<[number, number]> = [];
  let lineStart = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index === text.length || text[index] === "\n") {
      lineRanges.push([lineStart, index]);
      lineStart = index + 1;
    }
  }
  const lines = lineRanges.map(([start, end], lineIndex) => {
    const localSelection = selectionRange
      ? [
          Math.max(0, selectionRange[0] - start),
          Math.min(end - start, selectionRange[1] - start)
        ] as [number, number]
      : undefined;
    const selectedRange = localSelection && localSelection[0] < localSelection[1]
      ? localSelection
      : undefined;
    const content = renderTextRunsHtml(
      sliceTextRuns(runs, start, end),
      cellFormat,
      selectedRange
    );
    const alignment = lineAlignments[lineIndex] ?? cellFormat.align;
    const textAlignLast = alignment === "justify" ? "justify" : "auto";
    return `<div class="label-text-line" data-line-index="${lineIndex}" style="text-align:${alignment};text-align-last:${textAlignLast}">${content || "<br>"}</div>`;
  });
  return `<div class="label-text-lines">${lines.join("")}</div>`;
}

function getGridSelectionIndices(anchor: number, end: number, columns: number) {
  const anchorRow = Math.floor(anchor / columns);
  const anchorColumn = anchor % columns;
  const endRow = Math.floor(end / columns);
  const endColumn = end % columns;
  const top = Math.min(anchorRow, endRow);
  const bottom = Math.max(anchorRow, endRow);
  const left = Math.min(anchorColumn, endColumn);
  const right = Math.max(anchorColumn, endColumn);
  const indices: number[] = [];

  for (let row = top; row <= bottom; row += 1) {
    for (let column = left; column <= right; column += 1) {
      indices.push(row * columns + column);
    }
  }
  return indices;
}

function cellIndexFromNode(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement;
  const index = Number(element?.closest<HTMLElement>("[data-cell-index]")?.dataset.cellIndex);
  return Number.isInteger(index) ? index : undefined;
}

export function SheetCanvas({
  template,
  cells,
  format,
  cellFormats,
  cellTextRuns,
  cellLineAlignments,
  selectedIndex,
  calibrationMode,
  selectionRestoreToken,
  lineAlignmentChangeToken,
  textSelection,
  offsetX,
  offsetY,
  onSelect,
  onCellSelectionChange,
  onChange,
  onTextSelection,
  onPasteGrid,
  onFillRange,
  onFillHandle,
  onOverflowChange
}: SheetCanvasProps) {
  const editors = useRef<Array<HTMLDivElement | null>>([]);
  const previews = useRef<Array<HTMLDivElement | null>>([]);
  const pendingSelection = useRef<{ index: number; start: number; end: number } | undefined>(undefined);
  const cellRangeDrag = useRef<{
    anchorIndex: number;
    crossedCell: boolean;
    startedInEdit: boolean;
    enterEditOnClick: boolean;
    shiftKey: boolean;
  } | undefined>(undefined);
  const lastClickedCell = useRef<number | undefined>(undefined);
  const pendingEditClick = useRef<{ index: number; x: number; y: number } | undefined>(undefined);
  const fillDrag = useRef<{
    pointerId: number;
    sourceIndices: number[];
    startX: number;
    startY: number;
    started: boolean;
  } | undefined>(undefined);
  const previewDestination = useRef<number | null>(null);
  const restoredSelectionToken = useRef(0);
  const lastLineAlignmentChangeToken = useRef(lineAlignmentChangeToken);
  const [selectionAnchor, setSelectionAnchor] = useState(selectedIndex);
  const [selectionEnd, setSelectionEnd] = useState(selectedIndex);
  const [editingIndex, setEditingIndex] = useState<number>();
  const [showTextSelection, setShowTextSelection] = useState(false);
  const [selectionCancelled, setSelectionCancelled] = useState(false);
  const [fillPreview, setFillPreview] = useState<{
    sourceIndices: number[];
    targetIndices: number[];
  }>();

  useEffect(() => {
    setSelectionAnchor(0);
    setSelectionEnd(0);
    setEditingIndex(undefined);
    setSelectionCancelled(false);
    lastClickedCell.current = undefined;
    pendingEditClick.current = undefined;
    onCellSelectionChange([0]);
    onSelect(0);
  }, [template.id, template.cols, template.rows, onCellSelectionChange, onSelect]);

  useEffect(() => {
    if (lastLineAlignmentChangeToken.current === lineAlignmentChangeToken) return;
    lastLineAlignmentChangeToken.current = lineAlignmentChangeToken;
    setEditingIndex(undefined);
  }, [lineAlignmentChangeToken]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const overflowing = previews.current.flatMap((element, index) =>
        element &&
        (element.scrollHeight > element.clientHeight + 1 ||
          element.scrollWidth > element.clientWidth + 1)
          ? [index]
          : []
      );
      onOverflowChange(overflowing);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [cells, cellFormats, cellTextRuns, cellLineAlignments, format, onOverflowChange, template]);

  useLayoutEffect(() => {
    const click = pendingEditClick.current;
    if (click && editingIndex === click.index) {
      pendingEditClick.current = undefined;
      const editor = editors.current[click.index];
      if (editor) {
        editor.focus();
        const range = document.caretRangeFromPoint(click.x, click.y);
        if (
          range &&
          (range.startContainer === editor || editor.contains(range.startContainer))
        ) {
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        } else {
          const caret = (cells[click.index] ?? "").length;
          restoreEditorSelection(editor, caret, caret);
        }
        const selection = readEditorSelection(editor);
        onTextSelection(click.index, selection.start, selection.end);
      }
      pendingSelection.current = undefined;
      restoredSelectionToken.current = selectionRestoreToken;
      return;
    }

    const selection = pendingSelection.current;
    const shouldRestoreFormatSelection = selectionRestoreToken !== restoredSelectionToken.current;
    if (!selection && !shouldRestoreFormatSelection) return;
    const target = selection ?? {
      index: textSelection?.index ?? selectedIndex,
      start: textSelection?.start ?? 0,
      end: textSelection?.end ?? 0
    };
    const editor = editors.current[target.index];
    if (
      editor &&
      (document.activeElement === document.body ||
        document.activeElement === editor)
    ) {
      if (document.activeElement === document.body) editor.focus();
      restoreEditorSelection(editor, target.start, target.end);
    }
    pendingSelection.current = undefined;
    restoredSelectionToken.current = selectionRestoreToken;
  }, [
    cells,
    cellFormats,
    cellTextRuns,
    editingIndex,
    format,
    selectedIndex,
    selectionRestoreToken,
    showTextSelection,
    textSelection
  ]);

  const selectionIndices = useMemo(() => {
    return getGridSelectionIndices(selectionAnchor, selectionEnd, template.cols);
  }, [selectionAnchor, selectionEnd, template.cols]);
  const selectionSet = useMemo(
    () => new Set(selectionCancelled ? [] : selectionIndices),
    [selectionCancelled, selectionIndices]
  );
  const fillHandleIndex = selectionCancelled
    ? undefined
    : selectionIndices[selectionIndices.length - 1];
  const fillPreviewSourceSet = useMemo(
    () => new Set(fillPreview?.sourceIndices ?? []),
    [fillPreview]
  );
  const fillPreviewTargetSet = useMemo(
    () => new Set(fillPreview?.targetIndices ?? []),
    [fillPreview]
  );

  function updateCellSelection(anchor: number, index: number) {
    setSelectionCancelled(false);
    setSelectionAnchor(anchor);
    setSelectionEnd(index);
    onCellSelectionChange(getGridSelectionIndices(anchor, index, template.cols));
    onSelect(index);
  }

  function selectCell(index: number, extend = false) {
    updateCellSelection(extend ? selectionAnchor : index, index);
  }

  function handleCellMouseEnter(index: number, buttons: number) {
    const drag = cellRangeDrag.current;
    if (!drag) return;
    if ((buttons & 1) === 0) {
      cellRangeDrag.current = undefined;
      return;
    }
    if (drag.anchorIndex !== index) {
      drag.crossedCell = true;
      lastClickedCell.current = undefined;
      setEditingIndex(undefined);
    }
    updateCellSelection(drag.anchorIndex, index);
  }

  function focusReadOnlyCell(index: number) {
    window.requestAnimationFrame(() => {
      const editor = editors.current[index];
      if (editor?.getAttribute("contenteditable") !== "true") editor?.focus();
    });
  }

  function handleCellMouseUp(index: number, event: ReactMouseEvent<HTMLDivElement>) {
    const drag = cellRangeDrag.current;
    cellRangeDrag.current = undefined;
    const selection = window.getSelection();
    const anchorIndex = cellIndexFromNode(selection?.anchorNode ?? null);
    const focusIndex = cellIndexFromNode(selection?.focusNode ?? null);

    if (selection && !selection.isCollapsed && anchorIndex !== undefined &&
      focusIndex !== undefined && anchorIndex !== focusIndex) {
      updateCellSelection(anchorIndex, focusIndex);
      selection.removeAllRanges();
      setShowTextSelection(false);
      setEditingIndex(undefined);
      lastClickedCell.current = undefined;
      onTextSelection(focusIndex, 0, 0);
      focusReadOnlyCell(focusIndex);
      return;
    }
    if (drag?.crossedCell) {
      selection?.removeAllRanges();
      setShowTextSelection(false);
      setEditingIndex(undefined);
      lastClickedCell.current = undefined;
      onTextSelection(index, 0, 0);
      focusReadOnlyCell(index);
      return;
    }
    if (drag?.startedInEdit) {
      lastClickedCell.current = index;
      const editor = editors.current[index];
      if (editor) reportTextSelection(index, editor, true);
      return;
    }
    if (drag?.enterEditOnClick && !drag.shiftKey) {
      pendingEditClick.current = { index, x: event.clientX, y: event.clientY };
      setEditingIndex(index);
      setShowTextSelection(false);
      lastClickedCell.current = undefined;
      return;
    }
    if (drag) {
      lastClickedCell.current = drag.shiftKey ? undefined : index;
      setShowTextSelection(false);
      onTextSelection(index, 0, 0);
      focusReadOnlyCell(index);
    }
  }

  function moveFocus(index: number) {
    if (index < 0 || index >= cells.length) return;
    setEditingIndex(undefined);
    selectCell(index);
    editors.current[index]?.focus();
  }

  function insertText(index: number, insertedText: string) {
    const editor = editors.current[index];
    if (!editor) return;
    const selection = readEditorSelection(editor);
    const start = Math.min(selection.start, selection.end);
    const end = Math.max(selection.start, selection.end);
    const currentText = cells[index] ?? "";
    const nextText = `${currentText.slice(0, start)}${insertedText}${currentText.slice(end)}`;
    const caret = start + insertedText.length;
    pendingSelection.current = { index, start: caret, end: caret };
    setShowTextSelection(false);
    onTextSelection(index, caret, caret);
    onChange(index, nextText, caret);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>, index: number) {
    if ((event.ctrlKey || event.metaKey) && ["d", "r"].includes(event.key.toLowerCase())) {
      event.preventDefault();
      const range = selectionIndices;
      if (range.length > 1) {
        onFillRange(range, event.key.toLowerCase() === "d" ? "down" : "right");
      }
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        if (editingIndex === index) insertText(index, "\n");
      } else {
        moveFocus((index + template.cols) % cells.length);
      }
      return;
    }

    if (event.key === "Tab") {
      event.preventDefault();
      moveFocus((index + (event.shiftKey ? cells.length - 1 : 1)) % cells.length);
      return;
    }

    if (editingIndex !== index) return;
  }

  function handleCopy(event: ClipboardEvent<HTMLDivElement>) {
    const textSelection = window.getSelection();
    if (
      textSelection &&
      !textSelection.isCollapsed &&
      event.currentTarget.contains(textSelection.anchorNode) &&
      event.currentTarget.contains(textSelection.focusNode)
    ) return;

    const indices = selectionIndices;
    event.preventDefault();

    const firstRow = Math.floor(indices[0] / template.cols);
    const firstColumn = indices[0] % template.cols;
    const lastRow = Math.floor(indices[indices.length - 1] / template.cols);
    const lastColumn = indices[indices.length - 1] % template.cols;
    const copiedRows = Array.from({ length: lastRow - firstRow + 1 }, (_, rowOffset) =>
      Array.from({ length: lastColumn - firstColumn + 1 }, (_, columnOffset) => {
        const value = cells[(firstRow + rowOffset) * template.cols + firstColumn + columnOffset] ?? "";
        return value;
      })
    );
    const text = copiedRows.map((row) => row.join("\t")).join("\n");
    const html = `<table>${copiedRows
      .map((row) => `<tr>${row.map((cell) =>
        `<td>${cell.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</td>`
      ).join("")}</tr>`)
      .join("")}</table>`;
    event.clipboardData.setData("text/plain", text);
    event.clipboardData.setData("text/html", html);
  }

  function reportTextSelection(
    index: number,
    editor: HTMLDivElement,
    clearPersistentHighlight = false
  ) {
    setSelectionCancelled(false);
    const selection = readEditorSelection(editor);
    onTextSelection(index, selection.start, selection.end);
    if (clearPersistentHighlight && showTextSelection) {
      pendingSelection.current = { index, start: selection.start, end: selection.end };
      setShowTextSelection(false);
    }
  }

  function updateFillPreview(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = fillDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.started) {
      const deltaX = event.clientX - drag.startX;
      const deltaY = event.clientY - drag.startY;
      if (deltaX * deltaX + deltaY * deltaY < 36) return;
      drag.started = true;
    }

    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-cell-index]");
    const destinationIndex = Number(target?.dataset.cellIndex);
    if (!Number.isInteger(destinationIndex)) {
      previewDestination.current = null;
      setFillPreview(undefined);
      return;
    }
    if (previewDestination.current === destinationIndex) return;
    previewDestination.current = destinationIndex;

    const plan = createFillHandlePlan(drag.sourceIndices, destinationIndex, template);
    if (!plan.updates.length) {
      setFillPreview(undefined);
      return;
    }
    setFillPreview({
      sourceIndices: drag.sourceIndices,
      targetIndices: plan.updates.map(({ index }) => index)
    });
  }

  function finishFillDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = fillDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    updateFillPreview(event);
    fillDrag.current = undefined;
    setFillPreview(undefined);
    previewDestination.current = null;
    if (!drag.started) return;

    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-cell-index]");
    const destinationIndex = Number(target?.dataset.cellIndex);
    if (!Number.isInteger(destinationIndex)) return;

    const plan = createFillHandlePlan(drag.sourceIndices, destinationIndex, template);
    if (!plan.updates.length) return;
    onFillHandle(drag.sourceIndices, destinationIndex);
    setSelectionAnchor(Math.min(...drag.sourceIndices));
    setSelectionEnd(plan.selectionEnd);
    onCellSelectionChange(
      getGridSelectionIndices(Math.min(...drag.sourceIndices), plan.selectionEnd, template.cols)
    );
    onSelect(plan.selectionEnd);
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>, startIndex: number) {
    const pasted = event.clipboardData.getData("text/plain");
    const html = event.clipboardData.getData("text/html");
    event.preventDefault();
    if (isGridClipboard(pasted, html)) {
      const table = html
        ? new DOMParser().parseFromString(html, "text/html").querySelector("table")
        : null;
      const htmlRows = table
        ? Array.from(table.rows).map((row) =>
            Array.from(row.cells).map((cell) => {
              const copy = cell.cloneNode(true) as HTMLTableCellElement;
              copy.querySelectorAll("br").forEach((lineBreak) =>
                lineBreak.replaceWith(document.createTextNode("\n"))
              );
              return copy.textContent ?? "";
            })
          )
        : undefined;
      const rows = htmlRows ?? pasted
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .replace(/\n$/, "")
        .split("\n")
        .map((row) => row.split("\t"));
      onPasteGrid(startIndex, rows);
      return;
    }

    insertText(startIndex, pasted);
  }

  const gridStyle = {
    left: `calc(${template.marginLeft}mm + ${offsetX}mm)`,
    top: `calc(${template.marginTop}mm + ${offsetY}mm)`,
    gridTemplateColumns: `repeat(${template.cols}, ${template.labelWidth}mm)`,
    gridTemplateRows: `repeat(${template.rows}, ${template.labelHeight}mm)`,
    columnGap: `${template.gapX}mm`,
    rowGap: `${template.gapY}mm`
  } satisfies CSSProperties;
  const stageStyle = {
    width: "210mm",
    height: "297mm"
  } satisfies CSSProperties;
  const baseLeft = template.marginLeft;
  const baseTop = template.marginTop;
  const horizontalGuideStyle: CSSProperties = {
    left: `${Math.min(baseLeft, baseLeft + offsetX)}mm`,
    top: `${baseTop}mm`,
    width: `${Math.abs(offsetX)}mm`
  };
  const verticalGuideStyle: CSSProperties = {
    left: `${baseLeft + offsetX}mm`,
    top: `${Math.min(baseTop, baseTop + offsetY)}mm`,
    height: `${Math.abs(offsetY)}mm`
  };
  const offsetDistance = (value: number) =>
    Math.abs(value).toLocaleString("vi-VN", { maximumFractionDigits: 2 });

  useEffect(() => {
    const cancelSelectionOutsidePage = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      if (target.closest(".sheet-page")) return;
      if (target.closest(".topbar, .settings-sidebar, .canvas-toolbar, .no-print, button, input, select, textarea, [role='dialog']")) return;
      if (target.closest(".label-cell")) return;

      setEditingIndex(undefined);
      setShowTextSelection(false);
      setSelectionCancelled(true);
      setFillPreview(undefined);
      lastClickedCell.current = undefined;
      pendingEditClick.current = undefined;
      cellRangeDrag.current = undefined;
      window.getSelection()?.removeAllRanges();
      onCellSelectionChange([]);
      onTextSelection(selectedIndex, 0, 0);
    };

    document.addEventListener("pointerdown", cancelSelectionOutsidePage);
    return () => document.removeEventListener("pointerdown", cancelSelectionOutsidePage);
  }, [selectedIndex, onCellSelectionChange, onTextSelection]);

  return (
    <div className="sheet-stage" style={stageStyle}>
      <div className={`sheet-page${calibrationMode ? " is-calibration" : ""}${template.id === "tem-thung" ? " tem-thung-print-borders" : ""}`}>
        <div className="calibration-sheet" aria-hidden="true">
          <strong>Tomy Studio — A4 printer calibration</strong>
          <p>Print at 100% / Actual size with headers and footers disabled.</p>
          <div className="calibration-horizontal">
            <span>Horizontal test: measure this line (100 mm)</span>
            <i />
          </div>
          <div className="calibration-vertical">
            <span>Vertical test: measure this line (100 mm)</span>
            <i />
          </div>
          <div className="calibration-corner top-left" />
          <div className="calibration-corner top-right" />
          <div className="calibration-corner bottom-left" />
          <div className="calibration-corner bottom-right" />
        </div>
        {!calibrationMode && (offsetX !== 0 || offsetY !== 0) && (
          <div className="offset-preview-guides no-print" aria-hidden="true">
            {offsetX !== 0 && (
              <div className="offset-guide-line offset-guide-horizontal" style={horizontalGuideStyle}>
                <span className="offset-guide-label">
                  {offsetDistance(offsetX)} mm {offsetX > 0 ? "sang phải" : "sang trái"}
                </span>
              </div>
            )}
            {offsetY !== 0 && (
              <div className="offset-guide-line offset-guide-vertical" style={verticalGuideStyle}>
                <span className="offset-guide-label">
                  {offsetDistance(offsetY)} mm {offsetY > 0 ? "xuống dưới" : "lên trên"}
                </span>
              </div>
            )}
          </div>
        )}
        <div className="label-grid" style={gridStyle}>
          {cells.map((value, index) => {
            const cellFormat = cellFormats[index] ?? format;
            const textRuns = cellTextRuns[index] ?? (value ? [{ text: value }] : []);
            const isRangeSelected = selectionSet.has(index);
            const isFillPreviewSource = fillPreviewSourceSet.has(index);
            const isFillPreviewTarget = fillPreviewTargetSet.has(index);
            const highlightRange =
              showTextSelection &&
              textSelection?.index === index &&
              textSelection.start !== textSelection.end
                ? [
                    Math.min(textSelection.start, textSelection.end),
                    Math.max(textSelection.start, textSelection.end)
                  ] as [number, number]
                : undefined;
            const labelStyle = {
              width: `${template.labelWidth}mm`,
              height: `${template.labelHeight}mm`,
              maxWidth: `${template.labelWidth}mm`,
              maxHeight: `${template.labelHeight}mm`
            } satisfies CSSProperties;
            const textStyle = {
              fontSize: `${cellFormat.fontSize}pt`,
              fontWeight: cellFormat.bold ? 700 : 400,
              textAlign: cellFormat.align,
              textAlignLast: cellFormat.align === "justify" ? "justify" : "auto",
              lineHeight: cellFormat.lineSpacing,
              fontFamily: FONT_FAMILIES[cellFormat.fontFamily ?? DEFAULT_FORMAT.fontFamily]
            } satisfies CSSProperties;
            const previewStyle = {
              ...textStyle,
              alignItems: {
                top: "flex-start",
                middle: "center",
                bottom: "flex-end"
              }[cellFormat.verticalAlign ?? DEFAULT_FORMAT.verticalAlign]
            } satisfies CSSProperties;

            return (
              <div
                className={`label-cell${isRangeSelected ? " is-range-selected" : ""}${selectedIndex === index ? " is-selected" : ""}${isFillPreviewSource ? " is-fill-source" : ""}${isFillPreviewTarget ? " is-fill-preview" : ""}`}
                style={labelStyle}
                key={index}
                data-cell-index={index}
                onMouseDown={(event) => {
                  const startedInEdit = editingIndex === index;
                  const enterEditOnClick =
                    !startedInEdit &&
                    !event.shiftKey &&
                    lastClickedCell.current === index &&
                    selectedIndex === index &&
                    selectionIndices.length === 1;
                  cellRangeDrag.current = {
                    anchorIndex: event.shiftKey ? selectionAnchor : index,
                    crossedCell: false,
                    startedInEdit,
                    enterEditOnClick,
                    shiftKey: event.shiftKey
                  };
                  if (!startedInEdit) {
                    event.preventDefault();
                    setEditingIndex(undefined);
                    setShowTextSelection(false);
                    onTextSelection(index, 0, 0);
                  }
                  selectCell(index, event.shiftKey);
                }}
                onMouseEnter={(event) => handleCellMouseEnter(index, event.buttons)}
                onMouseUp={(event) => handleCellMouseUp(index, event)}
              >
                <div
                  ref={(element) => {
                    editors.current[index] = element;
                    previews.current[index] =
                      element?.firstElementChild instanceof HTMLDivElement
                        ? element.firstElementChild
                        : null;
                  }}
                  aria-label={`Tem hàng ${Math.floor(index / template.cols) + 1}, cột ${
                    (index % template.cols) + 1
                  }`}
                  aria-multiline="true"
                  aria-readonly={editingIndex !== index}
                  className={`label-editor${editingIndex === index ? "" : " is-readonly"}`}
                  contentEditable={editingIndex === index}
                  tabIndex={selectedIndex === index ? 0 : -1}
                  role="textbox"
                  style={previewStyle}
                  onFocus={(event) => {
                    onSelect(index);
                    if (editingIndex !== index) {
                      setShowTextSelection(false);
                      onTextSelection(index, 0, 0);
                    } else if (!(showTextSelection && textSelection?.index === index)) {
                      reportTextSelection(index, event.currentTarget);
                    }
                  }}
                  onBlur={() => setShowTextSelection(true)}
                  onInput={(event) => {
                    const editor = event.currentTarget;
                    const value = readEditorText(editor);
                    const selection = readEditorSelection(editor);
                    const caret = Math.min(selection.start, selection.end);
                    pendingSelection.current = { index, start: caret, end: caret };
                    setShowTextSelection(false);
                    onTextSelection(index, selection.start, selection.end);
                    onChange(index, value, caret);
                  }}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                  onKeyUp={(event) => reportTextSelection(index, event.currentTarget, true)}
                  onDoubleClick={(event) => reportTextSelection(index, event.currentTarget, true)}
                  onContextMenu={(event) => reportTextSelection(index, event.currentTarget, true)}
                  onCopy={handleCopy}
                  onPaste={(event) => handlePaste(event, index)}
                  onDrop={(event) => {
                    event.preventDefault();
                    const text = event.dataTransfer.getData("text/plain");
                    insertText(index, text);
                  }}
                  spellCheck={false}
                  dangerouslySetInnerHTML={{
                    __html:
                      cellLineAlignments[index]
                        ? renderAlignedTextRunsHtml(
                          textRuns,
                          cellFormat,
                          cellLineAlignments[index],
                          editingIndex !== index ? highlightRange : undefined
                        )
                        : `<div>${renderTextRunsHtml(textRuns, cellFormat, highlightRange)}</div>`
                  }}
                />
                {index === fillHandleIndex && (
                  <button
                    type="button"
                    className="fill-handle no-print"
                    aria-label="Kéo để sao chép vùng ô đã chọn"
                    title="Kéo để sao chép vùng ô đã chọn"
                    onMouseDown={(event) => event.stopPropagation()}
                    onMouseUp={(event) => event.stopPropagation()}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      fillDrag.current = {
                        pointerId: event.pointerId,
                        sourceIndices: [...selectionIndices],
                        startX: event.clientX,
                        startY: event.clientY,
                        started: false
                      };
                      previewDestination.current = null;
                      setFillPreview(undefined);
                      event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                    onPointerMove={updateFillPreview}
                    onPointerUp={finishFillDrag}
                    onPointerCancel={() => {
                      fillDrag.current = undefined;
                      previewDestination.current = null;
                      setFillPreview(undefined);
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
