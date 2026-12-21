"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import { Button } from "../../components/ui/Button";
import { DisplayPreferences } from "../../components/DisplayPreferences";
import { Card, CardTitle } from "../../components/ui/Card";
import { HORIZON_TIMEOUT_MS, withTimeout } from "../../lib/stellar/client";
import { stellarConfig } from "../../lib/stellar/config";
import { friendlyErrorMessage } from "../../lib/errors";
import { Input } from "../../components/ui/Input";
import { buildDiagnostics } from "../../lib/diagnostics";
import {
  formatBytes,
  formatExactBytes,
  formatPercentUsed,
  getStorageHealth,
  requestPersistentStorage,
  type StorageHealth,
} from "../../lib/storage-health";
import { useWallet } from "../../components/WalletProvider";
import { SecurityActivity } from "../../components/SecurityActivity";
import { recordSecurityEvent } from "../../lib/wallet/security-log";
import {
  accountSummaryFilename,
  buildAccountSummary,
  serializeAccountSummary,
} from "../../lib/account-summary";
import {
  clearAllNonSecretData,
  clearEntry,
  getStorage,
  listStorageEntries,
  type StorageEntry,
} from "../../lib/data/local-data";
import { BackupVerification } from "../../components/BackupVerification";
import {
  loadBackupVerification,
  saveBackupVerification,
} from "../../lib/backup-verification";

/**
 * Build/network transparency page.
 *
 * Answers the first question in every testnet bug report — "is the network
 * down or is this build broken?" — with the active network, the Horizon
 * endpoint, the commit the site was built from, and a Horizon ping the user
 * can run themselves. Nothing here is secret.
 */

const BUILD_COMMIT = process.env.NEXT_PUBLIC_COMMIT_SHA ?? "local";

type CheckState = "idle" | "checking" | "ok" | "error";

function persistenceTone(p: StorageHealth["persistence"]): string {
  return p === "persisted"
    ? "text-success dark:text-success-dark"
    : p === "denied"
      ? "text-danger dark:text-danger-dark"
      : "text-dim dark:text-dim-dark";
}
function persistenceLabel(p: StorageHealth["persistence"]): string {
  return {
    persisted: "Persistent storage granted",
    "not-persisted": "Persistent storage not granted",
    denied: "Persistent storage denied",
    unsupported: "Persistent storage unsupported",
    unknown: "Persistence unknown",
  }[p];
}

// ---------------------------------------------------------------------------
// Local Data Panel
// ---------------------------------------------------------------------------

type ClearAllState = "idle" | "confirming" | "done";

function LocalDataPanel() {
  // null = unavailable, [] = empty, [...] = entries
  const [entries, setEntries] = useState<StorageEntry[] | null | undefined>(
    undefined // undefined = not yet loaded (SSR guard)
  );
  const [clearingKey, setClearingKey] = useState<string | null>(null);
  const [clearAllState, setClearAllState] = useState<ClearAllState>("idle");
  const [clearedCount, setClearedCount] = useState(0);

  const refresh = useCallback(() => {
    setEntries(listStorageEntries());
  }, []);

  // Load only on the client to avoid SSR mismatch.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from localStorage (external system) on mount
    refresh();
  }, [refresh]);

  // Not yet hydrated — render nothing to avoid a flicker/mismatch.
  if (entries === undefined) return null;

  // Storage unavailable (private mode / SSR fallthrough).
  if (entries === null) {
    return (
      <Card>
        <CardTitle>Local data</CardTitle>
        <p className="text-sm text-dim dark:text-dim-dark" role="status">
          Storage is unavailable in this browser context (private/incognito mode or
          content-blocking). No wallet data is stored here; preferences cannot be cleared.
        </p>
      </Card>
    );
  }

  const clearableEntries = entries.filter((e) => e.clearable);
  const storage = getStorage();

  const handleClearOne = (key: string) => {
    setClearingKey(key);
    clearEntry(key, storage);
    refresh();
    setClearingKey(null);
  };

  const handleClearAllConfirm = () => {
    const removed = clearAllNonSecretData(storage);
    setClearedCount(removed.length);
    setClearAllState("done");
    refresh();
  };

  return (
    <Card>
      <CardTitle>Local data</CardTitle>
      <p className="text-sm text-dim dark:text-dim-dark">
        Everything Nyx keeps in your browser&apos;s localStorage. Sizes are approximate
        (UTF-16 bytes). Values are never shown here.
      </p>

      {entries.length === 0 ? (
        <p className="mt-4 text-sm text-dim dark:text-dim-dark" role="status">
          Nothing is stored locally right now.
        </p>
      ) : (
        <ul
          aria-label="Stored entries"
          className="mt-4 divide-y divide-blush-100"
          role="list"
        >
          {entries.map((entry) => (
            <li
              key={entry.key}
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="break-all font-mono text-xs font-medium text-ink dark:text-ink-dark">
                  {entry.key}
                </p>
                {entry.isKeystore ? (
                  <p className="mt-0.5 text-xs text-dim dark:text-dim-dark">
                    {entry.purpose}{" "}
                    {entry.removalPath && (
                      <Link
                        href={entry.removalPath}
                        className="font-medium text-blush-500 hover:text-blush-600"
                      >
                        Go to wallet →
                      </Link>
                    )}
                  </p>
                ) : entry.purpose ? (
                  <p className="mt-0.5 text-xs text-dim dark:text-dim-dark">
                    {entry.purpose}
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs text-dim italic">
                    Unknown key — name and size only; value not shown.
                  </p>
                )}
                <p className="mt-0.5 text-xs text-dim dark:text-dim-dark">
                  {entry.sizeLabel}
                </p>
              </div>

              <div className="shrink-0">
                {entry.isKeystore ? (
                  <span
                    className="inline-block rounded-lg bg-blush-100 px-3 py-1.5 text-xs font-medium text-blush-500"
                    aria-label="Encrypted wallet — not clearable here"
                  >
                    Protected
                  </span>
                ) : (
                  <Button
                    variant="ghost"
                    className="text-xs"
                    aria-label={`Clear ${entry.key}`}
                    disabled={clearingKey === entry.key}
                    onClick={() => handleClearOne(entry.key)}
                  >
                    {clearingKey === entry.key ? "Clearing…" : "Clear"}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Clear-all action */}
      {clearableEntries.length > 0 && (
        <div className="mt-4 border-t border-blush-100 pt-4">
          {clearAllState === "idle" && (
            <Button
              variant="danger"
              onClick={() => setClearAllState("confirming")}
              aria-label="Clear all non-secret data"
            >
              Clear all non-secret data
            </Button>
          )}

          {clearAllState === "confirming" && (
            <div
              role="alertdialog"
              aria-modal="false"
              aria-label="Confirm clear all non-secret data"
              className="rounded-xl border border-danger bg-white p-4"
            >
              <p className="text-sm font-medium text-ink dark:text-ink-dark">
                Clear all non-secret data?
              </p>
              <p className="mt-1 text-xs text-dim dark:text-dim-dark">
                This will remove preferences, recent contract calls, and pending anchor
                sessions — but{" "}
                <strong className="font-semibold text-ink dark:text-ink-dark">
                  not your encrypted wallet
                </strong>
                . The wallet stays in its current lock state; nothing will log you out.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  variant="danger"
                  onClick={handleClearAllConfirm}
                  aria-label="Confirm: clear all non-secret data"
                >
                  Yes, clear non-secret data
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setClearAllState("idle")}
                  aria-label="Cancel clear"
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {clearAllState === "done" && (
            <p
              role="status"
              aria-live="polite"
              className="text-sm text-success dark:text-success-dark"
            >
              {clearedCount === 0
                ? "Nothing to clear — no non-secret data was stored."
                : `Cleared ${clearedCount} entr${clearedCount === 1 ? "y" : "ies"}. Your wallet is untouched.`}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

export default function StatusPage() {
  const {
    publicKey,
    accountLabel,
    setAccountLabel,
    clearAccountLabel,
    walletStatus,
    balances,
    reserve,
    notFunded,
    status,
    fetchedAt,
  } = useWallet();
  const [labelDraft, setLabelDraft] = useState(accountLabel ?? "");
  const [labelError, setLabelError] = useState<string | null>(null);
  const [backupVerified, setBackupVerified] = useState<boolean | null>(null);
  const [state, setState] = useState<CheckState>("idle");
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [storageHealth, setStorageHealth] = useState<StorageHealth | null>(null);
  const [requestingPersist, setRequestingPersist] = useState(false);
  const [persistNote, setPersistNote] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync local editor with wallet label from provider
    setLabelDraft(accountLabel ?? "");
  }, [accountLabel]);

  const refreshStorageHealth = useCallback(async () => {
    const next = await getStorageHealth();
    setStorageHealth((prev) => {
      // Preserve an explicit "denied" state from this session unless the
      // browser now reports persisted or unsupported.
      if (prev?.persistence === "denied" && next.persistence === "not-persisted") {
        return { ...next, persistence: "denied" };
      }
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const next = await getStorageHealth();
      if (cancelled) return;
      setStorageHealth((prev) => {
        if (prev?.persistence === "denied" && next.persistence === "not-persisted") {
          return { ...next, persistence: "denied" };
        }
        return next;
      });
    };
    void load();
    const handleStorageChange = () => {
      // Never read event.newValue / event.oldValue; only re-query browser storage metadata.
      void load();
    };
    window.addEventListener("storage", handleStorageChange);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", handleStorageChange);
    };
  }, []);

  const handleRequestPersistence = async () => {
    setRequestingPersist(true);
    setPersistNote(null);
    try {
      const outcome = await requestPersistentStorage();
      const updated = await getStorageHealth();
      setStorageHealth({
        ...updated,
        persistence: outcome === "denied" ? "denied" : updated.persistence,
      });
      if (outcome === "persisted") {
        setPersistNote(
          "Your browser granted persistent storage for this site. Still keep your secret-key backup safe — site data can always be cleared manually or by browser settings."
        );
      } else if (outcome === "denied") {
        setPersistNote(
          "The browser did not grant persistent storage. Bookmarking or installing this site can help in some browsers; always keep your secret-key backup."
        );
      } else if (outcome === "unsupported") {
        setPersistNote("This browser does not support requesting persistent storage.");
      } else {
        setPersistNote(
          "Could not determine persistence status (this is common in private browsing mode)."
        );
      }
    } finally {
      setRequestingPersist(false);
    }
  };
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [includePublicKey, setIncludePublicKey] = useState(false);
  const [environment, setEnvironment] = useState({
    userAgent: "",
    width: 0,
    height: 0,
    standalone: false,
    online: true,
  });
  const previewRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const updateEnvironment = () => {
      setEnvironment({
        userAgent: navigator.userAgent,
        width: window.innerWidth,
        height: window.innerHeight,
        standalone: window.matchMedia("(display-mode: standalone)").matches,
        online: navigator.onLine,
      });
    };
    updateEnvironment();
    window.addEventListener("resize", updateEnvironment);
    window.addEventListener("online", updateEnvironment);
    window.addEventListener("offline", updateEnvironment);
    return () => {
      window.removeEventListener("resize", updateEnvironment);
      window.removeEventListener("online", updateEnvironment);
      window.removeEventListener("offline", updateEnvironment);
    };
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from localStorage (external system)
    setBackupVerified(
      publicKey ? loadBackupVerification(publicKey)?.status === "verified" : null
    );
  }, [publicKey]);

  const checkHorizon = async () => {
    setState("checking");
    setDetail(null);
    setLatencyMs(null);
    const startedAt = performance.now();
    try {
      const response = await withTimeout(
        fetch(`${stellarConfig.horizonUrl}/`, {
          headers: { Accept: "application/json" },
        })
      );
      if (!response.ok) {
        throw new Error(`Horizon answered HTTP ${response.status}.`);
      }
      const body = (await response.json()) as { history_latest_ledger?: number };
      setState("ok");
      setLatencyMs(performance.now() - startedAt);
      setDetail(
        typeof body.history_latest_ledger === "number"
          ? `Reached Horizon at ledger ${body.history_latest_ledger}.`
          : "Reached Horizon."
      );
    } catch (e) {
      console.error(friendlyErrorMessage(e));
      setState("error");
      setLatencyMs(performance.now() - startedAt);
      setDetail(friendlyErrorMessage(e, "Could not reach Horizon."));
    }
  };

  const diagnostics = useMemo(
    () =>
      buildDiagnostics({
        buildCommit: BUILD_COMMIT,
        network: stellarConfig.name,
        horizonUrl: stellarConfig.horizonUrl,
        horizonPing: {
          status: state === "idle" ? "not-run" : state === "error" ? "failed" : state,
          latencyMs,
        },
        userAgent: environment.userAgent,
        viewport: { width: environment.width, height: environment.height },
        standalone: environment.standalone,
        online: environment.online,
        walletState:
          walletStatus === "locked"
            ? "locked"
            : walletStatus === "unlocked"
              ? "unlocked"
              : "no-wallet",
        includePublicKey,
        publicKey,
      }),
    [environment, includePublicKey, latencyMs, publicKey, state, walletStatus]
  );

  const copyDiagnostics = async () => {
    setCopyMessage(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable.");
      await navigator.clipboard.writeText(diagnostics);
      setCopyMessage("Diagnostics copied.");
    } catch {
      setCopyMessage("Clipboard unavailable. The preview is selected; copy it manually.");
      previewRef.current?.focus();
      previewRef.current?.select();
    }
  };

  const canExport =
    walletStatus === "unlocked" && publicKey !== null && status === "ready";

  const downloadSummary = () => {
    setExportError(null);
    if (!canExport || !publicKey) {
      setExportError("Unlock the wallet and wait for balances to load before exporting.");
      return;
    }
    try {
      const summary = buildAccountSummary({
        network: stellarConfig.name,
        publicKey,
        funded: !notFunded,
        balances,
        reserve,
        balancesAsOf: fetchedAt,
        buildCommit: BUILD_COMMIT,
      });
      const blob = new Blob([serializeAccountSummary(summary)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = accountSummaryFilename(stellarConfig.name, publicKey);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      // Recorded as "started", honestly: the browser may still cancel
      // the save, and Nyx cannot observe whether the file landed. The
      // entry carries no address, balance, or filename.
      recordSecurityEvent({ type: "account_summary_download_started" });
    } catch (e) {
      recordSecurityEvent({ type: "account_summary_download_failed" });
      setExportError(friendlyErrorMessage(e, "Could not build the account summary."));
    }
  };

  return (
    <div className="flex flex-col gap-[var(--nyx-list-gap)]">
      <DisplayPreferences />
      <Card>
        <CardTitle>Status</CardTitle>
        <p className="text-sm text-dim dark:text-dim-dark">
          What this build talks to. Useful when reporting a network problem: include the
          network and commit below.
        </p>
        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Network</dt>
            <dd className="font-medium text-ink dark:text-ink-dark">
              {stellarConfig.name}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Horizon</dt>
            <dd className="break-all font-mono text-xs text-ink dark:text-ink-dark">
              {stellarConfig.horizonUrl}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Network passphrase</dt>
            <dd className="break-all font-mono text-xs text-ink dark:text-ink-dark">
              {stellarConfig.networkPassphrase}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Explorer</dt>
            <dd className="break-all font-mono text-xs text-ink dark:text-ink-dark">
              {stellarConfig.explorerBaseUrl}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Build commit</dt>
            <dd className="font-mono text-xs text-ink dark:text-ink-dark">
              {BUILD_COMMIT}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Request timeout</dt>
            <dd className="font-mono text-xs text-ink dark:text-ink-dark">
              {Math.round(HORIZON_TIMEOUT_MS / 1000)}s
            </dd>
          </div>
        </dl>
      </Card>

      {publicKey && (
        <Card>
          <CardTitle>Account nickname</CardTitle>
          <p className="mb-3 text-sm text-dim dark:text-dim-dark">
            This nickname stays in this browser and is tied to this wallet. Your public
            address remains the account identity.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              try {
                setAccountLabel(labelDraft);
                setLabelError(null);
              } catch (error) {
                setLabelError(
                  error instanceof Error ? error.message : "Could not save nickname."
                );
              }
            }}
          >
            <Input
              label="Nickname"
              value={labelDraft}
              maxLength={32}
              onChange={(event) => setLabelDraft(event.target.value)}
              hint="Up to 32 characters. Stored only on this device."
              error={labelError ?? undefined}
            />
            <div className="mt-3 flex gap-2">
              <Button type="submit">Save nickname</Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  clearAccountLabel();
                  setLabelDraft("");
                  setLabelError(null);
                }}
              >
                Clear
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <CardTitle>Copy diagnostics</CardTitle>
        <p className="text-sm text-dim dark:text-dim-dark">
          Review this redacted bundle before sharing. It never includes secrets, keystore
          data, balances, or history. Your public key is excluded unless you opt in.
        </p>
        <label className="mt-3 flex items-center gap-2 text-sm text-ink dark:text-ink-dark">
          <input
            type="checkbox"
            checked={includePublicKey}
            onChange={(event) => setIncludePublicKey(event.target.checked)}
          />
          Include public key
        </label>
        <textarea
          ref={previewRef}
          aria-label="Diagnostics preview"
          className="mt-3 min-h-56 w-full rounded-md border border-line bg-surface p-3 font-mono text-xs text-ink dark:text-ink-dark"
          value={diagnostics}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
        />
        <div className="mt-3">
          <Button variant="secondary" onClick={() => void copyDiagnostics()}>
            Copy diagnostics
          </Button>
        </div>
        {copyMessage && (
          <p aria-live="polite" className="mt-3 text-sm text-dim dark:text-dim-dark">
            {copyMessage}
          </p>
        )}
      </Card>

      <Card>
        <CardTitle>Horizon reachability</CardTitle>
        <p className="text-sm text-dim dark:text-dim-dark">
          Makes one request to the Horizon endpoint above, from this browser.
        </p>
        <div className="mt-3">
          <Button variant="secondary" onClick={() => void checkHorizon()}>
            {state === "checking" ? "Checking…" : "Check Horizon"}
          </Button>
        </div>
        {detail && (
          <p
            aria-live="polite"
            className={`mt-3 text-sm ${
              state === "error"
                ? "text-danger dark:text-danger-dark"
                : "text-success dark:text-success-dark"
            }`}
          >
            {detail}
          </p>
        )}
      </Card>

      <Card>
        <CardTitle>Public account summary</CardTitle>
        <p className="text-sm text-dim dark:text-dim-dark">
          Download a JSON snapshot of your public address, balances, and trustlines. It
          contains no secret and is safe to share for support, but whoever receives it can
          see your balances.
        </p>
        <div className="mt-3">
          <Button variant="secondary" onClick={downloadSummary} disabled={!canExport}>
            Download account summary
          </Button>
        </div>
        {!canExport && (
          <p className="mt-3 text-sm text-dim dark:text-dim-dark">
            Unlock the wallet and wait for balances to load before exporting.
          </p>
        )}
        {exportError && (
          <p
            aria-live="polite"
            className="mt-3 text-sm text-danger dark:text-danger-dark"
          >
            {exportError}
          </p>
        )}
      </Card>

      <LocalDataPanel />

      <Card>
        <CardTitle>Browser storage health</CardTitle>
        <p className="text-sm text-dim dark:text-dim-dark">
          Your encrypted wallet lives in this browser&apos;s local storage. Browsers may
          evict non-persistent site data under storage pressure. This panel checks
          browser-level storage metadata only and never reads your keystore.
        </p>
        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Persistence</dt>
            <dd
              className={`font-medium ${
                storageHealth
                  ? persistenceTone(storageHealth.persistence)
                  : "text-dim dark:text-dim-dark"
              }`}
            >
              {storageHealth ? persistenceLabel(storageHealth.persistence) : "Checking…"}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Usage</dt>
            <dd
              className="font-mono text-xs text-ink dark:text-ink-dark"
              title={
                storageHealth?.quota.usageBytes !== null &&
                storageHealth?.quota.usageBytes !== undefined
                  ? formatExactBytes(storageHealth.quota.usageBytes)
                  : undefined
              }
            >
              {!storageHealth
                ? "Checking…"
                : storageHealth.quota.usageBytes !== null
                  ? formatBytes(storageHealth.quota.usageBytes)
                  : storageHealth.quota.status === "unsupported"
                    ? "Unsupported"
                    : "Unknown"}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-dim dark:text-dim-dark">Quota</dt>
            <dd
              className="font-mono text-xs text-ink dark:text-ink-dark"
              title={
                storageHealth?.quota.quotaBytes !== null &&
                storageHealth?.quota.quotaBytes !== undefined
                  ? formatExactBytes(storageHealth.quota.quotaBytes)
                  : undefined
              }
            >
              {!storageHealth
                ? "Checking…"
                : storageHealth.quota.quotaBytes !== null
                  ? (() => {
                      const pct = formatPercentUsed(
                        storageHealth.quota.usageBytes,
                        storageHealth.quota.quotaBytes
                      );
                      const base = formatBytes(storageHealth.quota.quotaBytes);
                      return pct ? `${base} (${pct} used)` : base;
                    })()
                  : storageHealth.quota.status === "unsupported"
                    ? "Unsupported"
                    : "Unknown"}
            </dd>
          </div>
        </dl>

        <div className="mt-4 flex flex-wrap gap-2">
          {storageHealth?.canRequestPersistence &&
            storageHealth.persistence !== "persisted" && (
              <Button
                variant="secondary"
                disabled={requestingPersist}
                onClick={() => void handleRequestPersistence()}
              >
                {requestingPersist ? "Requesting…" : "Request persistent storage"}
              </Button>
            )}
          <Button variant="secondary" onClick={() => void refreshStorageHealth()}>
            Refresh
          </Button>
        </div>

        {persistNote && (
          <p aria-live="polite" className="mt-3 text-sm text-dim dark:text-dim-dark">
            {persistNote}
          </p>
        )}

        <p className="mt-3 text-xs text-dim dark:text-dim-dark">
          Persistent storage asks the browser not to evict this site&apos;s data
          automatically, but it is not a guarantee — you or your browser can still clear
          site data at any time. Always keep your secret-key backup stored safely offline.
          Bookmarking or installing Nyx can help some browsers grant persistence.
        </p>
      </Card>
      <SecurityActivity />
      <div id="backup">
        <Card>
          <CardTitle>Backup verification</CardTitle>
          {walletStatus !== "unlocked" || !publicKey ? (
            <p className="text-sm text-dim">
              Unlock your wallet to check or verify your backup.
            </p>
          ) : backupVerified ? (
            <p className="text-sm text-success" aria-live="polite">
              Your backup is verified for this wallet. Keep it offline; Nyx will never ask
              for it.
            </p>
          ) : (
            <>
              <p className="mb-3 text-sm text-danger">
                This wallet&apos;s backup is not verified yet.
              </p>
              <BackupVerification
                mode="later"
                publicKey={publicKey}
                onVerified={() => {
                  saveBackupVerification("verified", publicKey);
                  setBackupVerified(true);
                }}
              />
            </>
          )}
        </Card>
      </div>

      <div className="text-center">
        <Link
          href="/"
          className="text-sm font-medium text-blush-500 hover:text-blush-600"
        >
          ← Back to the wallet
        </Link>
      </div>
    </div>
  );
}
