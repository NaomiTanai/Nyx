import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { isAllowedExternalHref } from "../components/ui/ExternalLink";
import {
  explorerAccountUrl,
  explorerTxUrl,
  friendbotAccountUrl,
  stellarConfig,
} from "../lib/stellar/config";

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx|js|jsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("ExternalLink allowlist", () => {
  it("allows configured explorer and Friendbot origins", () => {
    expect(isAllowedExternalHref(explorerTxUrl("abc123"))).toBe(true);
    expect(isAllowedExternalHref(explorerAccountUrl("GABC"))).toBe(true);
    const friendbot = friendbotAccountUrl("GABC");
    if (friendbot) expect(isAllowedExternalHref(friendbot)).toBe(true);
  });

  it("rejects non-allowlisted, insecure, malformed, and credential-bearing URLs", () => {
    expect(isAllowedExternalHref("https://evil.example.com/phish")).toBe(false);
    expect(isAllowedExternalHref("http://stellar.expert/explorer/testnet")).toBe(false);
    expect(isAllowedExternalHref("javascript:alert(1)")).toBe(false);
    expect(isAllowedExternalHref("not a url")).toBe(false);
    expect(isAllowedExternalHref("")).toBe(false);
    const origin = new URL(stellarConfig.explorerBaseUrl).origin;
    expect(isAllowedExternalHref(origin.replace("https://", "https://user@") + "/path")).toBe(false);
    expect(isAllowedExternalHref(origin.replace("https://", "https://user:pass@") + "/path")).toBe(false);
  });

  it("builds Friendbot URLs with a safely encoded addr query parameter", () => {
    const href = friendbotAccountUrl("GABC+123");
    if (stellarConfig.friendbotUrl) {
      expect(href).not.toBeNull();
      expect(new URL(href!).searchParams.get("addr")).toBe("GABC+123");
    } else {
      expect(href).toBeNull();
    }
  });

  it("audits every source file in app/ and components/ for raw external anchors", () => {
    const files = [...sourceFiles(resolve(process.cwd(), "app")), ...sourceFiles(resolve(process.cwd(), "components"))];
    const violations: string[] = [];
    const externalAnchor = /<a\b[^>]*\bhref\s*=\s*(?:"https?:[^"]*"|'https?:[^']*'|\{[^}]*\b(?:explorer|friendbot|external)[^}]*\})/gis;

    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (file.endsWith("components/ui/ExternalLink.tsx")) continue;
      if (externalAnchor.test(source)) violations.push(file);
      externalAnchor.lastIndex = 0;
    }

    expect(violations, `Raw external anchors found in: ${violations.join(", ")}`).toEqual([]);
  });
});
