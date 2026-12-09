"use client";

import { createPortal } from "react-dom";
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
  onEditingChange: (index: number | undefined) => void;
  onHistory: (redo: boolean) => void;
  projectIdentity: string;
  onCopyCells: (indices: number[], cut: boolean) => string;
  onPasteRich: (marker: string | undefined, start: number, contentOnly: boolean) => boolean;
  onClearCells: (indices: number[], reset: boolean) => void;
  onCancelCut: () => void;
};

// The SVG viewBox is in millimetres. Keep the old 0.5 mm inner border
// footprint at the outside perimeter: the new 1.5 mm stroke extends 1 mm
// into the paper margin. Shared interior cuts are drawn only once.
function CartonCutGuides({
  template, offsetX, offsetY
}: Pick<SheetCanvasProps, "template" | "offsetX" | "offsetY">) {
  const stroke = 1;
  const outsideShift = stroke / 2 - 0.5;
  const { cols, rows, labelWidth, labelHeight, gapX, gapY } = template;
  const width = cols * labelWidth + (cols - 1) * gapX;
  const height = rows * labelHeight + (rows - 1) * gapY;
  const left = -outsideShift;
  const top = -outsideShift;
  const right = width + outsideShift;
  const bottom = height + outsideShift;
  // Deduplicate coincident edges (including zero-gap shared edges).
  const edges = (count: number, size: number, gap: number) =>
    Array.from(new Set(Array.from({ length: count }, (_, i) => [
      i * (size + gap), i * (size + gap) + size
    ]).flat().map(value => Number(value.toFixed(8))))).sort((a, b) => a - b);
  const xEdges = edges(cols, labelWidth, gapX);
  const yEdges = edges(rows, labelHeight, gapY);
  return (
    <svg className="tem-thung-cut-guides" viewBox="0 0 210 297"
      aria-hidden="true" focusable="false">
      <g transform={`translate(${template.marginLeft + offsetX} ${template.marginTop + offsetY})`}
        fill="none" stroke="#000" strokeWidth={stroke}>
        {gapX === 0 && gapY === 0 ? (
          <>
            <rect x={left} y={top} width={right - left} height={bottom - top} />
            {xEdges.slice(1, -1).map(x => (
              <line key={`x-${x}`} x1={x} x2={x} y1={top} y2={bottom} />
            ))}
            {yEdges.slice(1, -1).map(y => (
              <line key={`y-${y}`} x1={left} x2={right} y1={y} y2={y} />
            ))}
          </>
        ) : (
          // Defensive support for nonstandard carton templates with gaps.
          <>
            {xEdges.flatMap((edge, i) => Array.from({ length: rows }, (_, row) => {
              const x = i === 0 ? left : i === xEdges.length - 1 ? right : edge;
              const y1 = row === 0 ? top : row * (labelHeight + gapY);
              const y2 = row === rows - 1 ? bottom : row * (labelHeight + gapY) + labelHeight;
              return <line key={`x-${i}-${row}`} x1={x} x2={x} y1={y1} y2={y2} strokeLinecap="square" />;
            }))}
            {yEdges.flatMap((edge, i) => Array.from({ length: cols }, (_, col) => {
              const y = i === 0 ? top : i === yEdges.length - 1 ? bottom : edge;
              const x1 = col === 0 ? left : col * (labelWidth + gapX);
              const x2 = col === cols - 1 ? right : col * (labelWidth + gapX) + labelWidth;
              return <line key={`y-${i}-${col}`} x1={x1} x2={x2} y1={y} y2={y} strokeLinecap="square" />;
            }))}
          </>
        )}
      </g>
    </svg>
  );
}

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
    const scale = Math.min(300, Math.max(50, cellFormat.lineScales?.[lineIndex] ?? cellFormat.verticalScale ?? 100)) / 100;
    const style = `text-align:${alignment};text-align-last:${textAlignLast}`;
    if (scale === 1) return `<div class="label-text-line" data-line-index="${lineIndex}" style="${style}">${content || "<br>"}</div>`;
    return `<div class="label-text-line label-scaled-line" data-line-index="${lineIndex}" data-scale="${scale}" style="${style}"><div class="label-scaled-inner" style="transform:scaleY(${scale})">${content || "<br>"}</div></div>`;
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
  onOverflowChange,
  onEditingChange, onHistory, projectIdentity, onCopyCells, onPasteRich, onClearCells, onCancelCut
}: SheetCanvasProps) {
  const stageRef = useRef<HTMLDivElement>(null);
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
    x: number;
    y: number;
    handle: HTMLButtonElement;
  } | undefined>(undefined);
  const fillScrollFrame = useRef<number | null>(null);
  const fillScrollTime = useRef<number | null>(null);
  const previewDestination = useRef<number | null>(null);
  const restoredSelectionToken = useRef(0);
  const lastLineAlignmentChangeToken = useRef(lineAlignmentChangeToken);
  const [selectionAnchor, setSelectionAnchor] = useState(selectedIndex);
  const [selectionEnd, setSelectionEnd] = useState(selectedIndex);
  const [editingIndex, setEditingIndex] = useState<number>();
  useEffect(() => { onEditingChange(editingIndex); }, [editingIndex, onEditingChange]);
  const composing = useRef(false);
  const mounted = useRef(true);
  const latestPaste = useRef({ onPasteRich, onPasteGrid });
  latestPaste.current = { onPasteRich, onPasteGrid };
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const [menu, setMenu] = useState<{x:number;y:number;index:number;indices:number[]}>();
  const [clipboardHint,setClipboardHint] = useState("");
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
    // Preserve edit mode and logical selection after applying line formatting.
  }, [lineAlignmentChangeToken]);

  useLayoutEffect(() => {
    let frame = 0;
    let alive = true;
    const scaled = editors.current.flatMap(editor => editor ? Array.from(editor.querySelectorAll<HTMLElement>(".label-scaled-line")) : []);
    function measure() {
      if (!alive) return;
      for (const line of scaled) {
        const inner = line.firstElementChild as HTMLElement | null;
        if (!inner || !line.isConnected) continue;
        const scale = Number(line.dataset.scale);
        // offsetHeight excludes the CSS transform and page preview zoom.
        const naturalHeight = parseFloat(getComputedStyle(inner).height) || inner.offsetHeight;
        const height = naturalHeight * scale;
        line.style.height = `${height}px`;
      }
      const overflowing = editors.current.flatMap((editor,index) => {
        if (!editor || index>=cells.length) return [];
        const content = editor.firstElementChild as HTMLElement | null;
        if (!content) return [];
        const css=getComputedStyle(editor);
        const availableH=editor.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
        const availableW=editor.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
        return content.scrollHeight>availableH+1 || content.offsetHeight>availableH+1 || content.scrollWidth>availableW+1 ? [index] : [];
      });
      onOverflowChange(overflowing);
    }
    function schedule() { cancelAnimationFrame(frame); frame=requestAnimationFrame(measure); }
    measure();
    const observer=typeof ResizeObserver!=="undefined" ? new ResizeObserver(schedule) : undefined;
    scaled.forEach(line=>{if(line.firstElementChild) observer?.observe(line.firstElementChild);});
    document.fonts?.ready.then(()=>{if(alive)schedule();});
    window.addEventListener("beforeprint",measure);
    window.addEventListener("resize",schedule);
    return ()=>{alive=false;cancelAnimationFrame(frame);observer?.disconnect();window.removeEventListener("beforeprint",measure);window.removeEventListener("resize",schedule);};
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
      pendingSelection.current = undefined;
      restoredSelectionToken.current = selectionRestoreToken;
    } else if (!editor || editingIndex !== target.index) {
      pendingSelection.current = undefined;
      restoredSelectionToken.current = selectionRestoreToken;
    }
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
    if (event.nativeEvent.isComposing || composing.current) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) { event.preventDefault(); onHistory(key === "y" || event.shiftKey); return; }
    if (event.key === "Escape") { setMenu(undefined); onCancelCut(); if (editingIndex === index) { setEditingIndex(undefined); setShowTextSelection(false); onTextSelection(index,0,0); } return; }
    if (editingIndex !== index && (event.key === "Delete" || event.key === "Backspace")) { event.preventDefault(); onClearCells(selectionIndices,false); return; }
    if ((event.ctrlKey || event.metaKey) && ["d", "r"].includes(event.key.toLowerCase())) {
      event.preventDefault();
      const range = selectionIndices;
      if (range.length > 1) {
        onFillRange(range, event.key.toLowerCase() === "d" ? "down" : "right");
      }
      return;
    }

    if (editingIndex === index && (event.key === "Backspace" || event.key === "Delete")) {
      const editor=editors.current[index];
      if(editor) {
        const sel=readEditorSelection(editor), text=cells[index]??"";
        const start=Math.min(sel.start,sel.end), end=Math.max(sel.start,sel.end);
        if (start!==end || (event.key==="Backspace" && text[start-1]==="\n") || (event.key==="Delete" && text[start]==="\n")) {
          event.preventDefault();
          const from=start===end && event.key==="Backspace" ? start-1 : start;
          const to=start===end && event.key==="Delete" ? end+1 : end;
          pendingSelection.current={index,start:from,end:from};
          onChange(index,text.slice(0,from)+text.slice(to),from);onTextSelection(index,from,from);return;
        }
      }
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

  function makeClipboard(indices: number[], cut: boolean) {
    const marker = onCopyCells(indices, cut);
    const firstRow = Math.min(...indices.map(i => Math.floor(i / template.cols)));
    const firstColumn = Math.min(...indices.map(i => i % template.cols));
    const lastRow = Math.max(...indices.map(i => Math.floor(i / template.cols)));
    const lastColumn = Math.max(...indices.map(i => i % template.cols));
    const rows = Array.from({length:lastRow-firstRow+1},(_,r)=>Array.from({length:lastColumn-firstColumn+1},(_,c)=>cells[(firstRow+r)*template.cols+firstColumn+c] ?? ""));
    return { marker, text:rows.map(r=>r.join("\t")).join("\n"), html:`<table data-anthinh-clipboard="${marker}">${rows.map(row=>`<tr>${row.map(cell=>`<td>${escapeHtml(cell).replace(/\n/g,"<br>")}</td>`).join("")}</tr>`).join("")}</table>` };
  }
  function handleCopy(event: ClipboardEvent<HTMLDivElement>, cut = false) {
    if (editingIndex === selectedIndex) return;
    if (!selectionIndices.length) return;
    event.preventDefault();
    const data=makeClipboard(selectionIndices,cut);
    event.clipboardData.setData("text/plain",data.text);
    event.clipboardData.setData("text/html",data.html);
    try { event.clipboardData.setData("application/x-anthinh-cell",data.marker); } catch { /* HTML marker is the fallback */ }
    setClipboardHint(cut ? "Đã cắt; ô nguồn chỉ bị xóa khi dán thành công." : "Đã sao chép tem và định dạng.");
  }
  function markerFromHtml(html: string) {
    return new DOMParser().parseFromString(html,"text/html").querySelector("table[data-anthinh-clipboard]")?.getAttribute("data-anthinh-clipboard") ?? undefined;
  }
  async function menuCopy(indices: number[], cut: boolean) {
    const data=makeClipboard(indices,cut);
    setMenu(undefined);
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("clipboard unavailable");
      await navigator.clipboard.write([new ClipboardItem({"text/plain":new Blob([data.text],{type:"text/plain"}),"text/html":new Blob([data.html],{type:"text/html"})})]);
      setClipboardHint(cut ? "Đã cắt tem. Dán để di chuyển." : "Đã sao chép tem và định dạng.");
    } catch { setClipboardHint("Đã sao chép nội bộ. Dùng menu ‘Dán tem đã sao chép’ để dán đầy đủ định dạng."); }
  }
  function pasteExternal(start: number, text:string, html:string, editing=false) {
    if (isGridClipboard(text,html)) {
      const table=html ? new DOMParser().parseFromString(html,"text/html").querySelector("table") : null;
      const rows=table ? Array.from(table.rows).map(row=>Array.from(row.cells).map(cell=>{cell.querySelectorAll("br").forEach(br=>br.replaceWith(document.createTextNode("\n")));return cell.textContent??"";})) : text.replace(/\r\n?/g,"\n").replace(/\n$/,"").split("\n").map(r=>r.split("\t"));
      latestPaste.current.onPasteGrid(start,rows);
    } else if (editing) insertText(start,text);
    else latestPaste.current.onPasteGrid(start,[[text]]);
  }
  async function menuPaste(start: number, contentOnly: boolean) {
    setMenu(undefined);
    try {
      if (!navigator.clipboard?.read) throw new Error("clipboard unavailable");
      const items=await navigator.clipboard.read();
      const item=items[0]; if(!item) return;
      const html=item.types.includes("text/html") ? await (await item.getType("text/html")).text() : "";
      const text=item.types.includes("text/plain") ? await (await item.getType("text/plain")).text() : "";
      if (!mounted.current) return;
      const marker=markerFromHtml(html);
      if (!marker || !latestPaste.current.onPasteRich(marker,start,contentOnly)) pasteExternal(start,text,html);
    } catch { setClipboardHint("Không đọc được clipboard. Dùng Ctrl+V hoặc ‘Dán tem đã sao chép’."); }
  }

  function reportTextSelection(
    index: number,
    editor: HTMLDivElement,
    clearPersistentHighlight = false
  ) {
    setSelectionCancelled(false);
    const dom = window.getSelection();
    if (!dom?.anchorNode || !dom.focusNode || !editor.contains(dom.anchorNode) || !editor.contains(dom.focusNode)) return;
    const selection = readEditorSelection(editor);
    onTextSelection(index, selection.start, selection.end);
    if (clearPersistentHighlight && showTextSelection) {
      pendingSelection.current = { index, start: selection.start, end: selection.end };
      setShowTextSelection(false);
    }
  }

  // The sheet is normally scrolled by the document, but can also live inside
  // a height-constrained scroll area. Work in viewport coordinates in both cases.
  function fillScrollBounds() {
    const stage = stageRef.current;
    const grid = stage?.querySelector<HTMLElement>(".label-grid");
    if (!stage || !grid) return;
    const area = stage.closest<HTMLElement>(".sheet-scroll-area");
    const areaRect = area?.getBoundingClientRect();
    const topbar = stage.closest(".app-shell")?.querySelector<HTMLElement>(".topbar");
    const top = Math.max(0, areaRect?.top ?? 0, topbar?.getBoundingClientRect().bottom ?? 0);
    const bottom = Math.min(window.innerHeight, areaRect?.bottom ?? window.innerHeight);
    const rect = grid.getBoundingClientRect();
    if (bottom <= top || rect.width <= 0 || rect.height <= 0) return;
    return { grid, rect, area, top, bottom };
  }

  function fillEdgeSpeed(x: number, y: number, bounds: NonNullable<ReturnType<typeof fillScrollBounds>>) {
    const { rect, top, bottom } = bounds;
    // Ignore the sidebar and dragging far outside the sheet. Keep a small margin
    // for the handle on the edge of the last column.
    if (x < rect.left - 12 || x > rect.right + 12 || y < top - 32 || y > bottom + 32) return 0;
    const edge = Math.min(72, (bottom - top) / 3);
    const direction = y < top + edge ? -1 : y > bottom - edge ? 1 : 0;
    if (!direction) return 0;
    const depth = direction < 0 ? top + edge - y : y - (bottom - edge);
    // CSS pixels per second; quadratic acceleration near the edge.
    return direction * (100 + 1100 * Math.min(1, depth / edge) ** 2);
  }

  function fillDestination(x: number, y: number) {
    const bounds = fillScrollBounds();
    if (!bounds) return null;
    const { grid, rect, top, bottom } = bounds;
    if (x < rect.left - 12 || x > rect.right + 12) return null;
    const edge = fillEdgeSpeed(x, y, bounds);
    const visibleTop = Math.max(rect.top, top);
    const visibleBottom = Math.min(rect.bottom, bottom);
    if (visibleBottom <= visibleTop) return null;
    if (!edge && (y < visibleTop || y >= visibleBottom || x < rect.left || x >= rect.right)) return null;
    // At the edge (including over the sticky toolbar), use the visible grid
    // boundary rather than the captured pointer's event target. In paper gaps,
    // use the nearest row/column so the preview does not flicker or disappear.
    const hitX = Math.max(rect.left + 0.5, Math.min(rect.right - 0.5, x));
    const hitY = Math.max(visibleTop + 0.5, Math.min(visibleBottom - 0.5, y));
    const hit = document.elementFromPoint(hitX, hitY)?.closest<HTMLElement>("[data-cell-index]");
    if (hit && grid.contains(hit)) {
      const index = Number(hit.dataset.cellIndex);
      if (Number.isInteger(index) && index >= 0 && index < cells.length) return index;
    }
    const first = grid.firstElementChild?.getBoundingClientRect();
    if (!first) return null;
    const colStep = template.cols > 1 ? (rect.width - first.width) / (template.cols - 1) : first.width;
    const rowStep = template.rows > 1 ? (rect.height - first.height) / (template.rows - 1) : first.height;
    const col = Math.max(0, Math.min(template.cols - 1, Math.round((hitX - first.left - first.width / 2) / colStep)));
    const row = Math.max(0, Math.min(template.rows - 1, Math.round((hitY - first.top - first.height / 2) / rowStep)));
    const index = row * template.cols + col;
    return Number.isInteger(index) && index >= 0 && index < cells.length ? index : null;
  }

  function refreshFillPreview() {
    const drag = fillDrag.current;
    if (!drag?.started) return;
    const destinationIndex = fillDestination(drag.x, drag.y);
    if (previewDestination.current === destinationIndex) return;
    previewDestination.current = destinationIndex;
    if (destinationIndex === null) {
      setFillPreview(undefined);
      return;
    }
    const plan = createFillHandlePlan(drag.sourceIndices, destinationIndex, template);
    setFillPreview(plan.updates.length ? {
      sourceIndices: drag.sourceIndices,
      targetIndices: plan.updates.map(({ index }) => index)
    } : undefined);
  }

  function stopFillScroll() {
    if (fillScrollFrame.current !== null) cancelAnimationFrame(fillScrollFrame.current);
    fillScrollFrame.current = null;
    fillScrollTime.current = null;
  }

  function cancelFillDrag() {
    const drag = fillDrag.current;
    fillDrag.current = undefined;
    stopFillScroll();
    previewDestination.current = null;
    setFillPreview(undefined);
    if (drag?.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
  }

  function runFillScroll(now: number) {
    fillScrollFrame.current = null;
    const drag = fillDrag.current;
    if (!drag?.started) return;
    const bounds = fillScrollBounds();
    const elapsed = Math.min(40, Math.max(0, now - (fillScrollTime.current ?? now - 16)));
    fillScrollTime.current = now;
    if (bounds) {
      const speed = fillEdgeSpeed(drag.x, drag.y, bounds);
      if (speed) {
        const delta = Math.sign(speed) * Math.max(1, Math.round(Math.abs(speed) * elapsed / 1000));
        const area = bounds.area;
        // Prefer an actual inner vertical scroller; fall back to page scrolling
        // when it has no scroll range or has reached its boundary.
        let consumed = 0;
        if (area && area.scrollHeight > area.clientHeight + 1) {
          const before = area.scrollTop;
          area.scrollTop += delta;
          consumed = area.scrollTop - before;
        }
        const remaining = delta - consumed;
        if (remaining && document.scrollingElement) document.scrollingElement.scrollTop += remaining;
      }
    }
    // Re-hit-test after scrolling, even if the pointer has not moved at all.
    refreshFillPreview();
    fillScrollFrame.current = requestAnimationFrame(runFillScroll);
  }

  function updateFillPreview(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = fillDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.started) {
      const deltaX = drag.x - drag.startX;
      const deltaY = drag.y - drag.startY;
      if (deltaX * deltaX + deltaY * deltaY < 36) return;
      drag.started = true;
    }
    refreshFillPreview();
    if (fillScrollFrame.current === null) fillScrollFrame.current = requestAnimationFrame(runFillScroll);
  }

  function finishFillDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = fillDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    updateFillPreview(event);
    const destinationIndex = previewDestination.current;
    cancelFillDrag();
    if (!drag.started || destinationIndex === null) return;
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

  useLayoutEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && fillDrag.current) {
        event.preventDefault();
        cancelFillDrag();
      }
    };
    const blur = () => { if (fillDrag.current) cancelFillDrag(); };
    const visibility = () => { if (document.hidden) blur(); };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      const drag = fillDrag.current;
      fillDrag.current = undefined;
      stopFillScroll();
      previewDestination.current = null;
      if (drag?.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [projectIdentity, template.id, template.cols, template.rows, calibrationMode]);

  useEffect(() => { setFillPreview(undefined); }, [projectIdentity, template.id, template.cols, template.rows, calibrationMode]);

  function handlePaste(event: ClipboardEvent<HTMLDivElement>, startIndex: number) {
    const pasted=event.clipboardData.getData("text/plain"), html=event.clipboardData.getData("text/html");
    event.preventDefault();
    if (editingIndex !== startIndex) {
      const marker=event.clipboardData.getData("application/x-anthinh-cell") || markerFromHtml(html);
      if (marker && onPasteRich(marker,startIndex,false)) return;
    }
    pasteExternal(startIndex,pasted,html,editingIndex === startIndex);
  }

  useEffect(()=> {
    if (!menu) return;
    const close=(e:PointerEvent)=> { if (!(e.target instanceof Element) || !e.target.closest(".label-context-menu")) setMenu(undefined); };
    const escape=(e:globalThis.KeyboardEvent)=>{if(e.key==="Escape") setMenu(undefined);};
    document.addEventListener("pointerdown",close); document.addEventListener("keydown",escape);
    return ()=>{document.removeEventListener("pointerdown",close);document.removeEventListener("keydown",escape);};
  },[menu]);
  useEffect(()=>{if(!clipboardHint)return;const id=window.setTimeout(()=>setClipboardHint(""),4500);return()=>window.clearTimeout(id);},[clipboardHint]);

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
    <div ref={stageRef} className="sheet-stage" style={stageStyle}>
      {menu && createPortal(<div className="label-context-menu no-print" role="menu" style={{left:Math.max(4,Math.min(menu.x,window.innerWidth-238)),top:Math.max(4,Math.min(menu.y,window.innerHeight-260))}}>
        <button role="menuitem" onClick={()=>void menuCopy(menu.indices,true)}>Cắt <small>Ctrl+X</small></button>
        <button role="menuitem" onClick={()=>void menuCopy(menu.indices,false)}>Sao chép <small>Ctrl+C</small></button>
        <button role="menuitem" onClick={()=>void menuPaste(menu.index,false)}>Dán <small>Ctrl+V</small></button>
        <button role="menuitem" onClick={()=>void menuPaste(menu.index,true)}>Dán chỉ nội dung</button>
        <button role="menuitem" onClick={()=>{if(!onPasteRich(undefined,menu.index,false))setClipboardHint("Chưa sao chép tem.");setMenu(undefined);}}>Dán tem đã sao chép</button>
        <hr/><button role="menuitem" onClick={()=>{onClearCells(menu.indices,false);setMenu(undefined);}}>Xóa nội dung <small>Delete</small></button>
        <button role="menuitem" onClick={()=>{onClearCells(menu.indices,true);setMenu(undefined);}}>Xóa nội dung và định dạng</button>
      </div>,document.body)}
      {clipboardHint && createPortal(<div className="label-clipboard-hint no-print" role="status">{clipboardHint}</div>,document.body)}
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
        {!calibrationMode && template.id === "tem-thung" && (
          <CartonCutGuides template={template} offsetX={offsetX} offsetY={offsetY} />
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
                  if (event.button !== 0) return;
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
                onMouseUp={(event) => { if(event.button===0) handleCellMouseUp(index, event); }}
                onContextMenu={event=>{
                  if(editingIndex===index) return;
                  event.preventDefault(); event.stopPropagation();
                  const indices=selectionSet.has(index)?selectionIndices:[index];
                  if(!selectionSet.has(index)) selectCell(index);
                  setEditingIndex(undefined);setShowTextSelection(false);onTextSelection(index,0,0);
                  setMenu({x:event.clientX,y:event.clientY,index,indices});
                }}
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
                  onCompositionStart={()=>{composing.current=true;}}
                  onCompositionEnd={event=>{composing.current=false;const editor=event.currentTarget;const value=readEditorText(editor);const sel=readEditorSelection(editor);const caret=Math.min(sel.start,sel.end);pendingSelection.current={index,start:caret,end:caret};onChange(index,value,caret);onTextSelection(index,caret,caret);}}
                  onInput={(event) => {
                    if(composing.current) return;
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
                  onKeyUp={(event) => { if(editingIndex===index && !composing.current) reportTextSelection(index, event.currentTarget, true); }}
                  onDoubleClick={(event) => reportTextSelection(index, event.currentTarget, true)}
                  onContextMenu={(event) => { if(editingIndex===index) reportTextSelection(index, event.currentTarget, true); }}
                  onCopy={event=>handleCopy(event)}
                  onCut={event=>handleCopy(event,true)}
                  onPaste={(event) => handlePaste(event, index)}
                  onDrop={(event) => {
                    event.preventDefault();
                    const text = event.dataTransfer.getData("text/plain");
                    insertText(index, text);
                  }}
                  spellCheck={false}
                  dangerouslySetInnerHTML={{
                    __html:
                      (cellLineAlignments[index] || cellFormat.lineScales || (cellFormat.verticalScale ?? 100) !== 100)
                        ? renderAlignedTextRunsHtml(
                          textRuns,
                          cellFormat,
                          cellLineAlignments[index] ?? {},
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
                      if (event.button !== 0 || !event.isPrimary || fillDrag.current) return;
                      event.preventDefault();
                      event.stopPropagation();
                      fillDrag.current = {
                        pointerId: event.pointerId,
                        sourceIndices: [...selectionIndices],
                        startX: event.clientX,
                        startY: event.clientY,
                        x: event.clientX,
                        y: event.clientY,
                        handle: event.currentTarget,
                        started: false
                      };
                      previewDestination.current = null;
                      setFillPreview(undefined);
                      event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                    onPointerMove={updateFillPreview}
                    onPointerUp={finishFillDrag}
                    onPointerCancel={(event) => {
                      if (fillDrag.current?.pointerId === event.pointerId) cancelFillDrag();
                    }}
                    onLostPointerCapture={(event) => {
                      if (fillDrag.current?.pointerId === event.pointerId) cancelFillDrag();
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
