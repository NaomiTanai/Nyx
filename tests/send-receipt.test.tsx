// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SendForm } from "../components/SendForm";
import {
  click,
  createHarness,
  flush,
  typeInto,
  type Harness,
} from "./components/helpers";

/**
 * Done-state payment receipt (issue #112). The receipt is rendered by
 * driving SendForm through review and confirm with the wallet and
 * Horizon mocked at the component boundary; no real seeds, no network.
 */

const VALID_DESTINATION = "GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B";
const ISSUER = "GISSUERISSUERISSUERISSUERISSUERISSUERISSUERISSUERISSUERIS";

const signAndSubmit = vi.fn(async () => "abc123hash");
const refresh = vi.fn(async () => {});
const fetchBaseFee = vi.fn(async () => 100n);
let wallet: Record<string, unknown>;

vi.mock("../components/WalletProvider", () => ({
  useWallet: () => wallet,
}));

vi.mock("../lib/stellar/payments", () => ({
  buildSendTransaction: vi.fn(() => ({ toXdr: () => "unsigned-xdr" })),
  estimateFeeXlm: vi.fn(() => "0.00001"),
  fetchBaseFee: () => fetchBaseFee(),
  SequenceConflictError: class SequenceConflictError extends Error {},
}));

function baseWallet() {
  return {
    publicKey: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    walletStatus: "unlocked",
    account: { sequence: "1" },
    balances: [
      {
        assetCode: "native",
        total: "100",
        available: "98.5",
        sellingLiabilities: "0",
        buyingLiabilities: "0",
      },
      {
        assetCode: "USD",
        assetIssuer: ISSUER,
        total: "50",
        available: "50",
        sellingLiabilities: "0",
        buyingLiabilities: "0",
      },
    ],
    reserve: {
      baseReserveXlm: "1",
      perEntryReserveXlm: "0.5",
      subentryCount: 1,
      totalReserved: "1.5",
      estimated: false,
    },
    notFunded: false,
    status: "ready",
    error: null,
    refresh,
    signAndSubmit,
    friendlyError: (e: unknown) => (e instanceof Error ? e.message : "error"),
  };
}

let h: Harness;

beforeEach(() => {
  signAndSubmit.mockClear();
  refresh.mockClear();
  fetchBaseFee.mockReset();
  fetchBaseFee.mockResolvedValue(100n);
  wallet = baseWallet();
  h = createHarness();
});

afterEach(async () => {
  await h.unmount();
  vi.restoreAllMocks();
});

async function selectAsset(key: string) {
  const select = h.byLabel("Asset") as unknown as HTMLSelectElement;
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLSelectElement.prototype,
    "value"
  )?.set;
  await act(async () => {
    setter?.call(select, key);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function sendPayment({
  assetKey,
  amount,
  memo,
}: {
  assetKey?: string;
  amount: string;
  memo?: string;
}) {
  await h.render(<SendForm />);
  await typeInto(h.byLabel("Destination address"), VALID_DESTINATION);
  if (assetKey) await selectAsset(assetKey);
  await typeInto(h.byLabel("Amount"), amount);
  if (memo) await typeInto(h.byLabel("Memo"), memo);
  await click(h.button("Review payment"));
  await flush();
  await click(h.button("Confirm and send on testnet"));
  await flush();
  expect(h.text()).toContain("Payment sent");
}

function receiptRow(label: string): string | null {
  const dt = Array.from(h.container.querySelectorAll("dt")).find(
    (el) => el.textContent?.trim() === label
  );
  return dt?.parentElement?.querySelector("dd")?.textContent?.trim() ?? null;
}

describe("SendForm done-state receipt", () => {
  it("renders a custom asset with issuer and memo, and copies the same values", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    await sendPayment({ assetKey: `USD:${ISSUER}`, amount: "12.5", memo: "invoice 42" });

    expect(receiptRow("Asset")).toBe(`USD (${ISSUER})`);
    expect(receiptRow("Memo")).toBe("invoice 42");
    expect(receiptRow("Amount")).toBe("12.5");
    expect(receiptRow("To")).toBe(VALID_DESTINATION);
    expect(receiptRow("Fee quoted")).toBe("0.00001 XLM");
    expect(receiptRow("Hash")).toBe("abc123hash");

    // Long issuer strings must wrap instead of overflowing on mobile.
    const assetDd = Array.from(h.container.querySelectorAll("dt"))
      .find((el) => el.textContent?.trim() === "Asset")
      ?.parentElement?.querySelector("dd");
    expect(assetDd?.className).toContain("break-all");

    await click(h.button("Copy receipt"));
    await flush();
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0][0];
    expect(copied).toContain(`Asset: USD (${ISSUER})`);
    expect(copied).toContain("Memo: invoice 42");
    expect(copied).toContain("Amount: 12.5");
    expect(copied).toContain(`To: ${VALID_DESTINATION}`);
  });

  it("shows XLM and omits the memo row for a native payment without a memo", async () => {
    await sendPayment({ amount: "2.5" });

    expect(receiptRow("Asset")).toBe("XLM");
    expect(receiptRow("Memo")).toBeNull();
    expect(h.text()).not.toContain("native");
  });

  it("says the fee is unknown when it could not be estimated", async () => {
    fetchBaseFee.mockRejectedValue(new Error("horizon unavailable"));

    await sendPayment({ amount: "1" });

    expect(receiptRow("Fee quoted")).toBe("unknown");
  });

  it("clears the clipboard fallback text when Send another resets the form", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn(async () => {
          throw new Error("clipboard blocked");
        }),
      },
      configurable: true,
    });

    await sendPayment({ amount: "1", memo: "rent" });
    await click(h.button("Copy receipt"));
    await flush();
    expect(h.text()).toContain("Clipboard access failed");
    expect(h.container.querySelector("textarea")?.value).toContain("Memo: rent");

    await click(h.button("Send another"));
    await flush();
    expect(h.text()).not.toContain("Clipboard access failed");
    expect(h.container.querySelector("textarea")).toBeNull();
    expect(h.text()).not.toContain("Payment sent");
  });
});
