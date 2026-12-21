// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PriceHistory } from "../../components/PriceHistory";
import type { AggregationBucket } from "../../lib/stellar/aggregations";
import { createHarness, type Harness } from "./helpers";

const state = vi.hoisted(() => ({
  network: "testnet" as "testnet" | "mainnet",
  fetchTradeAggregations: vi.fn(),
}));

vi.mock("../../lib/stellar/config", () => ({
  stellarConfig: {
    get name() {
      return state.network;
    },
    horizonUrl: "https://horizon-testnet.stellar.org",
  },
}));

vi.mock("../../lib/stellar/aggregations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/stellar/aggregations")>();
  return {
    ...actual,
    fetchTradeAggregations: state.fetchTradeAggregations,
  };
});

const ASSETS = [
  {
    assetCode: "USDC",
    assetIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  },
];

function bucket(timestamp: number, close: string): AggregationBucket {
  return {
    timestamp,
    open: close,
    high: close,
    low: close,
    close,
    baseVolume: "1",
    counterVolume: "1",
    tradeCount: 1,
  };
}

describe("PriceHistory", () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness();
    state.network = "testnet";
    state.fetchTradeAggregations.mockReset();
  });

  afterEach(async () => {
    await harness.unmount();
  });

  it("shows the testnet disclaimer on testnet", async () => {
    state.fetchTradeAggregations.mockResolvedValue([bucket(0, "1")]);
    await harness.render(<PriceHistory assets={ASSETS} />);
    expect(harness.text()).toContain("Testnet prices are not market prices");
  });

  it("does not claim testnet prices on mainnet", async () => {
    state.network = "mainnet";
    state.fetchTradeAggregations.mockResolvedValue([bucket(0, "1")]);
    await harness.render(<PriceHistory assets={ASSETS} />);
    expect(harness.text()).not.toContain("Testnet prices");
    expect(harness.text()).toContain("Horizon trade aggregations");
  });

  it("keeps previous data labelled stale after a failed refresh", async () => {
    state.fetchTradeAggregations.mockResolvedValueOnce([bucket(0, "1")]);
    await harness.render(<PriceHistory assets={ASSETS} />);
    expect(harness.text()).toContain("latest close 1");

    state.fetchTradeAggregations.mockRejectedValueOnce(
      new Error("Horizon aggregation request failed (503).")
    );
    const select = harness.container.querySelector(
      'select[aria-label="Price resolution"]'
    ) as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        "value"
      )?.set;
      setter?.call(select, "day");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(harness.text()).toContain("failed (503)");
    expect(harness.text()).toContain("Showing previous data, which may be out of date.");
    // The old bucket is still there, now honestly labelled.
    expect(harness.text()).toContain("latest close 1");
  });
});
