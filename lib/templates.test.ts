import { describe, expect, it } from "vitest";
import { templateFitsA4, TOMY_TEMPLATES } from "./templates";

describe("built-in paper templates", () => {
  it("divides the A4 area inside 10 mm margins into ten equal carton labels", () => {
    const template = TOMY_TEMPLATES.find((item) => item.id === "tem-thung");
    expect(template).toBeDefined();
    if (!template) return;

    expect(template.name).toBe("Tem thùng");
    expect(template.cols).toBe(2);
    expect(template.rows).toBe(5);
    expect(template.gapX).toBe(0);
    expect(template.gapY).toBe(0);
    expect(template.marginLeft).toBe(10);
    expect(template.marginTop).toBe(10);
    expect(template.cols * template.labelWidth).toBeCloseTo(190);
    expect(template.rows * template.labelHeight).toBeCloseTo(277);
    expect(210 - template.marginLeft - template.cols * template.labelWidth).toBeCloseTo(10);
    expect(297 - template.marginTop - template.rows * template.labelHeight).toBeCloseTo(10);
    expect(templateFitsA4(template)).toBe(true);
  });
});
