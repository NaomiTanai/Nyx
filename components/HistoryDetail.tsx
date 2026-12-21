"use client";

import { useState } from "react";

import { Badge } from "./ui/Badge";
import { ExternalLink } from "./ui/ExternalLink";
import { explorerTxUrl } from "../lib/stellar/config";
import { formatAbsoluteHistoryTime } from "../lib/history/grouping";
import { explainHistoryFailure } from "../lib/stellar/history-errors";
import type { HistoryOperationEntry } from "../lib/stellar/history";

/** Human-readable label for a Stellar operation type. */
export function formatOperationTypeLabel(operationType?: string): string {
  switch (operationType) {
    case "payment":
    case undefined:
      return "Payment";
    case "create_account":
      return "Create account";
    case "change_trust":
      return "Change trustline";
    case "account_merge":
      return "Account merge";
    case "path_payment_strict_receive":
      return "Path payment (strict receive)";
    case "path_payment_strict_send":
      return "Path payment (strict send)";
    default:
      return `Operation (${operationType.replace(/_/g, " ")})`;
  }
}

/** Format stroops string as an XLM amount string. */
export function formatFeeFromStroops(feeCharged?: string): string | null {
  if (!feeCharged || !/^\d+$/.test(feeCharged)) return null;
  const stroops = BigInt(feeCharged);
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, "0");
  return `${whole.toString()}.${frac} XLM`;
}

function truncateMiddle(value: string, start = 8, end = 6): string {
  if (value.length <= start + end + 1) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

function formatDirectionLabel(
  entry: HistoryOperationEntry,
  activeAccount: string
): string {
  if (entry.isFeePayerOnly) return "Fee payer / indirect";
  if (entry.operationType === "change_trust") {
    const isRemoval =
      entry.trustlineLimit === "0" || entry.trustlineLimit === "0.0000000";
    return isRemoval ? "Trustline removed" : "Trustline updated";
  }
  if (entry.direction === "self" || entry.counterparty === activeAccount) {
    return "Self";
  }
  if (entry.direction === "sent") return "Sent";
  if (entry.direction === "received") return "Received";
  return "Account activity";
}

function CopyFieldButton({
  label,
  value,
  onAnnounce,
}: {
  label: string;
  value: string;
  onAnnounce: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(value);
      setCopied(true);
      onAnnounce(`${label} copied.`);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      onAnnounce(`Could not copy ${label.toLowerCase()}.`);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={`Copy ${label}`}
      className="inline-flex min-h-[2rem] items-center rounded-lg px-2 py-1 text-xs font-medium text-blush-700 underline underline-offset-2 hover:bg-blush-100"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export interface HistoryDetailProps {
  entry: HistoryOperationEntry;
  activeAccount: string;
  onAnnounce: (message: string) => void;
}

/**
 * Expandable operation-level detail panel for a single history entry.
 * Decodes payments, create-account, change-trust, account-merge, path
 * payments, and unknown/future operation types safely without crashing.
 */
export function HistoryDetail({ entry, activeAccount, onAnnounce }: HistoryDetailProps) {
  const opType = entry.operationType ?? "payment";
  const opLabel = formatOperationTypeLabel(opType);
  const directionLabel = formatDirectionLabel(entry, activeAccount);
  const assetDisplay = entry.assetCode === "native" ? "XLM" : entry.assetCode;
  const issuerIsActive = Boolean(
    entry.assetIssuer && entry.assetIssuer === activeAccount
  );
  const formattedFee = formatFeeFromStroops(entry.feeCharged);
  const failureExplanation = !entry.successful
    ? explainHistoryFailure(entry.resultCode)
    : null;

  const isPathPayment =
    opType === "path_payment_strict_receive" || opType === "path_payment_strict_send";
  const isTrustline = opType === "change_trust";
  const isTrustlineRemoval =
    isTrustline && (entry.trustlineLimit === "0" || entry.trustlineLimit === "0.0000000");

  const memoType = entry.memoType ?? (entry.memo ? "text" : "none");
  const memoDisplay =
    memoType === "none" || !entry.memo ? "None" : `${memoType}: ${entry.memo}`;

  return (
    <div
      id={`history-detail-${entry.id}`}
      role="region"
      aria-label={`${opLabel} details`}
      className="mt-3 rounded-xl border border-blush-200 bg-blush-50 p-3 text-xs text-ink"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge tone="blush">{opLabel}</Badge>
        <Badge tone={entry.successful ? "success" : "danger"}>
          {entry.successful ? "Confirmed" : "Failed"}
        </Badge>
        <Badge tone="neutral">{directionLabel}</Badge>
      </div>

      {!entry.successful && failureExplanation && (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-danger/30 bg-danger/5 p-2.5 text-ink"
        >
          <p className="font-semibold text-danger">
            Transaction failed — funds did not move.
          </p>
          <p className="mt-1">{failureExplanation.cause}</p>
          <p className="mt-1">
            <span className="font-medium">Next step:</span> {failureExplanation.nextStep}
          </p>
          {entry.resultCode && (
            <p className="mt-1 text-dim">
              Result code: <code className="font-mono">{entry.resultCode}</code>
            </p>
          )}
        </div>
      )}

      {entry.isFeePayerOnly && (
        <p className="mb-2 rounded-lg border border-blush-200 bg-white px-2.5 py-1.5 text-dim">
          Your account is neither the source nor destination of this operation (for
          example, it paid the transaction fee or was an indirect participant).
        </p>
      )}

      <dl className="space-y-2">
        {isTrustline ? (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-dim">Trustline</dt>
            <dd className="font-medium text-ink">
              {isTrustlineRemoval
                ? `Removed ${assetDisplay} trustline (limit 0)`
                : `${assetDisplay} · limit ${entry.trustlineLimit ?? entry.amount}`}
            </dd>
          </div>
        ) : opType === "account_merge" ? (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-dim">Action</dt>
            <dd className="font-medium text-ink">
              Merged account balance into destination
            </dd>
          </div>
        ) : (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-dim">Amount</dt>
            <dd className="font-medium text-ink">
              {entry.amount} {assetDisplay}
            </dd>
          </div>
        )}

        {isPathPayment && entry.sourceAmount && (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-dim">Source spent</dt>
            <dd className="font-medium text-ink">
              {entry.sourceAmount}{" "}
              {entry.sourceAssetCode === "native"
                ? "XLM"
                : (entry.sourceAssetCode ?? "?")}
            </dd>
          </div>
        )}

        {entry.assetCode !== "native" && entry.assetIssuer && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-dim">Asset issuer</dt>
            <dd className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-ink" title={entry.assetIssuer}>
                {truncateMiddle(entry.assetIssuer)}
                {issuerIsActive ? " (your account)" : ""}
              </span>
              <CopyFieldButton
                label="Asset issuer"
                value={entry.assetIssuer}
                onAnnounce={onAnnounce}
              />
            </dd>
          </div>
        )}

        {entry.counterparty && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-dim">
              {entry.direction === "sent"
                ? "Destination"
                : entry.direction === "received"
                  ? "Sender"
                  : "Counterparty"}
            </dt>
            <dd className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-ink" title={entry.counterparty}>
                {truncateMiddle(entry.counterparty)}
                {entry.counterparty === activeAccount ? " (your account)" : ""}
              </span>
              <CopyFieldButton
                label="Counterparty"
                value={entry.counterparty}
                onAnnounce={onAnnounce}
              />
            </dd>
          </div>
        )}

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <dt className="text-dim">Memo</dt>
          <dd className="max-w-full break-words font-mono text-ink">{memoDisplay}</dd>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <dt className="text-dim">Network fee</dt>
          <dd className="text-ink">
            {formattedFee ?? "Unavailable"}
            {!entry.successful && formattedFee
              ? " (failed transactions can still incur a fee)"
              : ""}
          </dd>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <dt className="text-dim">Timestamp</dt>
          <dd className="text-ink">{formatAbsoluteHistoryTime(entry.createdAt)}</dd>
        </div>

        {entry.ledger !== undefined && (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-dim">Ledger</dt>
            <dd className="font-mono text-ink">{entry.ledger}</dd>
          </div>
        )}

        {entry.hash && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-dim">Transaction hash</dt>
            <dd className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-ink" title={entry.hash}>
                {truncateMiddle(entry.hash, 10, 8)}
              </span>
              <CopyFieldButton
                label="Transaction hash"
                value={entry.hash}
                onAnnounce={onAnnounce}
              />
            </dd>
          </div>
        )}
      </dl>

      {entry.hash && (
        <div className="mt-3 border-t border-blush-200 pt-2">
          <ExternalLink
            href={explorerTxUrl(entry.hash)}
            className="text-xs font-medium text-blush-700 underline underline-offset-2 hover:text-blush-600"
          >
            View transaction in explorer
          </ExternalLink>
        </div>
      )}
    </div>
  );
}
