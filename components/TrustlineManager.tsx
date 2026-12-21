"use client";

import { useEffect, useMemo, useState } from "react";

import { AssetDetail } from "./AssetDetail";
import { Card, CardTitle } from "./ui/Card";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Badge } from "./ui/Badge";
import { useWallet } from "./WalletProvider";
import {
  buildAddTrustlineTransaction,
  buildRemoveTrustlineTransaction,
} from "../lib/stellar/trustlines";
import { isValidAssetCode, isValidIssuer } from "../lib/stellar/validation";
import {
  simulateTrustlinePreflight,
  type PreflightSeverity,
} from "../lib/stellar/trustline-preflight";
import {
  validateTrustlineLimit,
  trustlineLimitReviewCopy,
} from "../lib/stellar/trustline-limit";
import { friendlyErrorMessage } from "../lib/errors";
import type { Balance } from "../lib/stellar/account";
import { stellarConfig } from "../lib/stellar/config";
import { deriveAccountLifecycle, describeLifecycleError } from "../lib/stellar/lifecycle";
import { ESTIMATED_BASE_RESERVE_STROOPS } from "../lib/stellar/reserves";
import {
  assetMetadataKey,
  loadAssetMetadata,
  type AssetMetadata,
} from "../lib/stellar/asset-metadata";
import { trackSubmittedTransaction } from "../lib/history/tx-status";
import { TxStatusPanel } from "./TxStatusPanel";
import { AssetSearch } from "./AssetSearch";
import { TrustlineLimitsDashboard } from "./TrustlineLimitsDashboard";
import { AddressFingerprint } from "./AddressFingerprint";
import { PriceHistory } from "./PriceHistory";

/**
 * Async issuer-metadata enrichment (issue #45). Rendering never waits on
 * this: rows render bare (code+issuer) and gain issuer-declared
 * name/description/logo only when the stellar.toml lookup resolves.
 * Failures degrade to the bare row; expired-cache results arrive with
 * `stale` set and are labelled as such below.
 */
function useAssetMetadata(assets: { code: string; issuer: string }[]) {
  const [metadata, setMetadata] = useState<Map<string, AssetMetadata>>(new Map());
  const key = assets.map((a) => `${a.code}:${a.issuer}`).join(",");
  const [previousKey, setPreviousKey] = useState(key);
  if (previousKey !== key) {
    // Asset set changed: drop old enrichment rather than risk showing one
    // asset's metadata against another while the refetch is in flight.
    setPreviousKey(key);
    setMetadata(new Map());
  }
  useEffect(() => {
    if (key === "") return;
    let alive = true;
    const requested = key.split(",").map((pair) => {
      const [code, issuer] = pair.split(":");
      return { code, issuer };
    });
    loadAssetMetadata(requested)
      .then((loaded) => {
        if (alive) setMetadata(loaded);
      })
      .catch(() => undefined); // enrichment is optional; bare rows stand
    return () => {
      alive = false;
    };
  }, [key]);
  return metadata;
}

/**
 * Issuer-declared metadata for one row, as plain text only. The
 * code+issuer above it remains the asset's identity; this is labelled
 * unverified with its source domain, and stale cache is labelled stale.
 */
function AssetMetadataDetails({
  metadata,
  code,
}: {
  metadata?: AssetMetadata;
  code: string;
}) {
  const [failedImageSrc, setFailedImageSrc] = useState<string | null>(null);
  if (!metadata) return null;
  const showImage = metadata.imageUrl && failedImageSrc !== metadata.imageUrl;
  return (
    <div className="mt-1 flex items-start gap-2">
      {showImage && (
        // Plain <img>, not next/image: the URL is issuer-declared at
        // runtime (already validated HTTPS + same registrable domain in
        // lib/stellar/asset-metadata.ts), so it cannot be allowlisted in
        // next.config, and the optimizer must not proxy it.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={metadata.imageUrl}
          alt={`${metadata.name ?? code} logo (issuer-declared)`}
          width={32}
          height={32}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedImageSrc(metadata.imageUrl ?? null)}
          className="h-8 w-8 shrink-0 rounded object-contain"
        />
      )}
      <div className="min-w-0">
        {metadata.name && <p className="text-xs font-medium text-ink">{metadata.name}</p>}
        {metadata.description && (
          <p className="text-xs text-dim">{metadata.description}</p>
        )}
        {(metadata.organizationName || metadata.organizationDescription) && (
          <p className="text-xs text-dim">
            Organisation:{" "}
            {[metadata.organizationName, metadata.organizationDescription]
              .filter(Boolean)
              .join(" — ")}
          </p>
        )}
        <p className="text-xs text-dim">
          Issuer-declared via {metadata.homeDomain} — unverified
          {metadata.stale ? " · cached copy, refresh failed (stale)" : ""}
        </p>
      </div>
    </div>
  );
}

/**
 * Trustlines: list what the account trusts, add a trustline by asset code +
 * issuer, and remove one when its balance is zero.
 */
export function TrustlineManager() {
  const {
    publicKey,
    account,
    balances,
    reserve,
    notFunded,
    status,
    signAndSubmit,
    friendlyError,
    refresh,
    fetchedAt,
  } = useWallet();

  const [code, setCode] = useState("");
  const [issuer, setIssuer] = useState("");
  const [debouncedCode, setDebouncedCode] = useState("");
  const [debouncedIssuer, setDebouncedIssuer] = useState("");
  // Optional custom trustline limit. Empty means Unlimited (the default).
  // Custom limits are maintainer-gated, so the field is disabled below and
  // the builder still always uses the unlimited limit.
  const [limit, setLimit] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<"add" | string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [resultHash, setResultHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  // Merged-while-viewing detection for this view (see lifecycle.ts).
  const [wasFunded, setWasFunded] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState<Balance | null>(null);

  useEffect(() => {
    if (!notFunded && (account !== null || reserve !== null)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- recording observed funded state for merged detection
      setWasFunded(true);
    }
  }, [notFunded, account, reserve]);

  const assetMetadata = useAssetMetadata(
    balances
      .filter((b) => b.assetCode !== "native" && b.assetIssuer)
      .map((b) => ({ code: b.assetCode, issuer: b.assetIssuer! }))
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedCode(code);
      setDebouncedIssuer(issuer);
    }, 150);
    return () => clearTimeout(timer);
  }, [code, issuer]);

  // Live preflight panel uses debounced inputs and recomputes whenever
  // balances/reserve/fetchedAt refresh (no network calls).
  const preflight = useMemo(
    () =>
      simulateTrustlinePreflight({
        ownPublicKey: publicKey ?? "",
        balances,
        reserve,
        notFunded,
        assetCode: debouncedCode,
        assetIssuer: debouncedIssuer,
        fetchedAt,
      }),
    [publicKey, balances, reserve, notFunded, debouncedCode, debouncedIssuer, fetchedAt]
  );

  // Submit gating uses the immediate inputs so fast clicks after paste
  // cannot slip past a hard verdict during the debounce window.
  const submitPreflight = useMemo(
    () =>
      simulateTrustlinePreflight({
        ownPublicKey: publicKey ?? "",
        balances,
        reserve,
        notFunded,
        assetCode: code,
        assetIssuer: issuer,
        fetchedAt,
      }),
    [publicKey, balances, reserve, notFunded, code, issuer, fetchedAt]
  );

  if (!publicKey) return null; // pre-unlock render; the gate routes locked sessions away

  const issued = balances.filter((b) => b.assetCode !== "native");
  const showPreflight =
    notFunded || debouncedCode.trim() !== "" || debouncedIssuer.trim() !== "";

  const verdictBadgeTone = (
    severity: PreflightSeverity
  ): "danger" | "blush" | "success" | "neutral" => {
    if (severity === "block") return "danger";
    if (severity === "warning") return "blush";
    if (severity === "ok") return "success";
    return "neutral";
  };
  const lifecycleInput = {
    notFunded,
    accountKnown: account !== null || reserve !== null,
    previouslyFunded: wasFunded,
    balances,
    reserve,
    baseReserveStroops:
      reserve?.breakdown?.baseReserveStroops ?? ESTIMATED_BASE_RESERVE_STROOPS,
    baseReserveEstimated: reserve ? reserve.estimated : true,
    networkName: stellarConfig.name,
    friendbotAvailable: Boolean(stellarConfig.friendbotUrl),
  };
  const lifecycle = deriveAccountLifecycle(lifecycleInput);
  const addLifecycle = deriveAccountLifecycle({
    ...lifecycleInput,
    trustlineIntent: {
      kind: "add",
      assetCode: code.trim() || undefined,
      assetIssuer: issuer.trim() || undefined,
    },
  });
  const addBlocked = addLifecycle.state === "trustline-blocked";
  const errorOptions = {
    baseReserveXlm: lifecycle.baseReserve ?? undefined,
    minimumBalanceXlm: lifecycle.minimumBalance ?? undefined,
    estimatedReserve: lifecycle.estimatedReserve,
    networkName: stellarConfig.name,
  };

  const addTrustline = async () => {
    setError(null);
    setResult(null);
    const errs: Record<string, string> = {};
    if (!isValidAssetCode(code)) {
      errs.code = "Asset code must be 1-12 alphanumeric characters.";
    }
    if (!isValidIssuer(issuer)) {
      errs.issuer = "Issuer must be a valid Stellar account address (G…).";
    }
    // Asset code and issuer validation run before limit validation errors.
    if (Object.keys(errs).length === 0) {
      const limitError = validateTrustlineLimit(limit);
      if (limitError) errs.limit = limitError;
    }
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;
    if (!account) {
      setError(`${lifecycle.headline}. ${lifecycle.action}`);
      return;
    }
    if (!submitPreflight.canSubmit) return;

    setPending("add");
    try {
      const tx = buildAddTrustlineTransaction({
        source: publicKey,
        sequence: account.sequence,
        assetCode: code,
        assetIssuer: issuer,
      });
      const hash = await signAndSubmit(tx);
      recordTrustlineTx(hash, publicKey, "trustline-add", code, issuer);
      setResultHash(hash);
      setResult(`Trustline added. Tx: ${hash.slice(0, 16)}…`);
      setCode("");
      setIssuer("");
      setLimit("");
      await refresh();
    } catch (e) {
      console.error(friendlyErrorMessage(e));
      setError(
        describeLifecycleError(e, { ...errorOptions, context: "add-trustline" }) ??
          friendlyError(e)
      );
    } finally {
      setPending(null);
    }
  };

  const removeTrustline = async (assetCode: string, assetIssuer: string) => {
    if (!account || !publicKey) return;
    setError(null);
    setResult(null);
    setPending(assetIssuer);
    try {
      const tx = buildRemoveTrustlineTransaction({
        source: publicKey,
        sequence: account.sequence,
        assetCode,
        assetIssuer,
        balance: issued.find((b) => b.assetIssuer === assetIssuer)?.total ?? "0",
      });
      const hash = await signAndSubmit(tx);
      recordTrustlineTx(hash, publicKey, "trustline-remove", assetCode, assetIssuer);
      setResultHash(hash);
      setResult(`Trustline removed. Tx: ${hash.slice(0, 16)}…`);
      setConfirmRemove(null);
      await refresh();
    } catch (e) {
      console.error(friendlyErrorMessage(e));
      setError(
        describeLifecycleError(e, { ...errorOptions, context: "remove-trustline" }) ??
          friendlyError(e)
      );
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {(notFunded ||
        lifecycle.state === "funded-below-reserve" ||
        lifecycle.exactlyAtReserve) && (
        <Card>
          <div role={lifecycle.tone === "danger" ? "alert" : "status"}>
            <p className="text-sm font-medium text-ink">{lifecycle.headline}</p>
            <p className="mt-1 text-sm text-dim">{lifecycle.description}</p>
            <p className="mt-1 text-sm text-dim">{lifecycle.action}</p>
            {notFunded && (
              <button
                type="button"
                disabled={status === "loading"}
                onClick={() => void refresh()}
                className="mt-2 text-sm font-medium text-blush-500 hover:text-blush-600 disabled:opacity-50"
              >
                Refresh
              </button>
            )}
          </div>
        </Card>
      )}
      <Card>
        <CardTitle>Existing trustlines</CardTitle>
        {status === "loading" && <p className="mb-2 text-xs text-dim">Refreshing…</p>}
        {issued.length === 0 ? (
          <p className="text-sm text-dim">This account trusts no custom assets yet.</p>
        ) : (
          <ul className="divide-y divide-blush-200">
            {issued.map((b) => {
              const blocked = lifecycle.blockedTrustlineRemovals.find(
                (entry) =>
                  entry.assetCode === b.assetCode && entry.assetIssuer === b.assetIssuer
              );
              const zero = !blocked;
              return (
                <li
                  key={b.assetIssuer}
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{b.assetCode}</p>
                    {b.assetIssuer && (
                      <AddressFingerprint
                        address={b.assetIssuer}
                        compact
                        className="max-w-[13rem]"
                      />
                    )}
                    <AssetMetadataDetails
                      code={b.assetCode}
                      metadata={
                        b.assetIssuer
                          ? assetMetadata.get(
                              assetMetadataKey(b.assetCode, b.assetIssuer)
                            )
                          : undefined
                      }
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm text-ink">{b.total}</span>
                    <Button
                      variant="ghost"
                      className="min-h-[var(--nyx-control-min-height)]"
                      onClick={() => setSelectedAsset(b)}
                      aria-label={`View ${b.assetCode} asset details`}
                    >
                      Details
                    </Button>
                    {zero ? (
                      confirmRemove === b.assetIssuer ? (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-danger">Remove for good?</span>
                          <Button
                            variant="danger"
                            onClick={() =>
                              void removeTrustline(b.assetCode, b.assetIssuer!)
                            }
                            disabled={pending !== null}
                          >
                            {pending === b.assetIssuer ? "Removing…" : "Confirm"}
                          </Button>
                          <Button variant="ghost" onClick={() => setConfirmRemove(null)}>
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="secondary"
                          onClick={() => setConfirmRemove(b.assetIssuer!)}
                          disabled={pending !== null}
                        >
                          Remove
                        </Button>
                      )
                    ) : (
                      <span title={blocked?.reason}>
                        <Badge tone="neutral">
                          {Number(b.total) > 0
                            ? `balance ${b.total} — clear it to remove`
                            : "open offers — cancel to remove"}
                        </Badge>
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs text-dim">
          Each trustline reserves {lifecycle.baseReserve} XLM
          {lifecycle.estimatedReserve ? " (estimated)" : ""} until it is removed. Removal
          is only possible at zero balance with no open-offer commitments.
          {lifecycle.minimumBalance
            ? ` Current minimum balance: ${lifecycle.minimumBalance} XLM${
                lifecycle.estimatedReserve ? " (estimated)" : ""
              }.`
            : ""}
        </p>
      </Card>

      {account && <TrustlineLimitsDashboard account={account} fetchedAt={fetchedAt} />}

      {issued.length > 0 && (
        <PriceHistory
          assets={issued
            .filter((b) => b.assetIssuer)
            .map((b) => ({ assetCode: b.assetCode, assetIssuer: b.assetIssuer! }))}
        />
      )}

      <AssetSearch
        onSelect={(selectedCode, selectedIssuer) => {
          setCode(selectedCode);
          setIssuer(selectedIssuer);
          setFieldErrors({});
        }}
        // Existing trustlines are "already trusted", NOT user pins:
        // passing them as pinned would label them "Pinned by you" and
        // suppress the copycat warning for exactly the issuers the user
        // most needs to re-check.
        trustedIssuers={issued.map((b) => b.assetIssuer).filter(Boolean) as string[]}
      />

      {selectedAsset && selectedAsset.assetIssuer && (
        <AssetDetail
          assetCode={selectedAsset.assetCode}
          assetIssuer={selectedAsset.assetIssuer}
          balance={selectedAsset.total}
          limit={selectedAsset.limit}
          onClose={() => setSelectedAsset(null)}
        />
      )}

      <Card>
        <CardTitle>Add a trustline</CardTitle>
        <div className="flex flex-col gap-4">
          <Input
            label="Asset code"
            placeholder="USDC"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            error={fieldErrors.code}
          />
          <Input
            label="Issuer address"
            placeholder="G…"
            value={issuer}
            onChange={(e) => setIssuer(e.target.value)}
            error={fieldErrors.issuer}
            hint="The account that issued the asset. Verify it with the issuer's docs."
          />
          <Input
            label="Trustline limit (optional)"
            placeholder="Unlimited"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            error={fieldErrors.limit}
            disabled
            hint="Disabled: custom limits are not wired yet (maintainer-gated, follow-up issue 204). This build always creates an unlimited trustline."
          />
          <p className="text-xs text-dim">Review: {trustlineLimitReviewCopy(limit)}</p>
          {showPreflight && (
            <div
              data-testid="trustline-preflight"
              className="rounded-lg border border-blush-200 bg-blush-50/40 p-3.5 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-ink">{preflight.title}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {preflight.isStale && <Badge tone="blush">Stale data</Badge>}
                  {preflight.math?.feeEstimated && (
                    <Badge tone="neutral">Fee estimated</Badge>
                  )}
                  <Badge tone={verdictBadgeTone(preflight.severity)}>
                    {preflight.verdict === "ok"
                      ? "Ready"
                      : preflight.severity === "block"
                        ? "Blocked"
                        : preflight.severity === "warning"
                          ? "Warning"
                          : "Preflight"}
                  </Badge>
                </div>
              </div>
              <p className="mt-1.5 text-xs text-dim">{preflight.message}</p>

              {preflight.math && (
                <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-blush-200/70 pt-2 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-dim">Spendable now</dt>
                    <dd className="font-mono text-ink">
                      {preflight.math.spendableBeforeXlm} XLM
                    </dd>
                  </div>
                  <div>
                    <dt className="text-dim">
                      Reserve + fee{preflight.math.feeEstimated ? " (est.)" : ""}
                    </dt>
                    <dd className="font-mono text-ink">
                      {preflight.math.totalRequiredXlm} XLM
                    </dd>
                  </div>
                  <div>
                    <dt className="text-dim">
                      {preflight.math.spendableAfterXlm !== null
                        ? "Spendable after"
                        : "Shortfall"}
                    </dt>
                    <dd
                      className={`font-mono ${
                        preflight.math.spendableAfterXlm !== null
                          ? "text-ink"
                          : "text-danger"
                      }`}
                    >
                      {preflight.math.spendableAfterXlm !== null
                        ? `${preflight.math.spendableAfterXlm} XLM`
                        : `${preflight.math.shortfallXlm} XLM`}
                    </dd>
                  </div>
                </dl>
              )}

              {preflight.warnings.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-dim">
                  {preflight.warnings.map((w) => (
                    <li key={w.code}>• {w.message}</li>
                  ))}
                </ul>
              )}

              <p className="mt-2 text-xs text-dim">{preflight.refundCopy}</p>
            </div>
          )}

          {addBlocked && !notFunded && (
            <div
              className="rounded-xl border border-blush-200 bg-blush-50 px-3 py-2"
              role="status"
            >
              <p className="text-sm font-medium text-ink">{addLifecycle.headline}</p>
              <p className="mt-1 text-sm text-dim">{addLifecycle.description}</p>
              <p className="mt-1 text-sm text-dim">{addLifecycle.action}</p>
            </div>
          )}
          {result && <p className="text-sm text-success">{result}</p>}
          {resultHash && <TxStatusPanel hash={resultHash} />}
          {error && <p className="text-sm text-danger">{error}</p>}
          <div>
            <Button
              onClick={() => void addTrustline()}
              disabled={
                pending !== null ||
                status === "loading" ||
                !submitPreflight.canSubmit ||
                notFunded ||
                // Estimated reserve figures warn but do not hard-block:
                // the network is the arbiter if the estimate is stale.
                (addBlocked && !lifecycle.estimatedReserve)
              }
            >
              {pending === "add" ? "Signing and submitting…" : "Add trustline"}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

/** Record a submitted trustline transaction for status tracking (#74). */
function recordTrustlineTx(
  hash: string,
  account: string,
  type: "trustline-add" | "trustline-remove",
  assetCode: string,
  counterparty: string
): void {
  trackSubmittedTransaction({
    hash,
    account,
    submittedAt: Date.now(),
    type,
    assetCode,
    counterparty,
  });
}
