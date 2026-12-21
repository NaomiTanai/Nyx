import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AGGREGATION_LIMIT,
  MAX_FILLED_BUCKETS,
  aggregationSummary,
  fetchTradeAggregations,
  fillMissingBuckets,
  normalizeAggregations,
  tradeAggregationsUrl,
} from "../lib/stellar/aggregations";

const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

function record(timestamp: number, close = "1") {
  return {
    timestamp,
    trade_count: 1,
    open: close,
    high: close,
    low: close,
    close,
    base_volume: "1",
    counter_volume: "1",
  };
}

describe("trade aggregation normalization", () => {
  it("preserves exact decimal strings", () => {
    const rows = normalizeAggregations([
      {
        timestamp: 1,
        trade_count: 2,
        open: "0.0000001",
        high: "0.0000002",
        low: "0.0000001",
        close: "0.0000002",
        base_volume: "1.0000001",
        counter_volume: "0.0000003",
      },
    ]);
    expect(rows[0].open).toBe("0.0000001");
    expect(rows[0].baseVolume).toBe("1.0000001");
  });

  it("summarizes available buckets only", () => {
    const rows = normalizeAggregations([
      {
        timestamp: 1,
        trade_count: 1,
        open: "1",
        high: "2",
        low: "1",
        close: "2",
        base_volume: "1",
        counter_volume: "1",
      },
      {
        timestamp: 2,
        trade_count: 0,
        open: "0",
        high: "0",
        low: "0",
        close: "0",
        base_volume: "0",
        counter_volume: "0",
      },
    ]);
    expect(aggregationSummary(rows)).toEqual({
      low: "1",
      high: "2",
      firstClose: "2",
      lastClose: "2",
    });
  });

  it("rejects invalid decimals", () => {
    expect(() =>
      normalizeAggregations([
        {
          timestamp: 1,
          trade_count: 1,
          open: "1e2",
          high: "2",
          low: "1",
          close: "2",
          base_volume: "1",
          counter_volume: "1",
        },
      ])
    ).toThrow(/invalid decimal/);
  });

  it("fills absent hourly buckets as explicit no-trade gaps", () => {
    const rows = normalizeAggregations([record(0, "1"), record(7_200_000, "2")]);
    const filled = fillMissingBuckets(rows, "hour");
    expect(filled).toHaveLength(3);
    expect(filled[1].tradeCount).toBe(0);
  });

  it("caps gap filling over a long span instead of materialising it all", () => {
    const hour = 3_600_000;
    const rows = normalizeAggregations([record(0, "1"), record(hour * 24 * 365, "2")]);
    const filled = fillMissingBuckets(rows, "hour");
    expect(filled.length).toBeLessThanOrEqual(MAX_FILLED_BUCKETS);
    // The most recent window is kept, ending at the latest traded bucket.
    expect(filled[filled.length - 1].timestamp).toBe(hour * 24 * 365);
    expect(filled[filled.length - 1].close).toBe("2");
  });

  it("handles empty data", () => {
    expect(aggregationSummary([])).toBeNull();
    expect(fillMissingBuckets([], "day")).toEqual([]);
  });
});

describe("trade aggregation requests", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks Horizon for the most recent buckets first", () => {
    const url = new URL(
      tradeAggregationsUrl({ assetCode: "USDC", assetIssuer: ISSUER }, "day")
    );
    expect(url.pathname).toBe("/trade_aggregations");
    expect(url.searchParams.get("order")).toBe("desc");
    expect(url.searchParams.get("limit")).toBe(String(AGGREGATION_LIMIT));
    expect(url.searchParams.get("resolution")).toBe("86400000");
    expect(url.searchParams.get("base_asset_code")).toBe("USDC");
    expect(url.searchParams.get("counter_asset_type")).toBe("native");
  });

  it("presents newest-first Horizon records oldest-first with gaps", async () => {
    const hour = 3_600_000;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          _embedded: {
            records: [record(hour * 2, "3"), record(0, "1")],
          },
        }),
      }))
    );
    const rows = await fetchTradeAggregations(
      { assetCode: "USDC", assetIssuer: ISSUER },
      "hour"
    );
    expect(rows.map((row) => row.timestamp)).toEqual([0, hour, hour * 2]);
    expect(rows[1].tradeCount).toBe(0);
    expect(rows[2].close).toBe("3");
  });
});
