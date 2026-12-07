import { findUniqueDriveChild, loadDriveProject } from "./drive";
import { createEmptyCells } from "./templates";
import { DEFAULT_FORMAT, type LabelProject, type LabelTemplate } from "./types";

export const LABEL_SAMPLE_FOLDER = "Mẫu tem";
const SAMPLE_NAMES: Readonly<Record<string, string>> = {
  "132": "Mẫu tem 132.json",
  "135": "Mẫu tem 135.json",
  "140": "Mẫu tem 140.json",
  "141": "Mẫu tem 141.json",
  "145": "Mẫu tem 145.json",
  "146": "Mẫu tem 146.json",
  "tem-thung": "Mẫu tem thùng.json"
};

export function sampleFileName(template: LabelTemplate): string | undefined {
  return template.custom || !Object.prototype.hasOwnProperty.call(SAMPLE_NAMES, template.id)
    ? undefined : SAMPLE_NAMES[template.id];
}

/** Read-only source. Never upload to the sample ID. */
export async function loadLabelSample(token: string, rootId: string, template: LabelTemplate): Promise<LabelProject> {
  const name = sampleFileName(template);
  if (!name) throw new Error("Khổ giấy này chưa có tem mẫu. Hãy chọn tạo tem trắng.");
  const folder = await findUniqueDriveChild(token, rootId, LABEL_SAMPLE_FOLDER, true);
  if (!folder) throw new Error(`Chưa có thư mục "${LABEL_SAMPLE_FOLDER}" trong thư mục gốc Tem các khổ. Hãy liên hệ người quản trị hoặc chọn tạo tem trắng.`);
  const source = await findUniqueDriveChild(token, folder.id, name, false);
  if (!source) throw new Error(`Chưa tìm thấy "${name}". Hãy liên hệ người quản trị hoặc chọn tạo tem trắng.`);
  const sample = await loadDriveProject(token, source.id);
  // A sample must match the actual paper geometry, not only the code.
  const keys = ["id", "rows", "cols", "labelWidth", "labelHeight", "marginLeft", "marginTop", "gapX", "gapY"] as const;
  if (sample.template.custom || keys.some(key => sample.template[key] !== template[key])) {
    throw new Error(`File "${name}" không khớp thông số khổ giấy đã chọn. Hãy liên hệ người quản trị.`);
  }
  return sample;
}

export function createLabelFromSample(name: string, template: LabelTemplate, sample?: LabelProject, updatedAt = new Date().toISOString()): LabelProject {
  if (sample) return { ...structuredClone(sample), name, updatedAt };
  return {
    schemaVersion: 1, name, template: { ...template }, offsetX: 0, offsetY: 0,
    cells: createEmptyCells(template), cellLineAlignments: {}, format: { ...DEFAULT_FORMAT },
    cellFormats: {}, cellTextRuns: {}, updatedAt
  };
}
