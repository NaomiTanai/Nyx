"use client";

import { useState } from "react";

import { anchorReceiptText, type AnchorReceipt } from "../lib/anchors/receipt";
import { Button } from "./ui/Button";
import { Card, CardTitle } from "./ui/Card";

/**
 * Printable/copyable redacted anchor receipt (issue #127). Rendered from
 * a receipt model built by `buildAnchorReceipt`, so nothing shown or
 * copied here can contain memo contents, full addresses, or secrets.
 */
export function AnchorReceiptCard({ receipt }: { receipt: AnchorReceipt }) {
  const [fallback, setFallback] = useState("");
  const [copied, setCopied] = useState<"text" | "json" | null>(null);

  const plain = anchorReceiptText(receipt);
  const json = JSON.stringify(receipt, null, 2);
  // Very long ids are truncated on screen; the full id stays in the
  // copied text and JSON, where support actually needs it.
  const displayId =
    receipt.transactionId.length > 48
      ? `${receipt.transactionId.slice(0, 24)}…${receipt.transactionId.slice(-12)}`
      : receipt.transactionId;

  const copy = async (kind: "text" | "json", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setFallback("");
    } catch {
      setCopied(null);
      setFallback(value);
    }
  };

  const rows: Array<[string, string]> = [
    ["Anchor", receipt.anchorDomain],
    ["Transaction", displayId],
    ["Direction", receipt.direction],
    [
      "Asset",
      receipt.issuer
        ? `${receipt.assetCode} (issuer ${receipt.issuer})`
        : receipt.assetCode,
    ],
    ["Amount", receipt.amount],
    ["Status", receipt.status],
    ...receipt.statusHistory.map((entry): [string, string] => [
      "History",
      `${entry.status} — ${entry.at}`,
    ]),
    ["Network", receipt.network],
    ["Memo", receipt.memoPresent ? "Present — contents withheld" : "None"],
    ["Transaction hash", receipt.transactionHash ?? "Not available yet"],
  ];

  return (
    <Card>
      <CardTitle>Anchor receipt</CardTitle>
      {receipt.isTestnet && (
        <p className="mb-3 text-sm text-warning">
          Testnet only — this has no monetary value.
        </p>
      )}
      <dl className="space-y-2 text-sm">
        {rows.map(([label, value], index) => (
          <div key={`${label}-${index}`}>
            <dt className="text-dim">{label}</dt>
            <dd className="break-all text-ink">{value}</dd>
          </div>
        ))}
        {receipt.explorerUrl && (
          <div>
            <dt className="text-dim">Explorer</dt>
            <dd className="break-all">
              <a
                href={receipt.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-blush-500 hover:text-blush-600"
              >
                View transaction
              </a>
            </dd>
          </div>
        )}
      </dl>
      <p className="mt-3 text-xs text-dim">
        Included: anchor, transaction, direction, asset, amount, status, network and
        available hash. Never included: memo contents, full account addresses, secret keys
        or authentication tokens. Sharing this helps support find the transaction; it does
        not prove settlement.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => void copy("text", plain)}>
          {copied === "text" ? "Copied" : "Copy text"}
        </Button>
        <Button variant="secondary" onClick={() => void copy("json", json)}>
          {copied === "json" ? "Copied" : "Copy JSON"}
        </Button>
        <Button variant="ghost" onClick={() => window.print()}>
          Print
        </Button>
      </div>
      {fallback && (
        <div className="mt-3" role="alert">
          <p className="text-sm text-danger">
            Clipboard unavailable. Select and copy this text manually.
          </p>
          <textarea
            readOnly
            aria-label="Receipt text for manual copying"
            value={fallback}
            rows={8}
            onFocus={(event) => event.currentTarget.select()}
            className="w-full rounded-lg border p-2 text-xs"
          />
        </div>
      )}
    </Card>
  );
}
