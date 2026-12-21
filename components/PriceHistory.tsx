"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  aggregationSummary,
  fetchTradeAggregations,
  type AggregationBucket,
  type Resolution,
} from "../lib/stellar/aggregations";
import { stellarConfig } from "../lib/stellar/config";
import { Card, CardTitle } from "./ui/Card";

interface Asset {
  assetCode: string;
  assetIssuer: string;
}

function scaled(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 10_000_000n + BigInt((fraction + "0000000").slice(0, 7));
}

export function PriceHistory({ assets }: { assets: Asset[] }) {
  const [selected, setSelected] = useState(assets[0]?.assetIssuer ?? "");
  const [resolution, setResolution] = useState<Resolution>("hour");
  const [rows, setRows] = useState<AggregationBucket[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const rowsRef = useRef<AggregationBucket[]>([]);
  // eslint-disable-next-line react-hooks/refs -- mirror of rows for the fetch effect
  rowsRef.current = rows;

  const asset = assets.find((entry) => entry.assetIssuer === selected) ?? assets[0];
  const assetCode = asset?.assetCode;
  const assetIssuer = asset?.assetIssuer;

  useEffect(() => {
    if (!assetCode || !assetIssuer) return;
    const pair = { assetCode, assetIssuer };
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetching price history from Horizon (external system)
    setLoading(true);
    // Whatever is on screen belongs to the previous selection until the
    // new request lands, so it is marked stale in the meantime.
    setStale(rowsRef.current.length > 0);
    setError(null);
    fetchTradeAggregations(pair, resolution, controller.signal)
      .then((buckets) => {
        if (controller.signal.aborted) return;
        setRows(buckets);
        setStale(false);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setError(
          cause instanceof Error ? cause.message : "Could not load price history."
        );
        // Previous data stays visible after a failed refresh, but it
        // must stay labelled stale rather than pass as current.
        setStale(rowsRef.current.length > 0);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [assetCode, assetIssuer, resolution]);

  const visibleRows = useMemo(() => (asset ? rows : []), [asset, rows]);
  const summary = useMemo(() => aggregationSummary(visibleRows), [visibleRows]);
  const points = visibleRows.filter((row) => row.tradeCount > 0);
  const min = points.reduce(
    (value, row) => (scaled(row.low) < value ? scaled(row.low) : value),
    points.length ? scaled(points[0].low) : 0n
  );
  const max = points.reduce(
    (value, row) => (scaled(row.high) > value ? scaled(row.high) : value),
    points.length ? scaled(points[0].high) : 0n
  );
  const range = max - min || 1n;
  const chart = visibleRows
    .reduce<{ path: string[]; drawing: boolean }>(
      (state, row, index) => {
        if (!row.tradeCount) return { path: state.path, drawing: false };
        const point = `${(index * 100) / Math.max(1, visibleRows.length - 1)} ${
          95 - Number(((scaled(row.close) - min) * 80n) / range)
        }`;
        return {
          path: [...state.path, `${state.drawing ? "L" : "M"} ${point}`],
          drawing: true,
        };
      },
      { path: [], drawing: false }
    )
    .path.join(" ");

  const disclaimer =
    stellarConfig.name === "testnet"
      ? "Testnet prices are not market prices. Testnet trade data may be sparse and is not a reliable monetary price."
      : "Prices come from Horizon trade aggregations for this pair and may be sparse when few trades happen.";

  return (
    <Card>
      <CardTitle>Price history</CardTitle>
      <div className="mb-3 flex flex-wrap gap-3">
        <label className="text-sm">
          Trusted asset{" "}
          <select
            aria-label="Trusted asset"
            className="ml-2 rounded border p-1"
            value={asset?.assetIssuer ?? ""}
            onChange={(event) => setSelected(event.target.value)}
          >
            {assets.map((entry) => (
              <option key={entry.assetIssuer} value={entry.assetIssuer}>
                {entry.assetCode}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Resolution{" "}
          <select
            aria-label="Price resolution"
            className="ml-2 rounded border p-1"
            value={resolution}
            onChange={(event) => setResolution(event.target.value as Resolution)}
          >
            <option value="hour">1 hour</option>
            <option value="day">1 day</option>
          </select>
        </label>
      </div>
      <p className="mb-3 text-xs text-warning">{disclaimer}</p>
      {loading && (
        <p className="text-xs text-dim">
          {stale ? "Refreshing — showing previous data." : "Loading price history…"}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
          {stale && visibleRows.length > 0
            ? " Showing previous data, which may be out of date."
            : ""}
        </p>
      )}
      {!loading && !error && stale && visibleRows.length > 0 && (
        <p className="text-xs text-dim">
          Showing previous data, which may be out of date.
        </p>
      )}
      {summary && (
        <p className="mb-2 text-sm text-ink">
          Range {summary.low}–{summary.high} · first close {summary.firstClose} · latest
          close {summary.lastClose}
        </p>
      )}
      {points.length > 0 && (
        <svg
          viewBox="0 0 100 100"
          role="img"
          aria-label={
            summary
              ? `Closing price chart, range ${summary.low} to ${summary.high} XLM, first close ${summary.firstClose}, latest close ${summary.lastClose}; see the data table below`
              : "Closing price chart; see the data table below"
          }
          className="h-40 w-full overflow-visible"
        >
          <path
            d={chart}
            fill="none"
            stroke="var(--color-blush-500, #D9606F)"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption className="mb-2 text-left text-sm font-medium">
            {resolution === "hour" ? "Hourly" : "Daily"} OHLC data (price in XLM per
            asset)
          </caption>
          <thead>
            <tr>
              <th>Bucket</th>
              <th>Open</th>
              <th>High</th>
              <th>Low</th>
              <th>Close</th>
              <th>Base vol.</th>
              <th>Counter vol.</th>
              <th>Trades</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <tr key={row.timestamp} className="border-t border-blush-200">
                <td>{new Date(row.timestamp).toLocaleString()}</td>
                <td>{row.tradeCount ? row.open : "No trades"}</td>
                <td>{row.tradeCount ? row.high : "—"}</td>
                <td>{row.tradeCount ? row.low : "—"}</td>
                <td>{row.tradeCount ? row.close : "—"}</td>
                <td>{row.baseVolume}</td>
                <td>{row.counterVolume}</td>
                <td>{row.tradeCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
