import { stellarConfig } from "./config";

export type Resolution = "hour" | "day";

export interface AggregationBucket {
  timestamp: number;
  open: string;
  high: string;
  low: string;
  close: string;
  baseVolume: string;
  counterVolume: string;
  tradeCount: number;
}

export interface AggregationPair {
  assetCode: string;
  assetIssuer?: string;
}

const RESOLUTIONS: Record<Resolution, number> = {
  hour: 3_600_000,
  day: 86_400_000,
};

/** Most recent buckets requested from Horizon in one page. */
export const AGGREGATION_LIMIT = 100;

/**
 * Hard cap on rows materialised after gap filling. Two traded buckets a
 * year apart at hourly resolution would otherwise expand into thousands
 * of "no trades" rows and freeze the tab; when the span is wider than
 * this cap only the most recent window is kept.
 */
export const MAX_FILLED_BUCKETS = 200;

const DECIMALS = 7n;
const SCALE = 10n ** DECIMALS;

function scaled(value: string): bigint {
  if (!/^\d+(\.\d{1,7})?$/.test(value)) {
    throw Error("Horizon returned an invalid decimal.");
  }
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * SCALE + BigInt((fraction + "0000000").slice(0, 7));
}

function decimal(value: bigint): string {
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(7, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

export function normalizeAggregations(rows: unknown): AggregationBucket[] {
  if (!Array.isArray(rows)) {
    throw Error("Invalid Horizon aggregation response.");
  }
  return rows.map((row) => {
    const record = row as Record<string, unknown>;
    const timestamp = Number(record.timestamp);
    const tradeCount = Number(record.trade_count);
    if (
      !Number.isSafeInteger(timestamp) ||
      timestamp < 0 ||
      !Number.isSafeInteger(tradeCount) ||
      tradeCount < 0
    ) {
      throw Error("Invalid aggregation bucket metadata.");
    }
    return {
      timestamp,
      open: decimal(scaled(String(record.open))),
      high: decimal(scaled(String(record.high))),
      low: decimal(scaled(String(record.low))),
      close: decimal(scaled(String(record.close))),
      baseVolume: decimal(scaled(String(record.base_volume))),
      counterVolume: decimal(scaled(String(record.counter_volume))),
      tradeCount,
    };
  });
}

/**
 * Sort buckets oldest-first and insert explicit no-trade buckets for the
 * gaps between them, so the chart breaks and the table shows "No trades"
 * instead of interpolating. The filled span is capped at
 * MAX_FILLED_BUCKETS rows, keeping the most recent window.
 */
export function fillMissingBuckets(
  rows: AggregationBucket[],
  resolution: Resolution
): AggregationBucket[] {
  if (rows.length < 2) return [...rows];
  const step = RESOLUTIONS[resolution];
  const byTime = new Map<number, AggregationBucket>();
  for (const row of rows) {
    const aligned = Math.floor(row.timestamp / step) * step;
    byTime.set(aligned, { ...row, timestamp: aligned });
  }
  const times = [...byTime.keys()].sort((a, b) => a - b);
  const last = times[times.length - 1];
  const first = Math.max(times[0], last - (MAX_FILLED_BUCKETS - 1) * step);
  const result: AggregationBucket[] = [];
  for (let t = first; t <= last; t += step) {
    result.push(
      byTime.get(t) ?? {
        timestamp: t,
        open: "0",
        high: "0",
        low: "0",
        close: "0",
        baseVolume: "0",
        counterVolume: "0",
        tradeCount: 0,
      }
    );
  }
  return result;
}

export function aggregationSummary(rows: AggregationBucket[]) {
  const present = rows.filter((row) => row.tradeCount > 0);
  if (!present.length) return null;
  return {
    low: present.reduce((a, b) => (scaled(a.low) < scaled(b.low) ? a : b)).low,
    high: present.reduce((a, b) => (scaled(a.high) > scaled(b.high) ? a : b)).high,
    firstClose: present[0].close,
    lastClose: present[present.length - 1].close,
  };
}

/**
 * Horizon trade-aggregation URL for a trusted asset quoted in XLM.
 * `order=desc` with the limit returns the most recent buckets first;
 * ascending order without a start time would return the oldest buckets
 * Horizon holds for the pair instead.
 */
export function tradeAggregationsUrl(
  pair: AggregationPair,
  resolution: Resolution
): string {
  if (!["hour", "day"].includes(resolution)) {
    throw Error("Unsupported aggregation resolution.");
  }
  const code = pair.assetCode.trim();
  const issuer = pair.assetIssuer?.trim();
  if (
    !/^[A-Za-z0-9]{1,12}$/.test(code) ||
    code === "native" ||
    !issuer ||
    !/^G[A-Z2-7]{55}$/.test(issuer)
  ) {
    throw Error("Choose a trusted Stellar asset.");
  }
  const url = new URL("/trade_aggregations", stellarConfig.horizonUrl);
  url.searchParams.set(
    "base_asset_type",
    code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12"
  );
  url.searchParams.set("base_asset_code", code);
  url.searchParams.set("base_asset_issuer", issuer);
  url.searchParams.set("counter_asset_type", "native");
  url.searchParams.set("resolution", String(RESOLUTIONS[resolution]));
  url.searchParams.set("limit", String(AGGREGATION_LIMIT));
  url.searchParams.set("order", "desc");
  return url.toString();
}

export async function fetchTradeAggregations(
  pair: AggregationPair,
  resolution: Resolution,
  signal?: AbortSignal
): Promise<AggregationBucket[]> {
  const response = await fetch(tradeAggregationsUrl(pair, resolution), {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw Error(`Horizon aggregation request failed (${response.status}).`);
  }
  const payload = (await response.json()) as {
    _embedded?: { records?: unknown };
  };
  // Horizon answered newest-first; present oldest-first with gaps filled.
  const buckets = normalizeAggregations(payload._embedded?.records ?? []);
  buckets.sort((a, b) => a.timestamp - b.timestamp);
  return fillMissingBuckets(buckets, resolution);
}
