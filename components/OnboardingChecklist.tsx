"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Card, CardTitle } from "./ui/Card";
import { useWallet } from "./WalletProvider";
import { stellarConfig } from "../lib/stellar/config";
import { fetchHistoryPage, type HistoryEntry } from "../lib/stellar/payments";
import { friendlyErrorMessage } from "../lib/errors";

// ---------------------------------------------------------------------------
// Step derivation — pure, exported for unit tests
// ---------------------------------------------------------------------------

/**
 * The three onboarding steps Nyx guides a new user through.
 *
 * Completion is derived from real account/chain state, never self-reported.
 * When a step's data is still loading the status is "unknown" so an
 * in-progress fetch never reads as "done".
 */
export interface OnboardingSteps {
  /** Account has an on-chain record (funded via Friendbot or a transfer). */
  funded: "done" | "pending" | "unknown";
  /**
   * Account holds at least one non-XLM asset trustline.
   * "unknown" while balances are loading.
   */
  hasTrustline: "done" | "pending" | "unknown";
  /**
   * Account has at least one genuine sent or received payment in its history,
   * excluding auto-funding entries (e.g. Friendbot's create_account op
   * companion payment). "unknown" while the history fetch is in flight or if
   * it errored — a failed fetch must never read as "done" or "pending".
   */
  hasPayment: "done" | "pending" | "unknown";
}

export interface DeriveStepsInput {
  /** Whether the account has no on-chain record yet. */
  notFunded: boolean;
  /** Account-data load status from WalletProvider. */
  accountStatus: "loading" | "ready" | "error";
  /** Balances array from WalletProvider. Empty while loading. */
  balances: Array<{ assetCode: string }>;
  /** History-fetch result for the checklist's own one-time query. */
  historyStatus: "loading" | "empty" | "has-entries" | "error";
}

/**
 * Returns true when a history entry counts as a genuine user-initiated
 * payment for the purposes of step 3.
 *
 * Friendbot on testnet issues a `create_account` operation (filtered out by
 * `fetchHistoryPage` already) but sometimes accompanies it with a small XLM
 * `payment` from its own well-known account. We exclude entries whose
 * counterparty is the testnet Friendbot address so a fresh funding event
 * does not tick off "Make your first payment" before the user has done
 * anything intentional. All sent payments and received payments from any
 * other counterparty count.
 */
export function isGenuinePayment(
  entry: Pick<HistoryEntry, "direction" | "counterparty">
): boolean {
  // Friendbot's well-known testnet account address.
  const FRIENDBOT_ADDRESS = "GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR";
  if (entry.direction === "received" && entry.counterparty === FRIENDBOT_ADDRESS) {
    return false;
  }
  return true;
}

/**
 * Derive the three onboarding step states from account + history data.
 *
 * Rules:
 * - "unknown" while the relevant data is still loading or errored — a failed
 *   fetch must never read as done.
 * - "done" only when the evidence is unambiguous (funded, non-native balance
 *   present, or at least one genuine payment exists).
 * - "pending" otherwise (data loaded, condition not yet met).
 */
export function deriveOnboardingSteps({
  notFunded,
  accountStatus,
  balances,
  historyStatus,
}: DeriveStepsInput): OnboardingSteps {
  // --- Step 1: funded ---
  const funded: OnboardingSteps["funded"] =
    accountStatus === "loading" || accountStatus === "error"
      ? "unknown"
      : notFunded
        ? "pending"
        : "done";

  // --- Step 2: has trustline ---
  const hasTrustline: OnboardingSteps["hasTrustline"] =
    accountStatus === "loading" || accountStatus === "error"
      ? "unknown"
      : // A trustline only makes sense on a funded account.
        notFunded || !balances.some((b) => b.assetCode !== "native")
        ? "pending"
        : "done";

  // --- Step 3: has genuine payment ---
  const hasPayment: OnboardingSteps["hasPayment"] =
    historyStatus === "loading" || historyStatus === "error"
      ? "unknown"
      : historyStatus === "has-entries"
        ? "done"
        : "pending";

  return { funded, hasTrustline, hasPayment };
}

/**
 * Returns true when every step is "done". Used to auto-hide the checklist
 * once all onboarding actions have been completed.
 */
export function allStepsDone(steps: OnboardingSteps): boolean {
  return (
    steps.funded === "done" &&
    steps.hasTrustline === "done" &&
    steps.hasPayment === "done"
  );
}

// ---------------------------------------------------------------------------
// Persistence helpers — dismiss state in localStorage
// ---------------------------------------------------------------------------

/** Versioned localStorage key so a schema change resets the stored state. */
const DISMISS_KEY = "nyx.onboarding.v1.dismissed";

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === "true";
  } catch {
    // localStorage unavailable (SSR, private browsing restrictions) —
    // show the checklist rather than hiding it silently.
    return false;
  }
}

function writeDismissed(value: boolean): void {
  try {
    if (value) {
      localStorage.setItem(DISMISS_KEY, "true");
    } else {
      localStorage.removeItem(DISMISS_KEY);
    }
  } catch {
    // Best-effort; if we cannot persist, the checklist just reappears on
    // next reload, which is acceptable.
  }
}

// ---------------------------------------------------------------------------
// Step UI helpers
// ---------------------------------------------------------------------------

type StepStatus = "done" | "pending" | "unknown";

function StepIcon({ status }: { status: StepStatus }) {
  if (status === "done") {
    return (
      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-success/10 text-success"
      >
        ✓
      </span>
    );
  }
  if (status === "pending") {
    return (
      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-blush-300 text-blush-300"
      >
        ○
      </span>
    );
  }
  // "unknown" — loading / error
  return (
    <span
      aria-hidden="true"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blush-100 text-dim"
    >
      …
    </span>
  );
}

interface StepRowProps {
  status: StepStatus;
  label: string;
  description: string;
  /** Link text; shown only when status is "pending". */
  actionLabel?: string;
  /** href for the action link. */
  actionHref?: string;
}

function StepRow({ status, label, description, actionLabel, actionHref }: StepRowProps) {
  return (
    <li className="flex items-start gap-3 py-3">
      <StepIcon status={status} />
      <div className="min-w-0 flex-1">
        <p
          className={`text-sm font-medium ${
            status === "done" ? "text-dim line-through" : "text-ink"
          }`}
        >
          {label}
        </p>
        <p className="mt-0.5 text-xs text-dim">{description}</p>
        {status === "pending" && actionLabel && actionHref && (
          <a
            href={actionHref}
            className="mt-1 inline-block text-xs font-medium text-blush-500 hover:text-blush-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blush-500"
          >
            {actionLabel} →
          </a>
        )}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// OnboardingChecklist component
// ---------------------------------------------------------------------------

/**
 * A dismissible three-step checklist that guides a new user from unfunded
 * account to first payment. Step completion is derived entirely from live
 * account/chain state — no self-reported clicks.
 *
 * Visibility rules:
 * - Hidden while the wallet is locked or not yet set up (WalletGate handles
 *   routing; this component never renders without a publicKey).
 * - Renders nothing until both the dismiss state (from localStorage) and the
 *   initial step data are resolved, so there is no flash of the card for
 *   dismissed or all-done users.
 * - Auto-hides once all three steps are "done".
 * - Dismissed state is persisted to localStorage (versioned key) and
 *   survives reload. Corrupted stored state defaults to showing the checklist.
 * - A "Dismiss" button lets users who don't need the guide skip it. A
 *   "Show setup guide" link re-surfaces it if dismissed before all done.
 *
 * Data sources:
 * - Steps 1 & 2: WalletProvider (account load status, notFunded, balances).
 * - Step 3: `fetchHistoryPage` filtered to genuine payments (non-Friendbot).
 *   Re-runs whenever WalletProvider.fetchedAt changes (i.e. after a manual
 *   Refresh) so a just-made payment ticks the step without a remount.
 */
export function OnboardingChecklist() {
  const {
    publicKey,
    notFunded,
    balances,
    status: accountStatus,
    fetchedAt,
  } = useWallet();

  // `dismissReady` gates rendering: false until the localStorage read has
  // completed after mount. Prevents a flash of the card for dismissed users.
  const [dismissReady, setDismissReady] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(false);
  const [historyStatus, setHistoryStatus] = useState<
    "loading" | "empty" | "has-entries" | "error"
  >("loading");

  // Read dismiss state from localStorage after mount (not during SSR).
  // Once read, set dismissReady so the component can decide what to show.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading from localStorage (external system) on mount
    setDismissed(readDismissed());

    setDismissReady(true);
  }, []);

  // Monotonic token so a slow history fetch can never overwrite a newer one.
  const historyRequest = useRef(0);

  // Fetch history filtered to genuine payments (excluding Friendbot funding
  // entries). Re-runs on:
  //   - publicKey change (new wallet session)
  //   - accountStatus / notFunded change (account just became funded)
  //   - fetchedAt change (WalletProvider.refresh() completed — user clicked
  //     the dashboard Refresh button after making a payment)
  //
  // A failed fetch leaves status as "error" — never "done".
  useEffect(() => {
    if (!publicKey || accountStatus === "loading" || notFunded) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- resetting to loading when preconditions not met (external state change)
      setHistoryStatus("loading");
      return;
    }
    if (accountStatus === "error") {
      setHistoryStatus("error");
      return;
    }
    const request = ++historyRequest.current;
    setHistoryStatus("loading");
    fetchHistoryPage(publicKey)
      .then((page) => {
        if (historyRequest.current !== request) return;
        const hasGenuine = page.entries.some((e) => isGenuinePayment(e));
        setHistoryStatus(hasGenuine ? "has-entries" : "empty");
      })
      .catch((e: unknown) => {
        if (historyRequest.current !== request) return;
        // Log the friendly form; never expose raw errors.
        console.error(friendlyErrorMessage(e));
        setHistoryStatus("error");
      });
    // fetchedAt is intentionally included so a manual Refresh re-runs this
    // fetch and can tick step 3 without requiring a remount.
  }, [publicKey, accountStatus, notFunded, fetchedAt]);

  const steps = deriveOnboardingSteps({
    notFunded,
    accountStatus,
    balances,
    historyStatus,
  });

  const done = allStepsDone(steps);

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    writeDismissed(true);
  }, []);

  const handleShow = useCallback(() => {
    setDismissed(false);
    writeDismissed(false);
  }, []);

  // Don't render until dismiss state is known — prevents flash for dismissed
  // or all-done users on load.
  if (!dismissReady) return null;

  // Don't render anything if there is no active session — WalletGate
  // handles redirecting to /create or /unlock; we just stay invisible.
  if (!publicKey) return null;

  // Once all steps are done the checklist auto-hides permanently; there
  // is nothing left to guide.
  if (done) return null;

  if (dismissed) {
    return (
      <div className="flex justify-end">
        <button
          onClick={handleShow}
          className="text-xs font-medium text-dim hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blush-500"
        >
          Show setup guide ↓
        </button>
      </div>
    );
  }

  // Gate the testnet-only banner on whether Friendbot is available: its
  // presence is the reliable signal that this is a testnet deploy.
  const isTestnet = stellarConfig.friendbotUrl !== null;

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <CardTitle>Get started with Nyx</CardTitle>
        <button
          onClick={handleDismiss}
          aria-label="Dismiss setup guide"
          className="mt-0.5 shrink-0 text-xs font-medium text-dim hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blush-500"
        >
          Dismiss
        </button>
      </div>

      {isTestnet && (
        <p className="mb-1 text-xs text-dim">
          This is testnet — play money only. No real funds are at risk.
        </p>
      )}

      <ul className="divide-y divide-blush-100" aria-label="Onboarding steps" role="list">
        <StepRow
          status={steps.funded}
          label="Fund your account"
          description={
            notFunded
              ? "Your account doesn't exist on-chain yet. Stellar accounts need a small starting balance (1 XLM) before they can receive or send anything."
              : steps.funded === "done"
                ? "Your account is funded and ready."
                : "Waiting for account data…"
          }
          actionLabel={
            stellarConfig.friendbotUrl ? "Fund with Friendbot (testnet)" : "Get funded"
          }
          actionHref={
            stellarConfig.friendbotUrl
              ? `${stellarConfig.friendbotUrl}?addr=${publicKey}`
              : "/receive"
          }
        />

        <StepRow
          status={steps.hasTrustline}
          label="Add a trustline"
          description="Trustlines let your account hold issued assets (like USDC or test tokens). XLM works without one, but most assets require you to opt in first."
          actionLabel="Manage trustlines"
          actionHref="/trustlines"
        />

        <StepRow
          status={steps.hasPayment}
          label="Make your first payment"
          description={
            isTestnet
              ? "Send XLM or a trusted asset to another account — or share your address to receive one. Each payment settles on the Stellar testnet in a few seconds."
              : "Send XLM or a trusted asset to another account — or share your address to receive one. Each payment settles on the Stellar network in a few seconds."
          }
          actionLabel="Send a payment"
          actionHref="/send"
        />
      </ul>

      {steps.funded === "done" && steps.hasTrustline === "pending" && (
        <p className="mt-3 text-xs text-dim">
          Reserve: Stellar locks 0.5 XLM per trustline you add. That XLM is returned when
          you remove the trustline.
        </p>
      )}
    </Card>
  );
}
