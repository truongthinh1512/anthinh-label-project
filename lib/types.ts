export type LabelTemplate = {
  id: string;
  name: string;
  cols: number;
  rows: number;
  labelWidth: number;
  labelHeight: number;
  marginTop: number;
  marginLeft: number;
  gapX: number;
  gapY: number;
  custom?: boolean;
};

export type TextFormat = {
  fontSize: number;
  bold: boolean;
  align: "left" | "center" | "right";
  lineSpacing: number;
};

export type LabelProject = {
  schemaVersion: 1;
  name: string;
  template: LabelTemplate;
  offsetX: number;
  offsetY: number;
  cells: string[];
  format: TextFormat;
  cellFormats: Record<number, TextFormat>;
  updatedAt: string;
};

export type DriveProjectFile = {
  id: string;
  name: string;
  modifiedTime?: string;
};

export const DEFAULT_FORMAT: TextFormat = {
  fontSize: 10,
  bold: false,
  align: "left",
  lineSpacing: 1.15
};
