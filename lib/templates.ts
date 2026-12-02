import type { LabelTemplate } from "./types";

export const TOMY_TEMPLATES: LabelTemplate[] = [
  {
    id: "132",
    name: "Tomy 132",
    cols: 4,
    rows: 12,
    labelWidth: 45.7,
    labelHeight: 21.2,
    marginTop: 21.3,
    marginLeft: 9.1,
    gapX: 3,
    gapY: 0
  },
  {
    id: "135",
    name: "Tomy 135",
    cols: 3,
    rows: 7,
    labelWidth: 66,
    labelHeight: 40,
    marginTop: 8.5,
    marginLeft: 4,
    gapX: 2,
    gapY: 0
  },
  {
    id: "140",
    name: "Tomy 140",
    cols: 5,
    rows: 16,
    labelWidth: 38,
    labelHeight: 17,
    marginTop: 12.5,
    marginLeft: 10,
    gapX: 0,
    gapY: 0
  },
  {
    id: "141",
    name: "Tomy 141",
    cols: 4,
    rows: 16,
    labelWidth: 45.7,
    labelHeight: 16.9,
    marginTop: 13.3,
    marginLeft: 9.1,
    gapX: 3,
    gapY: 0
  },
  {
    id: "145",
    name: "Tomy 145",
    cols: 5,
    rows: 13,
    labelWidth: 38,
    labelHeight: 21,
    marginTop: 12,
    marginLeft: 10,
    gapX: 0,
    gapY: 0
  },
  {
    id: "146",
    name: "Tomy 146",
    cols: 10,
    rows: 18,
    labelWidth: 20,
    labelHeight: 15,
    marginTop: 13.5,
    marginLeft: 5,
    gapX: 0,
    gapY: 0
  },
  {
    id: "tem-thung",
    name: "Tem thùng",
    cols: 2,
    rows: 5,
    labelWidth: 95,
    labelHeight: 55.4,
    marginTop: 10,
    marginLeft: 10,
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
