import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the Horizon client before importing the module under test, so no
// test ever touches the network.
const mockFeeStats = vi.hoisted(() => vi.fn());
vi.mock("../lib/stellar/client", () => ({
  horizon: {
    feeStats: mockFeeStats,
  },
  withTimeout: (promise: Promise<unknown>) => promise,
  HORIZON_TIMEOUT_MS: 15_000,
  MIN_REFRESH_INTERVAL_MS: 10_000,
}));

import {
  getFeeTiers,
  getBaseFeeFallback,
  FEE_STALE_THRESHOLD_MS,
} from "../lib/stellar/fees";

/** A normal (flat) fee_stats fixture using the REAL Horizon shape.
 *  Fields: last_ledger, last_ledger_base_fee, ledger_capacity_usage,
 *  fee_charged.{min,mode,p10,p20,p30,p40,p50,p60,p70,p80,p90,p95,p99,max},
 *  max_fee.{min,mode,p10,p20,p30,p40,p50,p60,p70,p80,p90,p99,max}.
 *  This matches what Stellar Horizon actually returns at /fee_stats.
 */
const FLAT_FIXTURE = {
  last_ledger: "123456",
  last_ledger_base_fee: "100",
  ledger_capacity_usage: "0.01",
  fee_charged: {
    min: "100",
    mode: "100",
    p10: "100",
    p20: "100",
    p30: "100",
    p40: "100",
    p50: "100",
    p60: "100",
    p70: "100",
    p80: "100",
    p90: "100",
    p95: "100",
    p99: "100",
    max: "100",
  },
  max_fee: {
    min: "100",
    mode: "100",
    p10: "100",
    p20: "100",
    p30: "100",
    p40: "100",
    p50: "100",
    p60: "100",
    p70: "100",
    p80: "100",
    p90: "100",
    p95: "100",
    p99: "100",
    max: "100",
  },
  with_ledger_close_time: Math.floor(Date.now() / 1000),
};

/** A surge fixture: p50 ≫ base fee. */
const SURGE_FIXTURE = {
  last_ledger: "123456",
  last_ledger_base_fee: "100",
  ledger_capacity_usage: "0.85",
  fee_charged: {
    min: "100",
    mode: "5000",
    p10: "100",
    p20: "200",
    p30: "500",
    p40: "1000",
    p50: "5000",
    p60: "8000",
    p70: "9000",
    p80: "10000",
    p90: "12000",
    p95: "14000",
    p99: "15000",
    max: "20000",
  },
  max_fee: {
    min: "100",
    mode: "5000",
    p10: "103",
    p20: "9236",
    p30: "20000",
    p40: "34952",
    p50: "141895",
    p60: "141895",
    p70: "141895",
    p80: "150000",
    p90: "180000",
    p95: "200000",
    p99: "250000",
    max: "25000000",
  },
  with_ledger_close_time: Math.floor(Date.now() / 1000),
};

/** A malformed fixture: missing fee_charged/max_fee fields, zero values,
 *  non-numeric. This tests that the parser still handles missing fields
 *  gracefully using the real Horizon shape.
 */
const MALFORMED_FIXTURE = {
  last_ledger: "123456",
  last_ledger_base_fee: "0",
  ledger_capacity_usage: "0.01",
  fee_charged: {
    min: "abc",
    mode: "def",
    p10: "xyz",
    // missing some fields intentionally
    p50: "456",
    p99: "131415",
  },
  max_fee: {
    min: "100",
    mode: "100",
    p10: "100",
    p50: "789",
    p99: "131415",
  },
  with_ledger_close_time: Math.floor(Date.now() / 1000),
};

/** An out-of-order fixture: percentiles out of order.
 *  This tests that the module still returns all three tiers even when
 *  the data is degenerate (out-of-order percentiles shouldn't happen in
 *  practice, but the module still handles it).
 */
const OUT_OF_ORDER_FIXTURE = {
  last_ledger: "123456",
  last_ledger_base_fee: "100",
  ledger_capacity_usage: "0.5",
  fee_charged: {
    min: "100",
    mode: "100",
    p10: "10000",
    p20: "5000",
    p30: "100",
    p40: "200",
    p50: "100",
    p60: "50",
    p70: "25",
    p80: "10",
    p90: "5",
    p95: "2",
    p99: "10",
    max: "10",
  },
  max_fee: {
    min: "100",
    mode: "100",
    p10: "10000",
    p20: "5000",
    p30: "100",
    p40: "200",
    p50: "100",
    p60: "50",
    p70: "25",
    p80: "10",
    p90: "5",
    p95: "2",
    p99: "10",
    max: "10",
  },
  with_ledger_close_time: Math.floor(Date.now() / 1000),
};

/** A stale fixture: ledger close time older than threshold. */
const STALE_FIXTURE = {
  ...FLAT_FIXTURE,
  with_ledger_close_time: Math.floor((Date.now() - 10 * 60_000) / 1000),
};

describe("getFeeTiers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFeeStats.mockReset();
  });

  it("returns three tiers from a flat fixture (real Horizon shape)", async () => {
    mockFeeStats.mockResolvedValue(FLAT_FIXTURE);

    const result = await getFeeTiers();

    expect(result.tiers).toHaveLength(3);
    expect(result.tiers.map((t) => t.label)).toEqual(["economy", "standard", "priority"]);
    // Flat fixture: all percentiles are 100 stroops.
    expect(result.tiers[0].stroops).toBe(100n);
    expect(result.tiers[1].stroops).toBe(100n);
    expect(result.tiers[2].stroops).toBe(100n);
    expect(result.fresh).toBe(true);
    expect(result.stale).toBe(false);
    expect(result.error).toBeNull();
  });

  it("produces visibly different tiers from a surge fixture", async () => {
    mockFeeStats.mockResolvedValue(SURGE_FIXTURE);

    const result = await getFeeTiers();

    expect(result.tiers).toHaveLength(3);
    // Economy = p10 = 100 stroops (lowest)
    expect(result.tiers[0].stroops).toBe(100n);
    // Standard = p50 = 5000 stroops (median typical fee)
    expect(result.tiers[1].stroops).toBe(5000n);
    // Priority = p99 = 15000 stroops (high congestion fee)
    expect(result.tiers[2].stroops).toBe(15000n);
    // Tiers should be visibly different.
    expect(result.tiers[0].stroops).not.toBe(result.tiers[1].stroops);
    expect(result.tiers[1].stroops).not.toBe(result.tiers[2].stroops);
  });

  it("handles malformed fixture with fallback values", async () => {
    mockFeeStats.mockResolvedValue(MALFORMED_FIXTURE);

    const result = await getFeeTiers();

    expect(result.tiers).toHaveLength(3);
    // Base fee is 0 (sentinel 1000), p10 is non-numeric → fallback to sentinel.
    expect(result.tiers[0].stroops).toBe(1000n);
    // p50 is 456 → should be used.
    expect(result.tiers[1].stroops).toBe(456n);
    // p99 is 131415 → should be used.
    expect(result.tiers[2].stroops).toBe(131415n);
    expect(result.error).toBeNull();
  });

  it("handles fetch failure gracefully", async () => {
    mockFeeStats.mockRejectedValue(new Error("Network error"));

    const result = await getFeeTiers();

    expect(result.tiers).toHaveLength(3);
    expect(result.fresh).toBe(false);
    expect(result.stale).toBe(false);
    expect(result.freshness).toBe("fetch failed");
    expect(result.error).toContain("Network error");
  });

  it("marks stale data correctly", async () => {
    mockFeeStats.mockResolvedValue(STALE_FIXTURE);

    const result = await getFeeTiers();

    expect(result.tiers).toHaveLength(3);
    expect(result.stale).toBe(true);
    expect(result.fresh).toBe(false);
    expect(result.freshness).toBe("stale");
  });

  it("handles out-of-order percentiles", async () => {
    mockFeeStats.mockResolvedValue(OUT_OF_ORDER_FIXTURE);

    const result = await getFeeTiers();

    expect(result.tiers).toHaveLength(3);
    // Economy = p10 = 10000 (even though it's higher, we use it as-is)
    expect(result.tiers[0].stroops).toBe(10000n);
    // Standard = p50 = 100
    expect(result.tiers[1].stroops).toBe(100n);
    // Priority = p99 = 10
    expect(result.tiers[2].stroops).toBe(10n);
  });

  it("formats XLM correctly for 100 stroops", async () => {
    mockFeeStats.mockResolvedValue(FLAT_FIXTURE);

    const result = await getFeeTiers();
    const tier = result.tiers[0];

    expect(tier.stroops).toBe(100n);
    // 100 stroops = 0.0000100 XLM
    expect(tier.xlm).toBe("0.0000100");
  });

  it("formats XLM correctly for 1 XLM (10_000_000 stroops)", async () => {
    const fixture = {
      ...FLAT_FIXTURE,
      last_ledger_base_fee: "10000000",
      last_ledger: "123456",
      ledger_capacity_usage: "0.01",
      fee_charged: {
        ...FLAT_FIXTURE.fee_charged,
        p10: "10000000",
        p50: "10000000",
        p99: "10000000",
      },
      max_fee: {
        ...FLAT_FIXTURE.max_fee,
        p50: "10000000",
      },
    };
    mockFeeStats.mockResolvedValue(fixture);

    const result = await getFeeTiers();
    const tier = result.tiers[0];

    expect(tier.stroops).toBe(10_000_000n);
    expect(tier.xlm).toBe("1.0000000");
  });

  it("handles missing fields gracefully", async () => {
    mockFeeStats.mockResolvedValue({
      last_ledger: "123456",
      last_ledger_base_fee: "0",
      ledger_capacity_usage: "0.01",
      // fee_charged and max_fee completely missing
      with_ledger_close_time: Math.floor(Date.now() / 1000),
    });

    const result = await getFeeTiers();

    expect(result.tiers).toHaveLength(3);
    // All zero → fallback to sentinel.
    for (const tier of result.tiers) {
      expect(tier.stroops).toBe(1000n);
    }
  });

  it("handles non-numeric values gracefully", async () => {
    const fixture = {
      last_ledger: "123456",
      last_ledger_base_fee: "abc",
      ledger_capacity_usage: "0.01",
      fee_charged: {
        min: "abc",
        mode: "def",
        p10: "xyz",
        p50: "456",
        p99: "131415",
      },
      max_fee: {
        min: "100",
        mode: "100",
        p10: "100",
        p50: "456",
        p99: "131415",
      },
      with_ledger_close_time: Math.floor(Date.now() / 1000),
    };
    mockFeeStats.mockResolvedValue(fixture);

    const result = await getFeeTiers();

    expect(result.tiers).toHaveLength(3);
    // p10 is non-numeric → fallback to sentinel (1000 stroops).
    expect(result.tiers[0].stroops).toBe(1000n);
    // p50 is 456 → should be used.
    expect(result.tiers[1].stroops).toBe(456n);
    // p99 is 131415 → should be used.
    expect(result.tiers[2].stroops).toBe(131415n);
  });

  it("includes congestion signal from ledger_capacity_usage", async () => {
    mockFeeStats.mockResolvedValue(FLAT_FIXTURE);

    const result = await getFeeTiers();

    expect(result).toHaveProperty("congestion");
    // ledger_capacity_usage = "0.01" (non-zero) → should be included.
    expect(result.congestion).toBe("0.01");
  });

  it("nulls congestion when capacity is zero", async () => {
    const zeroCapacityFixture = {
      ...FLAT_FIXTURE,
      ledger_capacity_usage: "0",
    };
    mockFeeStats.mockResolvedValue(zeroCapacityFixture);

    const result = await getFeeTiers();

    expect(result.congestion).toBeNull();
  });

  it("includes freshness based on ledger close time", async () => {
    const recentFixture = {
      ...FLAT_FIXTURE,
      with_ledger_close_time: Math.floor(Date.now() / 1000),
    };
    mockFeeStats.mockResolvedValue(recentFixture);

    const result = await getFeeTiers();

    expect(result.freshness).toMatch(/^\d+s ago$/);
    expect(result.fresh).toBe(true);
    expect(result.stale).toBe(false);
  });
});

describe("getBaseFeeFallback", () => {
  it("returns a clearly-labelled base fee", () => {
    const fallback = getBaseFeeFallback();

    expect(fallback.stroops).toBe(1000n);
    expect(fallback.xlm).toBe("0.0001000");
    expect(fallback.label).toBe("base fee (estimated)");
  });
});

// Helper to format stroops as XLM string for test verification.
function stroopsToXlmString(stroops: bigint): string {
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, "0");
  return `${whole}.${frac}`;
}
