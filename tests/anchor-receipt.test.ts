import { describe, expect, it } from "vitest";

import { anchorReceiptText, buildAnchorReceipt } from "../lib/anchors/receipt";

const ISSUER = `G${"A".repeat(55)}`;
const SECRET = `S${"A".repeat(55)}`;
const JWT = "eyJabcdefgh.abcdefgh.abcdefgh";
const HASH = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

const base = {
  anchorDomain: "anchor.example",
  transactionId: "local-123",
  direction: "deposit",
  assetCode: "USD",
  issuer: ISSUER,
  amount: "12.50",
  status: "completed",
  network: "testnet",
  memo: "PRIVATE MEMO",
};

describe("anchor receipt redaction", () => {
  it("omits memo contents and truncates the issuer", () => {
    const receipt = buildAnchorReceipt(base);
    const out = anchorReceiptText(receipt) + JSON.stringify(receipt);
    expect(out).not.toContain("PRIVATE MEMO");
    expect(out).not.toContain(ISSUER);
    expect(receipt.issuer).toBe("GAAAA…AAAA");
    expect(receipt.memoPresent).toBe(true);
    expect(receipt.isTestnet).toBe(true);
    expect(anchorReceiptText(receipt)).toContain("no monetary value");
  });

  it("rejects secret-key and JWT-shaped values in any field", () => {
    expect(() => buildAnchorReceipt({ ...base, transactionId: SECRET })).toThrow(
      /secret-shaped/
    );
    expect(() => buildAnchorReceipt({ ...base, amount: JWT })).toThrow(/secret-shaped/);
    expect(() => buildAnchorReceipt({ ...base, memo: SECRET })).toThrow(/secret-shaped/);
    expect(() =>
      buildAnchorReceipt({
        ...base,
        statusHistory: [{ status: JWT, at: "2026-12-20T00:00:00Z" }],
      })
    ).toThrow(/secret-shaped/);
  });

  it("still detects a secret after a previous rejection", () => {
    // Regression: a shared global regex kept lastIndex after throwing,
    // so the next receipt could start scanning mid-string and miss it.
    expect(() => buildAnchorReceipt({ ...base, transactionId: SECRET })).toThrow(
      /secret-shaped/
    );
    expect(() => buildAnchorReceipt({ ...base, transactionId: SECRET })).toThrow(
      /secret-shaped/
    );
    expect(buildAnchorReceipt(base).transactionId).toBe("local-123");
    expect(() => buildAnchorReceipt({ ...base, amount: JWT })).toThrow(/secret-shaped/);
  });

  it("derives the explorer link from the hash, never a supplied URL", () => {
    const receipt = buildAnchorReceipt({
      ...base,
      transactionHash: HASH,
      // A supplied URL must be ignored even when it looks plausible.
      explorerUrl: "https://evil.example/tx/steal",
    } as typeof base & { transactionHash: string; explorerUrl: string });
    expect(receipt.transactionHash).toBe(HASH);
    expect(receipt.explorerUrl).toBe(
      `https://stellar.expert/explorer/testnet/tx/${HASH}`
    );
    expect(anchorReceiptText(receipt)).not.toContain("evil.example");
  });

  it("uses the public explorer for mainnet records", () => {
    const receipt = buildAnchorReceipt({
      ...base,
      network: "mainnet",
      transactionHash: HASH.toUpperCase(),
    });
    expect(receipt.isTestnet).toBe(false);
    expect(receipt.explorerUrl).toBe(`https://stellar.expert/explorer/public/tx/${HASH}`);
  });

  it("does not invent an explorer link without a valid hash", () => {
    const missing = buildAnchorReceipt(base);
    expect(missing.transactionHash).toBeNull();
    expect(missing.explorerUrl).toBeNull();
    expect(anchorReceiptText(missing)).toContain("Explorer: not available");

    const malformed = buildAnchorReceipt({ ...base, transactionHash: "not-a-hash" });
    expect(malformed.transactionHash).toBeNull();
    expect(malformed.explorerUrl).toBeNull();
  });

  it("retains the full transaction id in the receipt data", () => {
    const id = "x".repeat(100);
    const receipt = buildAnchorReceipt({ ...base, transactionId: id });
    expect(receipt.transactionId).toBe(id);
    expect(JSON.stringify(receipt)).toContain(id);
  });

  it("truncates account addresses embedded in other fields", () => {
    const receipt = buildAnchorReceipt({ ...base, status: `paid to ${ISSUER}` });
    expect(receipt.status).not.toContain(ISSUER);
    expect(receipt.status).toContain("GAAAA…AAAA");
  });
});
