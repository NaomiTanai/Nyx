import { describe, expect, it } from "vitest";
import { buildPaymentReceiptText } from "../lib/payment-receipt";

describe("buildPaymentReceiptText", () => {
  it("maps native to XLM and omits an absent memo", () => {
    const text = buildPaymentReceiptText(
      { network: "testnet", assetCode: "native", amount: "2", feeXlm: "0.00001 XLM" },
      "abc123",
      "https://explorer.test/tx/abc123",
      "testnet"
    );
    expect(text).toContain("Asset: XLM");
    expect(text).not.toContain("Memo:");
    expect(text).toContain("Amount: 2");
  });

  it("includes the memo and custom issuer shown on the receipt", () => {
    const text = buildPaymentReceiptText(
      { assetCode: "USD", assetIssuer: "GISSUER", memo: "invoice 42" },
      "hash",
      "https://explorer.test/tx/hash",
      "testnet"
    );
    expect(text).toContain("Asset: USD (GISSUER)");
    expect(text).toContain("Memo: invoice 42");
  });
});
