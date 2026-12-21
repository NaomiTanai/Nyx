import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  findContrastFindings,
  formatContrastFinding,
  THEME_PALETTE,
  THEME_TOKEN_SYNC_FINDINGS,
  tokenSyncFindings,
} from "../lib/theme/contrast";
import { BRAND_ROSE, SURFACE_WHITE } from "../lib/theme";

describe("theme contrast", () => {
  it("calculates known WCAG contrast ratios", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBe(21);
    expect(contrastRatio("#D9606F", "#D9606F")).toBe(1);
  });

  it("keeps non-Tailwind brand colors in sync with Tailwind tokens", () => {
    expect(THEME_TOKEN_SYNC_FINDINGS).toEqual([]);
    expect(tokenSyncFindings(THEME_PALETTE, "#000000", "#000000")).toEqual([
      "BRAND_ROSE #000000 does not match blush-500 #D9606F",
      "SURFACE_WHITE #000000 does not match white #FFFFFF",
    ]);
    expect(BRAND_ROSE).toBe(THEME_PALETTE.blush["500"]);
    expect(SURFACE_WHITE).toBe(THEME_PALETTE.white);
  });

  it("reports current AA contrast findings and guards against regressions", () => {
    const findings = findContrastFindings(THEME_PALETTE);
    const report = findings.map(formatContrastFinding);
    process.stdout.write(`${report.join("\n")}\n`);
    const floors: Record<string, number> = {
      "blush-500 on blush-50": 3.49,
      "blush-500 on blush-100": 3.06,
      "blush-500 on white": 3.58,
      "blush-600 on blush-100": 4.03,
      "white on blush-500": 3.58,
    };
    const key = (foreground: string, background: string) =>
      `${foreground} on ${background}`;

    expect(
      findings.map(({ foreground, background }) => key(foreground, background)),
      report.join("\n")
    ).toEqual(Object.keys(floors));
    for (const finding of findings) {
      expect(finding.ratio, formatContrastFinding(finding)).toBeGreaterThanOrEqual(
        floors[key(finding.foreground, finding.background)]
      );
    }
  });

  it("detects a token mutation that introduces a contrast failure", () => {
    const mutatedPalette = { ...THEME_PALETTE, ink: THEME_PALETTE.blush["50"] };
    const findings = findContrastFindings(mutatedPalette);

    expect(findings).toContainEqual(
      expect.objectContaining({ foreground: "ink", background: "white", threshold: 4.5 })
    );
  });
});
