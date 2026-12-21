"use client";

import { useEffect, useRef, useState } from "react";

import { Card, CardTitle } from "./ui/Card";
import { Badge } from "./ui/Badge";
import { ExternalLink } from "./ui/ExternalLink";
import { AssetDetail } from "./AssetDetail";
import { useWallet } from "./WalletProvider";
import {
  compareAmounts,
  stroopsToAmount,
  subtractAmounts,
} from "../lib/stellar/validation";
import { friendbotAccountUrl, stellarConfig } from "../lib/stellar/config";
import type { Balance } from "../lib/stellar/account";
import { MIN_REFRESH_INTERVAL_MS } from "../lib/stellar/client";
import {
  confirmFriendbotFunding,
  FRIENDBOT_MESSAGES,
  requestFriendbotFunding,
  type FriendbotOutcome,
} from "../lib/stellar/friendbot";
import { deriveAccountLifecycle } from "../lib/stellar/lifecycle";
import { ESTIMATED_BASE_RESERVE_STROOPS } from "../lib/stellar/reserves";
import {
  assetMetadataKey,
  loadAssetMetadata,
  type AssetMetadata,
} from "../lib/stellar/asset-metadata";

type FundingState = "idle" | "requesting" | "confirming" | "funded" | "failed";

/** Confirming polls, one per minimum refresh interval, then stops. */
const MAX_CONFIRM_POLLS = 6;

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
        {metadata.name && <p className="text-xs font-medium text-ink dark:text-ink-dark">{metadata.name}</p>}
        {metadata.description && (
          <p className="text-xs text-dim dark:text-dim-dark">{metadata.description}</p>
        )}
        {(metadata.organizationName || metadata.organizationDescription) && (
          <p className="text-xs text-dim dark:text-dim-dark">
            Organisation:{" "}
            {[metadata.organizationName, metadata.organizationDescription]
              .filter(Boolean)
              .join(" — ")}
          </p>
        )}
        <p className="text-xs text-dim dark:text-dim-dark">
          Issuer-declared via {metadata.homeDomain} — unverified
          {metadata.stale ? " · cached copy, refresh failed (stale)" : ""}
        </p>
      </div>
    </div>
  );
}

/**
 * Balances dashboard card: XLM and issued assets, with the reserved XLM
 * explained so users know why spendable is lower than total.
 */
export function BalanceList({
  previouslyFunded: previouslyFundedProp,
}: {
  /** Dashboard-coordinated "was funded this view" (merged detection). */
  previouslyFunded?: boolean;
} = {}) {
  const {
    balances,
    reserve,
    notFunded,
    publicKey,
    status,
    error,
    refresh,
    walletStatus,
    watcherNotice,
  } = useWallet();
  const [funding, setFunding] = useState<FundingState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  // Merged-while-viewing: Horizon 404 alone cannot distinguish a merge
  // from a never-funded account, so remember (this unlocked view only)
  // that the account was funded. Reset on lock below.
  const [wasFunded, setWasFunded] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState<Balance | null>(null);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const runRef = useRef(0);
  const notFundedRef = useRef(notFunded);

  // Polling stops on unmount and on lock: both flip this off, and every
  // wait below checks it before refreshing again.
  useEffect(() => {
    notFundedRef.current = notFunded;
    if (!notFunded && (reserve !== null || balances.length > 0)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- recording observed funded state for merged detection
      setWasFunded(true);
    }
  }, [notFunded, reserve, balances.length]);

  useEffect(() => {
    aliveRef.current = walletStatus === "unlocked";
    if (walletStatus !== "unlocked") {
      // Lock resets the funding flow, so unlocking again starts clean
      // instead of showing a stale waiting or failed state. Bumping the
      // run number also stops any request still in flight from writing
      // its result into the next session.
      runRef.current++;
      busyRef.current = false;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset on lock, an external session change
      setFunding("idle");
      setMessage(null);
      setWasFunded(false);
    }
    return () => {
      aliveRef.current = false;
    };
  }, [walletStatus]);

  async function confirmFunded(run: number) {
    setFunding("confirming");
    const funded = await confirmFriendbotFunding({
      refresh,
      isFunded: () => !notFundedRef.current,
      isHidden: () => typeof document !== "undefined" && document.hidden,
      isActive: () => aliveRef.current && runRef.current === run,
      wait: () => new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_INTERVAL_MS)),
      maxPolls: MAX_CONFIRM_POLLS,
    });
    if (!aliveRef.current || runRef.current !== run) return;
    if (funded) {
      setFunding("funded");
    } else {
      setFunding("failed");
      setMessage(
        "Friendbot answered, but the balance has not shown up yet. " +
          "Horizon can lag a little. Wait, then try again."
      );
    }
  }

  async function fund() {
    if (!publicKey || busyRef.current) return; // double-click guard
    busyRef.current = true;
    const run = ++runRef.current;
    setFunding("requesting");
    setMessage(null);
    try {
      const outcome: FriendbotOutcome = await requestFriendbotFunding(publicKey);
      if (!aliveRef.current || runRef.current !== run) return;
      setMessage(FRIENDBOT_MESSAGES[outcome]);
      if (outcome === "funded" || outcome === "already-funded") {
        await confirmFunded(run);
      } else {
        setFunding("failed");
      }
    } finally {
      if (runRef.current === run) busyRef.current = false;
    }
  }

  const assetMetadata = useAssetMetadata(
    balances
      .filter((b) => b.assetCode !== "native" && b.assetIssuer)
      .map((b) => ({ code: b.assetCode, issuer: b.assetIssuer! }))
  );

  const lifecycle = deriveAccountLifecycle({
    notFunded,
    accountKnown: reserve !== null || balances.length > 0,
    previouslyFunded: previouslyFundedProp ?? wasFunded,
    balances,
    reserve,
    // Unfunded accounts have no reserve breakdown yet; the labelled
    // estimated fallback from reserves.ts is the only figure shown.
    baseReserveStroops:
      reserve?.breakdown?.baseReserveStroops ?? ESTIMATED_BASE_RESERVE_STROOPS,
    baseReserveEstimated: reserve ? reserve.estimated : true,
    networkName: stellarConfig.name,
    friendbotAvailable: Boolean(stellarConfig.friendbotUrl),
  });

  if (notFunded && publicKey) {
    const busy = funding === "requesting" || funding === "confirming";
    const merged = lifecycle.state === "merged-closed";
    return (
      <Card>
        <CardTitle>Balance</CardTitle>
        {watcherNotice && (
          <p className="mb-2 text-xs text-dim dark:text-dim-dark" role="status">{watcherNotice}</p>
        )}
        <p className="text-sm font-medium text-ink dark:text-ink-dark">{lifecycle.headline}</p>
        <p className="mt-1 text-sm text-dim dark:text-dim-dark" role={merged ? "alert" : "status"}>
          {lifecycle.description}
        </p>
        {friendbotAccountUrl(publicKey) && (
          <ExternalLink
            className="mt-3 inline-block text-sm font-medium text-blush-500 hover:text-blush-600"
            href={friendbotAccountUrl(publicKey)!}
          >
            Fund this account with Friendbot →
          </ExternalLink>
        )}
        <p className="mt-2 text-sm text-dim dark:text-dim-dark">{lifecycle.action}</p>
        {lifecycle.minimumStartingBalance && (
          <p className="mt-2 text-xs text-dim dark:text-dim-dark">
            Minimum starting balance: {lifecycle.minimumStartingBalance} XLM (2 ×{" "}
            {lifecycle.baseReserve} XLM base reserve
            {lifecycle.estimatedReserve ? ", estimated" : ""}).
          </p>
        )}
        <p className="mt-3 break-all font-mono text-xs text-ink dark:text-ink-dark">{publicKey}</p>
        <p className="mt-1 text-xs text-dim dark:text-dim-dark">
          This public address is safe to share; the QR code for it is on the Receive
          screen. Never share your secret key or seed phrase.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <button
            type="button"
            disabled={busy || status === "loading"}
            onClick={() => void refresh()}
            className="inline-flex min-h-[var(--nyx-control-min-height)] items-center text-sm font-medium text-blush-700 underline underline-offset-2 hover:text-blush-600 disabled:opacity-50"
          >
            Refresh
          </button>
          {stellarConfig.friendbotUrl && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void fund()}
              className="inline-flex min-h-[var(--nyx-control-min-height)] items-center text-sm font-medium text-blush-700 underline underline-offset-2 hover:text-blush-600 disabled:opacity-50"
            >
              {funding === "requesting"
                ? "Asking Friendbot…"
                : funding === "confirming"
                  ? "Waiting for your balance…"
                  : funding === "failed"
                    ? "Try Friendbot again"
                    : merged
                      ? "Fund this address again with Friendbot"
                      : "Fund this account with Friendbot"}
            </button>
          )}
        </div>
        {stellarConfig.friendbotUrl && (
          <p className="mt-2 text-xs text-dim dark:text-dim-dark">
            Friendbot is testnet-only play money with no real value. It never appears on
            mainnet.
            {merged
              ? " Only fund again after refreshing — if the account was merged, this creates a fresh account without the old trustlines."
              : ""}
          </p>
        )}
        {message && (
          <p className="mt-2 text-sm text-dim dark:text-dim-dark" role="status">
            {message}
          </p>
        )}
      </Card>
    );
  }

  const breakdown = reserve?.breakdown;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <CardTitle>Balance</CardTitle>
        {watcherNotice && (
          <p className="mb-2 text-xs text-dim dark:text-dim-dark" role="status">{watcherNotice}</p>
        )}
        {status === "loading" && balances.length > 0 && (
          <span role="status" aria-live="polite" className="text-xs text-dim dark:text-dim-dark">
            Refreshing…
          </span>
        )}
      </div>
      {status === "error" && error && (
        <p className="mb-3 text-sm text-danger dark:text-danger-dark" role="alert">
          Could not load balances: {error}
        </p>
      )}
      {(lifecycle.state === "funded-below-reserve" || lifecycle.exactlyAtReserve) &&
        status !== "error" && (
          <div
            className="mb-3 rounded-xl border border-blush-200 bg-blush-50 dark:border-blush-800 dark:bg-blush-900 px-3 py-2"
            role={lifecycle.state === "funded-below-reserve" ? "alert" : "status"}
          >
            <p className="text-sm font-medium text-ink dark:text-ink-dark">{lifecycle.headline}</p>
            <p className="mt-1 text-sm text-dim dark:text-dim-dark">{lifecycle.description}</p>
            <p className="mt-1 text-sm text-dim dark:text-dim-dark">{lifecycle.action}</p>
          </div>
        )}
      {status === "loading" && balances.length === 0 ? (
        <p className="text-sm text-dim dark:text-dim-dark" role="status">
          Loading balances…
        </p>
      ) : balances.length === 0 && status !== "error" ? (
        <p className="text-sm text-dim dark:text-dim-dark">No assets yet.</p>
      ) : (
        <ul className="divide-y divide-blush-200 dark:divide-blush-800">
          {balances.map((b) => {
            const isXlm = b.assetCode === "native";
            const available = b.available ?? b.total;
            const availablePositive = compareAmounts(available, "0") > 0;
            const assetBreakdown = breakdown?.assets.find(
              (a) =>
                a.assetCode === b.assetCode &&
                (a.assetIssuer ?? undefined) === b.assetIssuer
            );
            return (
              <li key={`${b.assetCode}-${b.assetIssuer ?? "xlm"}`} className="py-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-ink dark:text-ink-dark">
                      {isXlm ? "XLM" : b.assetCode}
                    </span>
                    {!isXlm && (
                      <Badge tone="neutral">{b.assetIssuer?.slice(0, 8)}…</Badge>
                    )}
                  </div>
                  <div className="min-w-0 text-right">
                    <p
                      className={`text-sm font-medium ${availablePositive ? "text-ink dark:text-ink-dark" : "text-dim dark:text-dim-dark"}`}
                    >
                      {available} {isXlm ? "XLM" : b.assetCode} available
                    </p>
                    <p className="text-xs text-dim dark:text-dim-dark">of {b.total} total</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedAsset(b)}
                    className="inline-flex min-h-[var(--nyx-control-min-height)] items-center text-xs font-medium text-blush-600 hover:text-blush-700"
                    aria-label={`View ${isXlm ? "XLM" : b.assetCode} asset details`}
                  >
                    Details
                  </button>
                </div>
                {!isXlm && (
                  <AssetMetadataDetails
                    code={b.assetCode}
                    metadata={
                      b.assetIssuer
                        ? assetMetadata.get(assetMetadataKey(b.assetCode, b.assetIssuer))
                        : undefined
                    }
                  />
                )}
                {assetBreakdown && (
                  <details className="mt-1">
                    <summary className="cursor-pointer py-1 text-xs font-medium text-blush-700 underline underline-offset-2">
                      Why isn&apos;t it all available?
                    </summary>
                    <dl className="mt-2 space-y-1 text-xs text-dim dark:text-dim-dark">
                      <div className="flex justify-between">
                        <dt>Total</dt>
                        <dd>{assetBreakdown.total}</dd>
                      </div>
                      {isXlm && breakdown && (
                        <>
                          <div className="flex justify-between">
                            <dt>
                              Account reserve (2 × {breakdown.baseReserve} XLM
                              {breakdown.estimated ? ", estimated" : ""})
                            </dt>
                            <dd>−{stroopsToAmount(breakdown.accountComponentStroops)}</dd>
                          </div>
                          <div className="flex justify-between">
                            <dt>
                              Sub-entry reserves ({breakdown.subentryCount}:{" "}
                              {breakdown.composition.trustlines} trustlines
                              {breakdown.composition.poolShareTrustlines > 0
                                ? `, ${breakdown.composition.poolShareTrustlines} pool-share`
                                : ""}
                              {breakdown.composition.offers !== null
                                ? `, ${breakdown.composition.offers} offers`
                                : ""}
                              {breakdown.composition.extraSigners > 0
                                ? `, ${breakdown.composition.extraSigners} extra signers`
                                : ""}
                              {breakdown.composition.dataEntries > 0
                                ? `, ${breakdown.composition.dataEntries} data entries`
                                : ""}
                              )
                            </dt>
                            <dd>
                              −{stroopsToAmount(breakdown.subentryComponentStroops)}
                            </dd>
                          </div>
                          {breakdown.hasSponsorship && (
                            <div className="flex justify-between">
                              <dt>
                                Sponsorship ({breakdown.numSponsoring} sponsoring,{" "}
                                {breakdown.numSponsored} sponsored)
                              </dt>
                              <dd>included above</dd>
                            </div>
                          )}
                        </>
                      )}
                      <div className="flex justify-between">
                        <dt>Committed to open offers (selling liabilities)</dt>
                        <dd>−{assetBreakdown.sellingLiabilities}</dd>
                      </div>
                      <div className="flex justify-between font-medium text-ink dark:text-ink-dark">
                        <dt>Available to send</dt>
                        <dd>{assetBreakdown.available}</dd>
                      </div>
                      {assetBreakdown.shortfallStroops > 0n && (
                        <p className="text-danger dark:text-danger-dark" role="alert">
                          Reserves and offer commitments exceed this balance by{" "}
                          {assetBreakdown.shortfall}, so nothing is available to send
                          until offers are cancelled or the account is funded.
                        </p>
                      )}
                      {isXlm && breakdown?.estimated && (
                        <p>
                          Estimated: the live base reserve could not be read from Horizon,
                          so {breakdown.baseReserve} XLM per entry is assumed.
                        </p>
                      )}
                    </dl>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {reserve && (
        <p className="mt-3 text-xs text-dim dark:text-dim-dark">
          Minimum balance: {reserve.totalReserved} XLM ({reserve.baseReserveXlm} account +{" "}
          {reserve.perEntryReserveXlm} XLM per sub-entry × {reserve.subentryCount}
          {reserve.estimated ? ", estimated" : ""}). Reserved XLM can&apos;t be sent but
          is returned when you remove trustlines or offers.
        </p>
      )}
      {selectedAsset && (
        <AssetDetail
          assetCode={
            selectedAsset.assetCode === "native" ? "XLM" : selectedAsset.assetCode
          }
          assetIssuer={selectedAsset.assetIssuer}
          balance={selectedAsset.total}
          limit={selectedAsset.limit}
          onClose={() => setSelectedAsset(null)}
        />
      )}
    </Card>
  );
}
