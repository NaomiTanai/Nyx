"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Card, CardTitle } from "./ui/Card";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { HistoryDetail, formatOperationTypeLabel } from "./HistoryDetail";
import { useWallet } from "./WalletProvider";
import { explorerTxUrl, stellarConfig } from "../lib/stellar/config";
import {
  appendHistoryPage,
  fetchAccountHistoryPage,
  reconcileHistoryRefresh,
  type HistoryOperationEntry,
} from "../lib/stellar/history";
import type { HistoryEntry } from "../lib/stellar/payments";
import { friendlyErrorMessage } from "../lib/errors";
import { formatHistoryReceipt } from "../lib/history/receipt";
import {
  formatAbsoluteHistoryTime,
  formatRelativeHistoryTime,
  groupHistoryEntries,
} from "../lib/history/grouping";
import { deriveAccountLifecycle, describeLifecycleError } from "../lib/stellar/lifecycle";
import { TxStatusList, useTrackedTransactions } from "./TxStatusPanel";
import { trackedHistoryBadge } from "../lib/history/tx-status";

function formatRowHeadline(entry: HistoryOperationEntry): string {
  const asset = entry.assetCode === "native" ? "XLM" : entry.assetCode;
  if (entry.operationType === "change_trust") {
    const removed = entry.trustlineLimit === "0" || entry.trustlineLimit === "0.0000000";
    return removed ? `Removed ${asset} trustline` : `Trustline ${asset}`;
  }
  if (entry.operationType === "account_merge") {
    return "Account merge";
  }
  if (
    entry.operationType &&
    entry.operationType !== "payment" &&
    entry.operationType !== "create_account" &&
    entry.operationType !== "path_payment_strict_receive" &&
    entry.operationType !== "path_payment_strict_send"
  ) {
    return formatOperationTypeLabel(entry.operationType);
  }
  const sign =
    entry.direction === "received" ? "+" : entry.direction === "sent" ? "−" : "";
  return `${sign}${entry.amount} ${asset}`;
}

function formatRowSubline(entry: HistoryOperationEntry): string {
  const parts: string[] = [];
  if (entry.isFeePayerOnly) {
    parts.push("Fee payer / indirect");
  } else if (entry.operationType === "change_trust") {
    if (entry.assetIssuer) {
      parts.push(
        `issuer ${entry.assetIssuer.slice(0, 6)}…${entry.assetIssuer.slice(-4)}`
      );
    }
  } else if (entry.counterparty) {
    const prefix =
      entry.direction === "self"
        ? "self"
        : entry.direction === "received"
          ? "from"
          : entry.direction === "sent"
            ? "to"
            : "with";
    parts.push(
      `${prefix} ${entry.counterparty.slice(0, 6)}…${entry.counterparty.slice(-4)}`
    );
  }
  if (entry.memo) {
    parts.push(entry.memo);
  }
  return parts.join(" · ");
}

function toReceiptEntry(entry: HistoryOperationEntry): HistoryEntry {
  return {
    id: entry.id,
    hash: entry.hash,
    direction: entry.direction === "received" ? "received" : "sent",
    assetCode: entry.assetCode,
    assetIssuer: entry.assetIssuer,
    amount: entry.amount,
    counterparty: entry.counterparty,
    createdAt: entry.createdAt,
    memo: entry.memo,
    successful: entry.successful,
    resultCode: entry.resultCode,
    feeCharged: entry.feeCharged,
  };
}

export function HistoryList({
  previouslyFunded: previouslyFundedProp,
  refreshSignal,
}: {
  /** Dashboard-coordinated "was funded this view" (merged detection). */
  previouslyFunded?: boolean;
  /** Optional counter incremented by the dashboard when a refresh is requested. */
  refreshSignal?: number;
} = {}) {
  const { publicKey, status, friendlyError, notFunded, balances, reserve, refresh } =
    useWallet();
  // Merged-while-viewing detection for this view (see lifecycle.ts).
  const [wasFunded, setWasFunded] = useState(false);
  const [entries, setEntries] = useState<HistoryOperationEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [failedCursor, setFailedCursor] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fallback, setFallback] = useState<{ id: string; text: string } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // Tracked submissions reconcile against loaded history rows (issue #74).
  const tracked = useTrackedTransactions(entries);
  const trackedByHash = new Map(tracked.map((t) => [t.hash, t]));

  const activeAccountRef = useRef<string | null>(publicKey);
  const initialRequestId = useRef(0);
  const loadMoreRequestId = useRef(0);
  const refreshRequestId = useRef(0);
  const entriesLengthRef = useRef(0);

  useEffect(() => {
    activeAccountRef.current = publicKey;
  }, [publicKey]);

  useEffect(() => {
    entriesLengthRef.current = entries.length;
  }, [entries.length]);

  const formatError = useCallback(
    (e: unknown) =>
      describeLifecycleError(e, {
        context: "history",
        networkName: stellarConfig.name,
      }) ?? friendlyError(e),
    [friendlyError]
  );

  const loadInitial = useCallback(async () => {
    if (!publicKey || notFunded) return;
    const id = ++initialRequestId.current;
    setLoadingInitial(true);
    setInitialError(null);
    setLoadMoreError(null);
    setFailedCursor(null);
    try {
      const page = await fetchAccountHistoryPage(publicKey);
      if (id !== initialRequestId.current || activeAccountRef.current !== publicKey) {
        return;
      }
      setEntries(page.entries);
      setNextCursor(page.nextCursor);
      setHasLoadedOnce(true);
    } catch (e) {
      if (id !== initialRequestId.current || activeAccountRef.current !== publicKey) {
        return;
      }
      console.error(friendlyErrorMessage(e));
      setInitialError(formatError(e));
    } finally {
      if (id === initialRequestId.current) setLoadingInitial(false);
    }
  }, [publicKey, notFunded, formatError]);

  const loadMore = useCallback(
    async (cursorOverride?: string) => {
      const targetCursor = cursorOverride ?? nextCursor;
      if (!publicKey || notFunded || !targetCursor || loadingMore) return;
      const id = ++loadMoreRequestId.current;
      setLoadingMore(true);
      setLoadMoreError(null);
      setFailedCursor(null);
      try {
        const page = await fetchAccountHistoryPage(publicKey, targetCursor);
        if (id !== loadMoreRequestId.current || activeAccountRef.current !== publicKey) {
          return;
        }
        setEntries((prev) => appendHistoryPage(prev, page.entries));
        setNextCursor(page.nextCursor);
        setAnnouncement(
          page.entries.length > 0
            ? `Loaded ${page.entries.length} older ${
                page.entries.length === 1 ? "entry" : "entries"
              }.`
            : "Reached the beginning of account history."
        );
      } catch (e) {
        if (id !== loadMoreRequestId.current || activeAccountRef.current !== publicKey) {
          return;
        }
        console.error(friendlyErrorMessage(e));
        setLoadMoreError(formatError(e));
        setFailedCursor(targetCursor);
        setAnnouncement("Failed to load older activity. Loaded entries remain visible.");
      } finally {
        if (id === loadMoreRequestId.current) setLoadingMore(false);
      }
    },
    [publicKey, notFunded, nextCursor, loadingMore, formatError]
  );

  /**
   * Reconcile newly arrived head items without dropping already-loaded pages
   * or resetting scroll position.
   */
  const refreshHead = useCallback(async () => {
    if (!publicKey || notFunded || refreshing) return;
    if (entriesLengthRef.current === 0) {
      await loadInitial();
      return;
    }
    const id = ++refreshRequestId.current;
    setRefreshing(true);
    setInitialError(null);
    try {
      const page = await fetchAccountHistoryPage(publicKey);
      if (id !== refreshRequestId.current || activeAccountRef.current !== publicKey) {
        return;
      }
      let added = 0;
      setEntries((prev) => {
        const reconciled = reconcileHistoryRefresh(prev, page.entries);
        added = reconciled.addedCount;
        return reconciled.entries;
      });
      setAnnouncement(
        added > 0
          ? `Activity refreshed. ${added} new ${added === 1 ? "entry" : "entries"} added.`
          : "Activity is up to date."
      );
    } catch (e) {
      if (id !== refreshRequestId.current || activeAccountRef.current !== publicKey) {
        return;
      }
      console.error(friendlyErrorMessage(e));
      setInitialError(formatError(e));
    } finally {
      if (id === refreshRequestId.current) setRefreshing(false);
    }
  }, [publicKey, notFunded, refreshing, loadInitial, formatError]);

  useEffect(() => {
    if (!notFunded && (reserve !== null || balances.length > 0)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- recording observed funded state for merged detection
      setWasFunded(true);
    }
  }, [notFunded, reserve, balances.length]);

  useEffect(() => {
    if (publicKey && !notFunded) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch history when the connected account changes
      void loadInitial();
    } else if (!publicKey) {
      setEntries([]);
      setNextCursor(null);
      setHasLoadedOnce(false);
      setInitialError(null);
      setLoadMoreError(null);
      setFailedCursor(null);
    }
  }, [publicKey, loadInitial, notFunded]);

  const lastRefreshSignal = useRef(refreshSignal);
  useEffect(() => {
    if (
      refreshSignal !== undefined &&
      refreshSignal !== lastRefreshSignal.current &&
      publicKey &&
      !notFunded
    ) {
      lastRefreshSignal.current = refreshSignal;
      void refreshHead();
    }
  }, [refreshSignal, publicKey, notFunded, refreshHead]);

  const copyReceipt = async (entry: HistoryOperationEntry) => {
    const text = formatHistoryReceipt(toReceiptEntry(entry), {
      accountAddress: publicKey ?? undefined,
    });
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      setCopiedId(entry.id);
      setFallback(null);
      setAnnouncement("Receipt copied.");
    } catch {
      setCopiedId(null);
      setFallback({ id: entry.id, text });
      setAnnouncement("Copy failed. Select the receipt text to copy it.");
    }
  };

  const toggleDetail = (entryId: string) => {
    setExpandedIds((current) =>
      current.includes(entryId)
        ? current.filter((id) => id !== entryId)
        : [...current, entryId]
    );
  };

  if (!publicKey) return null;
  const groups = groupHistoryEntries(entries);

  const lifecycle = deriveAccountLifecycle({
    notFunded,
    accountKnown: reserve !== null || balances.length > 0,
    previouslyFunded: previouslyFundedProp ?? wasFunded,
    balances,
    reserve,
    networkName: stellarConfig.name,
    friendbotAvailable: Boolean(stellarConfig.friendbotUrl),
  });

  const atEndOfHistory =
    hasLoadedOnce &&
    entries.length > 0 &&
    nextCursor === null &&
    !loadingMore &&
    !loadMoreError;

  return (
    <Card>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Activity</CardTitle>
        {!notFunded && (
          <Button
            variant="ghost"
            type="button"
            disabled={loadingInitial || refreshing}
            aria-label="Refresh activity"
            onClick={() => void refreshHead()}
          >
            {refreshing ? "Refreshing…" : "Refresh activity"}
          </Button>
        )}
      </div>
      <p className="mb-3 text-xs text-dim">
        Copy receipt shares that one payment&apos;s amount and counterparty with whoever
        you send it to. It does not include your balance or other activity.
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {notFunded && (
        <div
          className="mb-3 rounded-xl border border-blush-200 bg-blush-50 px-3 py-2"
          role={lifecycle.state === "merged-closed" ? "alert" : "status"}
        >
          <p className="text-sm font-medium text-ink">{lifecycle.headline}</p>
          <p className="mt-1 text-sm text-dim">
            {entries.length > 0
              ? "The activity below is the last history loaded from Horizon before the account disappeared; it may no longer be current. Nyx will not invent newer rows."
              : "There is no Horizon history to show for an account that does not exist on this network yet. If you just funded it, Horizon may still be catching up."}
          </p>
          <button
            type="button"
            disabled={status === "loading"}
            onClick={() => void refresh()}
            className="mt-2 inline-flex min-h-[var(--nyx-control-min-height)] items-center text-sm font-medium text-blush-700 underline underline-offset-2 hover:text-blush-600 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
      )}

      <TxStatusList entries={tracked} />

      {initialError && !notFunded && (
        <div
          role="alert"
          className="mb-3 rounded-xl border border-danger/30 bg-danger/5 p-3"
        >
          <p className="text-sm text-danger">{initialError}</p>
          <div className="mt-2">
            <Button
              variant="secondary"
              type="button"
              onClick={() => void (entries.length > 0 ? refreshHead() : loadInitial())}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      {loadingInitial && entries.length === 0 && !notFunded && (
        <p className="mt-2 text-center text-xs text-dim" role="status">
          Loading activity…
        </p>
      )}

      {entries.length === 0 && !loadingInitial && !initialError && !notFunded ? (
        <p className="text-sm text-dim">No transactions yet on this account.</p>
      ) : entries.length === 0 ? null : (
        <div className="flex flex-col gap-5">
          {groups.map((group) => (
            <section key={group.key} aria-labelledby={`history-group-${group.key}`}>
              <h3
                id={`history-group-${group.key}`}
                className="mb-1 text-xs font-semibold uppercase tracking-wide text-dim"
              >
                {group.label}
              </h3>
              <ul className="divide-y divide-blush-200">
                {group.entries.map((entry) => {
                  const expanded = expandedIds.includes(entry.id);
                  const headline = formatRowHeadline(entry);
                  const subline = formatRowSubline(entry);
                  const directionBadge = !entry.successful
                    ? "Failed"
                    : entry.isFeePayerOnly
                      ? "Indirect"
                      : entry.direction === "received"
                        ? "Received"
                        : entry.direction === "sent"
                          ? "Sent"
                          : entry.direction === "self"
                            ? "Self"
                            : formatOperationTypeLabel(entry.operationType);
                  return (
                    <li
                      key={entry.id}
                      className={`py-3 ${trackedByHash.has(entry.hash) ? "rounded-xl bg-blush-50 px-2" : ""}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p
                              className={`break-words text-sm font-medium ${
                                !entry.successful
                                  ? "text-danger"
                                  : entry.direction === "received"
                                    ? "text-success"
                                    : "text-ink"
                              }`}
                            >
                              {headline}
                            </p>
                            <Badge
                              tone={
                                !entry.successful
                                  ? "danger"
                                  : entry.direction === "received"
                                    ? "success"
                                    : "neutral"
                              }
                            >
                              {directionBadge}
                            </Badge>
                            {(() => {
                              const badge = trackedHistoryBadge(
                                entry.successful,
                                trackedByHash.get(entry.hash)?.status
                              );
                              return badge ? (
                                <Badge tone={badge.tone}>{badge.label}</Badge>
                              ) : null;
                            })()}
                          </div>
                          {subline && (
                            <p className="mt-0.5 break-words text-xs text-dim">
                              {subline}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <time
                            dateTime={entry.createdAt}
                            tabIndex={0}
                            title={formatAbsoluteHistoryTime(entry.createdAt)}
                            aria-label={formatAbsoluteHistoryTime(entry.createdAt)}
                            className="text-xs text-dim"
                          >
                            {formatRelativeHistoryTime(entry.createdAt)}
                          </time>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-controls={`history-detail-${entry.id}`}
                              onClick={() => toggleDetail(entry.id)}
                              className={`inline-flex min-h-[2rem] items-center rounded-lg px-1.5 text-xs font-medium underline underline-offset-2 ${
                                !entry.successful
                                  ? "text-danger hover:bg-danger/10"
                                  : "text-blush-700 hover:bg-blush-100"
                              }`}
                            >
                              {!entry.successful
                                ? expanded
                                  ? "failed · hide details"
                                  : "failed · details"
                                : expanded
                                  ? "Hide details"
                                  : "Details"}
                            </button>
                            {entry.successful && entry.hash && (
                              <a
                                href={explorerTxUrl(entry.hash)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs font-medium text-blush-700 underline underline-offset-2 hover:text-blush-600"
                              >
                                Explorer
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => void copyReceipt(entry)}
                              className="inline-flex min-h-[2rem] items-center rounded-lg px-1.5 text-xs font-medium text-blush-700 hover:bg-blush-100"
                            >
                              {copiedId === entry.id ? "Copied" : "Copy receipt"}
                            </button>
                          </div>
                        </div>
                      </div>

                      {expanded && (
                        <HistoryDetail
                          entry={entry}
                          activeAccount={publicKey}
                          onAnnounce={setAnnouncement}
                        />
                      )}

                      {fallback?.id === entry.id && (
                        <div className="mt-2 w-full">
                          <label
                            htmlFor={`receipt-${entry.id}`}
                            className="text-xs text-dim"
                          >
                            Receipt text. Select it and copy:
                          </label>
                          <textarea
                            id={`receipt-${entry.id}`}
                            readOnly
                            value={fallback.text}
                            rows={10}
                            autoFocus
                            onFocus={(e) => e.currentTarget.select()}
                            className="mt-1 w-full rounded-xl border border-blush-200 bg-white p-2 font-mono text-xs text-ink"
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {loadMoreError && failedCursor && !notFunded && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger/5 p-3"
        >
          <p className="text-xs text-danger">
            Could not load older activity: {loadMoreError}
          </p>
          <Button
            variant="secondary"
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore(failedCursor)}
          >
            {loadingMore ? "Retrying…" : "Retry page"}
          </Button>
        </div>
      )}

      {nextCursor && !loadMoreError && !notFunded && (
        <div className="mt-4 text-center">
          <Button
            variant="secondary"
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore}
          >
            {loadingMore ? "Loading more…" : "Load more"}
          </Button>
        </div>
      )}

      {atEndOfHistory && !notFunded && (
        <p className="mt-4 text-center text-xs text-dim" role="status">
          You&apos;ve reached the beginning of this account&apos;s history.
        </p>
      )}
    </Card>
  );
}
