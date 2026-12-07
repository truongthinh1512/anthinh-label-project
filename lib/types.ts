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
  fontFamily: FontFamily;
  fontSize: number;
  bold: boolean;
  align: "left" | "center" | "right" | "justify";
  verticalAlign: "top" | "middle" | "bottom";
  lineSpacing: number;
  /** Percent of natural glyph height; absent means 100. */
  verticalScale?: number;
  /** Logical line overrides, stored with cell formatting. */
  lineScales?: Record<number, number>;
};

export type CellLineAlignments = Record<number, Record<number, TextFormat["align"]>>;

export const FONT_FAMILIES = {
  Arial: '"Arial", Helvetica, sans-serif',
  "Arial Narrow": '"Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif',
  Calibri: 'Calibri, Carlito, Arial, sans-serif',
  Aptos: 'Aptos, Calibri, Arial, sans-serif',
  Verdana: 'Verdana, Geneva, sans-serif',
  Tahoma: 'Tahoma, Geneva, sans-serif',
  Roboto: 'var(--font-roboto), Arial, sans-serif',
  "Times New Roman": '"Times New Roman", Times, serif',
  Georgia: 'Georgia, "Times New Roman", serif',
  "Courier New": '"Courier New", Courier, monospace'
} as const;

export type FontFamily = keyof typeof FONT_FAMILIES;

export type InlineTextFormat = Pick<TextFormat, "fontFamily" | "fontSize" | "bold">;

export type TextRun = {
  text: string;
  format?: Partial<InlineTextFormat>;
};

export type LabelProject = {
  schemaVersion: 1;
  name: string;
  template: LabelTemplate;
  offsetX: number;
  offsetY: number;
  cells: string[];
  cellLineAlignments?: CellLineAlignments;
  format: TextFormat;
  cellFormats: Record<number, TextFormat>;
  cellTextRuns?: Record<number, TextRun[]>;
  updatedAt: string;
};

export type DriveProjectFile = {
  id: string;
  name: string;
  modifiedTime?: string;
};

export type DriveEntry = DriveProjectFile & {
  mimeType: string;
  templateName?: string;
};

export const DEFAULT_FORMAT: TextFormat = {
  fontFamily: "Arial",
  fontSize: 10,
  bold: false,
  align: "left",
  verticalAlign: "middle",
  lineSpacing: 1.15
};
