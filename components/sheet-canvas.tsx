"use client";

import { useRef } from "react";
import type { CSSProperties, ClipboardEvent, KeyboardEvent } from "react";
import type { LabelTemplate, TextFormat } from "@/lib/types";

type SheetCanvasProps = {
  template: LabelTemplate;
  cells: string[];
  format: TextFormat;
  cellFormats: Record<number, TextFormat>;
  selectedIndex: number;
  offsetX: number;
  offsetY: number;
  zoom: number;
  onSelect: (index: number) => void;
  onChange: (index: number, value: string) => void;
  onPasteGrid: (startIndex: number, rows: string[][]) => void;
};

export function SheetCanvas({
  template,
  cells,
  format,
  cellFormats,
  selectedIndex,
  offsetX,
  offsetY,
  zoom,
  onSelect,
  onChange,
  onPasteGrid
}: SheetCanvasProps) {
  const inputs = useRef<Array<HTMLTextAreaElement | null>>([]);

  function moveFocus(index: number) {
    if (index < 0 || index >= cells.length) return;
    onSelect(index);
    inputs.current[index]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>, index: number) {
    const row = Math.floor(index / template.cols);
    let destination: number | undefined;

    switch (event.key) {
      case "ArrowLeft":
        if (index > 0) destination = index - 1;
        break;
      case "ArrowRight":
        if (index < cells.length - 1) destination = index + 1;
        break;
      case "ArrowUp":
        if (row > 0) destination = index - template.cols;
        break;
      case "ArrowDown":
        if (row < template.rows - 1) destination = index + template.cols;
        break;
      case "Tab":
        destination = (index + (event.shiftKey ? cells.length - 1 : 1)) % cells.length;
        break;
      case "Enter":
        destination = index + template.cols;
        if (row === template.rows - 1) {
          destination = index + 1;
          if (destination >= cells.length) destination = 0;
        }
        break;
      default:
        break;
    }

    if (destination !== undefined) {
      event.preventDefault();
      moveFocus(destination);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>, startIndex: number) {
    const pasted = event.clipboardData.getData("text/plain");
    if (!pasted.includes("\t") && !pasted.includes("\n")) return;
    event.preventDefault();
    const rows = pasted
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\n$/, "")
      .split("\n")
      .map((row) => row.split("\t"));
    onPasteGrid(startIndex, rows);
  }

  const pageStyle = {
    transform: `scale(${zoom})`
  } satisfies CSSProperties;
  const gridStyle = {
    left: `calc(${template.marginLeft}mm + ${offsetX}mm)`,
    top: `calc(${template.marginTop}mm + ${offsetY}mm)`,
    gridTemplateColumns: `repeat(${template.cols}, ${template.labelWidth}mm)`,
    gridTemplateRows: `repeat(${template.rows}, ${template.labelHeight}mm)`,
    columnGap: `${template.gapX}mm`,
    rowGap: `${template.gapY}mm`
  } satisfies CSSProperties;
  const stageStyle = {
    width: `${210 * zoom}mm`,
    height: `${297 * zoom}mm`
  } satisfies CSSProperties;

  return (
    <div className="sheet-stage" style={stageStyle}>
      <div className="sheet-page" style={pageStyle}>
        <div className="label-grid" style={gridStyle}>
          {cells.map((value, index) => {
            const cellFormat = cellFormats[index] ?? format;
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
              lineHeight: cellFormat.lineSpacing
            } satisfies CSSProperties;

            return (
              <div
                className={`label-cell${selectedIndex === index ? " is-selected" : ""}`}
                style={labelStyle}
                key={index}
                onMouseDown={() => onSelect(index)}
              >
                <textarea
                  ref={(element) => {
                    inputs.current[index] = element;
                  }}
                  aria-label={`Tem hàng ${Math.floor(index / template.cols) + 1}, cột ${
                    (index % template.cols) + 1
                  }`}
                  className="label-input"
                  style={textStyle}
                  value={value}
                  onFocus={() => onSelect(index)}
                  onChange={(event) => onChange(index, event.target.value)}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                  onPaste={(event) => handlePaste(event, index)}
                  spellCheck={false}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
