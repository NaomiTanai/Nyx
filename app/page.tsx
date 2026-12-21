"use client";

import { useEffect, useState } from "react";

import { BalanceList } from "../components/BalanceList";
import { ClaimableBalances } from "../components/ClaimableBalances";
import { DisplayPreferences } from "../components/DisplayPreferences";
import { HistoryList } from "../components/HistoryList";
import { OnboardingChecklist } from "../components/OnboardingChecklist";
import { Button } from "../components/ui/Button";
import { useWallet } from "../components/WalletProvider";

/** Dashboard: balances with reserves, and recent activity. */
export default function DashboardPage() {
  const { status, error, refresh, notFunded, balances, reserve, walletStatus } =
    useWallet();
  // Merged-while-viewing: a Horizon 404 alone cannot distinguish a
  // merged/closed account from a never-funded one (or Horizon lag), so
  // the dashboard remembers the account was funded during this unlocked
  // view and shares that with both cards. Reset on lock.
  const [wasFunded, setWasFunded] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [refreshStatus, setRefreshStatus] = useState("");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- recording observed funded state (external Horizon/session) for merged detection
    setWasFunded(
      (prev) =>
        walletStatus === "unlocked" &&
        (prev || (!notFunded && (reserve !== null || balances.length > 0)))
    );
  }, [walletStatus, notFunded, reserve, balances.length]);

  const handleRefreshAll = async () => {
    setRefreshStatus("Refreshing balances and activity…");
    setRefreshSignal((n) => n + 1);
    await refresh();
    setRefreshStatus("Dashboard refreshed.");
  };

  return (
    <div className="flex flex-col gap-[var(--nyx-list-gap)]">
      <h1 className="sr-only">Wallet dashboard</h1>
      <p role="status" aria-live="polite" className="sr-only">
        {refreshStatus}
      </p>
      {status === "error" && error && (
        <div role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-4">
          <p className="text-sm text-danger dark:text-danger-dark">{error}</p>
          <div className="mt-2">
            <Button
              variant="secondary"
              type="button"
              onClick={() => void handleRefreshAll()}
            >
              Retry
            </Button>
          </div>
        </div>
      )}
      <OnboardingChecklist />
      <BalanceList previouslyFunded={wasFunded} />
      <div className="flex justify-end">
        <Button
          variant="ghost"
          type="button"
          aria-label="Refresh balances and activity"
          aria-busy={status === "loading"}
          onClick={() => void handleRefreshAll()}
        >
          {status === "loading" ? "Refreshing…" : "Refresh"}
        </Button>
      </div>
      <ClaimableBalances />
      <HistoryList previouslyFunded={wasFunded} refreshSignal={refreshSignal} />
      <DisplayPreferences />
    </div>
  );
}
