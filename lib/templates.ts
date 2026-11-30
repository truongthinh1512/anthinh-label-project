import type { LabelTemplate } from "./types";

export const TOMY_TEMPLATES: LabelTemplate[] = [
  {
    id: "108",
    name: "Tomy 108",
    cols: 5,
    rows: 8,
    labelWidth: 38,
    labelHeight: 21,
    marginTop: 13,
    marginLeft: 10,
    gapX: 0,
    gapY: 0
  },
  {
    id: "145",
    name: "Tomy 145",
    cols: 5,
    rows: 13,
    labelWidth: 38,
    labelHeight: 21.2,
    marginTop: 10.7,
    marginLeft: 10,
    gapX: 0,
    gapY: 0
  },
  {
    id: "125",
    name: "Tomy 125",
    cols: 2,
    rows: 7,
    labelWidth: 99,
    labelHeight: 38,
    marginTop: 15.5,
    marginLeft: 6,
    gapX: 0,
    gapY: 0
  },
  {
    id: "103",
    name: "Tomy 103",
    cols: 3,
    rows: 4,
    labelWidth: 64,
    labelHeight: 46,
    marginTop: 8,
    marginLeft: 9,
    gapX: 0,
    gapY: 0
  },
  {
    id: "107",
    name: "Tomy 107",
    cols: 4,
    rows: 10,
    labelWidth: 48,
    labelHeight: 25,
    marginTop: 23.5,
    marginLeft: 9,
    gapX: 0,
    gapY: 0
  }
];

export const EMPTY_TEMPLATE: LabelTemplate = {
  id: "custom",
  name: "Tùy chỉnh",
  cols: 3,
  rows: 8,
  labelWidth: 60,
  labelHeight: 30,
  marginTop: 10,
  marginLeft: 10,
  gapX: 0,
  gapY: 0,
  custom: true
};

export function templateFitsA4(
  template: LabelTemplate,
  offsetX = 0,
  offsetY = 0
): boolean {
  if (
    !Number.isInteger(template.cols) ||
    !Number.isInteger(template.rows) ||
    template.cols < 1 ||
    template.rows < 1 ||
    template.cols > 20 ||
    template.rows > 40 ||
    template.cols * template.rows > 800 ||
    ![
      template.labelWidth,
      template.labelHeight,
      template.marginLeft,
      template.marginTop,
      template.gapX,
      template.gapY,
      offsetX,
      offsetY
    ].every(Number.isFinite) ||
    template.labelWidth <= 0 ||
    template.labelHeight <= 0
  ) {
    return false;
  }
  const left = template.marginLeft + offsetX;
  const top = template.marginTop + offsetY;
  const width =
    left +
    template.cols * template.labelWidth +
    Math.max(0, template.cols - 1) * template.gapX;
  const height =
    top +
    template.rows * template.labelHeight +
    Math.max(0, template.rows - 1) * template.gapY;
  return (
    width <= 210 &&
    height <= 297 &&
    left >= 0 &&
    top >= 0 &&
    template.gapX >= 0 &&
    template.gapY >= 0
  );
}

export function createEmptyCells(template: LabelTemplate): string[] {
  return Array.from({ length: template.cols * template.rows }, () => "");
}

export function normalizeTemplate(template: LabelTemplate): LabelTemplate {
  const cols = Math.max(1, Math.min(20, Math.round(template.cols)));
  const rows = Math.max(1, Math.min(40, Math.round(template.rows)));
  return { ...template, cols, rows, id: "custom", name: "Tùy chỉnh", custom: true };
}
