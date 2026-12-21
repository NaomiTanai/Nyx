// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnchorReceiptCard } from "../components/AnchorReceipt";
import { buildAnchorReceipt } from "../lib/anchors/receipt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const receipt = buildAnchorReceipt({
  anchorDomain: "anchor.example",
  transactionId: "local-123",
  direction: "deposit",
  assetCode: "USD",
  issuer: `G${"A".repeat(55)}`,
  amount: "12.50",
  status: "completed",
  network: "testnet",
  memo: "PRIVATE MEMO",
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

describe("AnchorReceiptCard", () => {
  it("renders the redacted receipt without memo contents", async () => {
    await act(async () => {
      root.render(<AnchorReceiptCard receipt={receipt} />);
    });
    const text = container.textContent ?? "";
    expect(text).toContain("Anchor receipt");
    expect(text).toContain("anchor.example");
    expect(text).toContain("Present — contents withheld");
    expect(text).toContain("no monetary value");
    expect(text).not.toContain("PRIVATE MEMO");
    expect(text).not.toContain(`G${"A".repeat(55)}`);
  });

  it("shows selectable fallback text when the clipboard fails", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn(async () => {
          throw new Error("denied");
        }),
      },
      configurable: true,
    });
    await act(async () => {
      root.render(<AnchorReceiptCard receipt={receipt} />);
    });
    const button = Array.from(container.querySelectorAll("button")).find((el) =>
      el.textContent?.includes("Copy text")
    );
    if (!button) throw new Error("Copy text button not found");
    await act(async () => {
      button.click();
    });
    const fallback = container.querySelector("textarea");
    expect(fallback?.value).toContain("Nyx anchor receipt");
    expect(fallback?.value).not.toContain("PRIVATE MEMO");
  });
});
