import tailwindConfig from "../../tailwind.config";
import { BRAND_ROSE, SURFACE_WHITE } from "../theme";

type Palette = {
  ink: string;
  dim: string;
  success: string;
  danger: string;
  white: string;
  blush: Record<string, string>;
};

const colors = tailwindConfig.theme?.extend?.colors as unknown as Palette;

export const THEME_PALETTE: Palette = {
  ink: colors.ink,
  dim: colors.dim,
  success: colors.success,
  danger: colors.danger,
  white: colors.white,
  blush: colors.blush,
};

export function tokenSyncFindings(
  palette: Palette,
  brandRose: string,
  surfaceWhite: string
): string[] {
  const findings: string[] = [];
  if (brandRose.toUpperCase() !== palette.blush["500"].toUpperCase()) {
    findings.push(
      `BRAND_ROSE ${brandRose} does not match blush-500 ${palette.blush["500"]}`
    );
  }
  if (surfaceWhite.toUpperCase() !== palette.white.toUpperCase()) {
    findings.push(`SURFACE_WHITE ${surfaceWhite} does not match white ${palette.white}`);
  }
  return findings;
}

export type ContrastFinding = {
  foreground: string;
  background: string;
  foregroundColor: string;
  backgroundColor: string;
  ratio: number;
  threshold: number;
};

// Add token pairs here when a new text or surface combination is introduced.
const textForegrounds = [
  "ink",
  "dim",
  "success",
  "danger",
  "blush-500",
  "blush-600",
  "blush-700",
];
const textBackgrounds = ["blush-50", "blush-100", "white"];
// Non-text UI indicators use the lower 3:1 threshold.
const uiPairs = [
  { foreground: "blush-500", background: "white" },
  { foreground: "blush-500", background: "blush-100" },
];

function colorValue(palette: Palette, token: string): string {
  if (token.startsWith("blush-")) return palette.blush[token.slice(6)];
  return palette[token as keyof Omit<Palette, "blush">];
}

export function relativeLuminance(color: string): number {
  if (!/^#[\da-f]{6}$/i.test(color)) {
    throw new Error(`Unsupported color format: ${color}; expected #RRGGBB`);
  }

  const [red, green, blue] = color
    .slice(1)
    .match(/.{2}/g)!
    .map((channel) => {
      const value = parseInt(channel, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  return (
    (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
    (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
  );
}

export function findContrastFindings(palette: Palette): ContrastFinding[] {
  const findings: ContrastFinding[] = [];
  const pairs = [
    ...textForegrounds.flatMap((foreground) =>
      textBackgrounds.map((background) => ({ foreground, background, threshold: 4.5 }))
    ),
    { foreground: "white", background: "blush-500", threshold: 4.5 },
    { foreground: "white", background: "blush-600", threshold: 4.5 },
    ...uiPairs.map(({ foreground, background }) => ({
      foreground,
      background,
      threshold: 3,
    })),
  ];

  for (const { foreground, background, threshold } of pairs) {
    const foregroundColor = colorValue(palette, foreground);
    const backgroundColor = colorValue(palette, background);
    const ratio = contrastRatio(foregroundColor, backgroundColor);
    if (ratio < threshold) {
      findings.push({
        foreground,
        background,
        foregroundColor,
        backgroundColor,
        ratio,
        threshold,
      });
    }
  }
  return findings;
}

export function formatContrastFinding(finding: ContrastFinding): string {
  return `${finding.foreground} (${finding.foregroundColor}) on ${finding.background} (${finding.backgroundColor}): ${finding.ratio.toFixed(2)}:1; required ${finding.threshold}:1`;
}

export const THEME_TOKEN_SYNC_FINDINGS = tokenSyncFindings(
  THEME_PALETTE,
  BRAND_ROSE,
  SURFACE_WHITE
);
