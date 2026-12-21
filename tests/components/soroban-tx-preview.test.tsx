// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SorobanTxPreview } from "../../components/SorobanTxPreview";
import { stellarConfig } from "../../lib/stellar/config";
import { createHarness, flush, type Harness } from "./helpers";

/**
 * Live-ledger wiring for the auth-expiry warning (#69 review): the preview
 * must judge expiry against the current ledger fetched read-only via the
 * RPC health check (#230), without ever sending the pasted XDR, signing,
 * or submitting — and loading/unavailable must not block the review.
 * Fetch is mocked; no network.
 */

vi.mock("../../components/WalletProvider", () => ({
  useWallet: () => ({ publicKey: null, balances: [] }),
}));

// Fixture envelope: transfer invocation whose single authorisation entry
// expires at ledger 1050. Embedded as XDR because building it with the SDK
// inside jsdom trips cross-realm Uint8Array checks in the SDK; the same
// fixture is built programmatically in tests/soroban-inspect.test.ts.
const FIXTURE_XDR =
  "AAAAAgAAAACKiOPddAnxlf1S2y08ul1yymcJvx2UEhvzdIgBtA9vXAAD0PQAAAAAAAAABgAAAAEAAAAAAAAAAAAAAABrKQYGAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAABBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcAAAAIdHJhbnNmZXIAAAACAAAAEgAAAAAAAAAAgTl3Dqh9F19Wo1Rmw0x+zMuNipG07jeiXfYPW4/Js5QAAAAPAAAABWhlbGxvAAAAAAAAAQAAAAEAAAAAAAAAAIqI4910CfGV/VLbLTy6XXLKZwm/HZQSG/N0iAG0D29cAAAAAAAAACoAAAQaAAAAAQAAAAAAAAABBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcAAAAIdHJhbnNmZXIAAAABAAAADwAAAAZhbW91bnQAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD0JAAAAAA";

/** Mock the JSON-RPC endpoint pollSorobanHealth talks to. */
function mockRpc({
  ledger = 1000,
  passphrase = stellarConfig.networkPassphrase,
}: { ledger?: number; passphrase?: string } = {}) {
  const fetchMock = vi.fn(async (_url: unknown, init?: { body?: string }) => {
    const method = (JSON.parse(init?.body ?? "{}") as { method?: string }).method;
    const results: Record<string, unknown> = {
      getHealth: { status: "healthy" },
      getLatestLedger: { sequence: ledger, closeTime: new Date().toISOString() },
      getNetwork: { passphrase },
    };
    return {
      ok: true,
      json: async () => ({ jsonrpc: "2.0", id: 1, result: results[method ?? ""] }),
    };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

let h: Harness;
beforeEach(() => {
  h = createHarness();
});
afterEach(async () => {
  await h.unmount();
  vi.unstubAllGlobals();
});

describe("SorobanTxPreview live ledger", () => {
  it("flags near-expiry auth against the fetched current ledger, sending no XDR", async () => {
    const fetchMock = mockRpc({ ledger: 1000 });
    const xdrText = FIXTURE_XDR; // auth expires at ledger 1050
    await h.render(<SorobanTxPreview initialXdr={xdrText} />);
    await flush();

    expect(h.text()).toContain(
      "Authorisation expiry checked against current ledger 1000"
    );
    expect(h.text()).toContain("Authorisation expires soon");
    expect(h.text()).toContain("50 ledgers from now");

    // Read-only health/ledger/network checks only; the XDR never leaves.
    const methods = fetchMock.mock.calls.map(
      (call) =>
        (JSON.parse((call[1] as { body: string }).body) as { method: string }).method
    );
    expect(methods.sort()).toEqual(["getHealth", "getLatestLedger", "getNetwork"]);
    for (const call of fetchMock.mock.calls) {
      expect((call[1] as { body: string }).body).not.toContain(xdrText.slice(0, 40));
    }
    // No signing/submission affordance appears with the live wiring.
    const buttons = Array.from(h.container.querySelectorAll("button")).map((b) =>
      b.textContent?.trim()
    );
    expect(buttons).toEqual(["Copy raw XDR"]);
  });

  it("flags already-expired auth against the fetched current ledger", async () => {
    mockRpc({ ledger: 2000 });
    await h.render(<SorobanTxPreview initialXdr={FIXTURE_XDR} />);
    await flush();

    expect(h.text()).toContain("Authorisation already expired");
    expect(h.text()).toContain("current ledger 2000");
  });

  it("review renders while the ledger check is still loading", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {}))
    );
    await h.render(<SorobanTxPreview initialXdr={FIXTURE_XDR} />);
    await flush();

    expect(h.text()).toContain("Checking the current ledger");
    // The decoded call is already reviewable; expiry is not yet judged.
    expect(h.text()).toContain("transfer");
    expect(h.text()).not.toContain("Authorisation expires soon");
  });

  it("unavailable ledger does not block review and expiry reads as unknown", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connection refused");
      })
    );
    await h.render(<SorobanTxPreview initialXdr={FIXTURE_XDR} />);
    await flush();

    expect(h.text()).toContain("Current ledger unavailable");
    expect(h.text()).toContain("authorisation expiry could not be checked");
    expect(h.text()).toContain("transfer");
    expect(h.text()).not.toContain("Authorisation expires soon");
    expect(h.text()).not.toContain("ledgers from now");
  });

  it("never uses a wrong-network ledger for the expiry check", async () => {
    mockRpc({ ledger: 1000, passphrase: "some other network passphrase" });
    await h.render(<SorobanTxPreview initialXdr={FIXTURE_XDR} />);
    await flush();

    expect(h.text()).toContain("different Stellar network");
    expect(h.text()).toContain("authorisation expiry could not be checked");
    expect(h.text()).not.toContain("Authorisation expires soon");
  });

  it("explicit currentLedger prop wins and disables fetching", async () => {
    const fetchMock = mockRpc({ ledger: 1000 });
    await h.render(<SorobanTxPreview initialXdr={FIXTURE_XDR} currentLedger={2000} />);
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.text()).toContain("Authorisation already expired");
    expect(h.text()).toContain("current ledger 2000");
  });

  it("does not fetch until an XDR is present", async () => {
    const fetchMock = mockRpc();
    await h.render(<SorobanTxPreview />);
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.text()).not.toContain("Checking the current ledger");
  });
});
