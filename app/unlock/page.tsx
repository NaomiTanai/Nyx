"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "../../components/ui/Button";
import { Card, CardTitle } from "../../components/ui/Card";
import { PasswordInput } from "../../components/ui/PasswordInput";
import { Input } from "../../components/ui/Input";
import { useSensitiveField } from "../../components/useSensitiveField";
import { useWallet } from "../../components/WalletProvider";
import { INACTIVITY_TIMEOUT_MS } from "../../lib/wallet/session";
import {
  KeystoreMissingError,
  storedPublicKey,
  unlockWithPassword,
} from "../../lib/wallet/wallet";
import { KeystoreCorruptedError } from "../../lib/wallet/storage";
import { WalletPasswordError } from "../../lib/wallet/keystore";
import { friendlyErrorMessage } from "../../lib/errors";
import { recordUnlockFailed } from "../../lib/wallet/security-log";

/**
 * The recovery guide lives in the repository docs; the app does not serve
 * docs itself, so help copy links to it on GitHub (external-link pattern
 * matches the explorer links elsewhere in the app).
 */
const RECOVERY_GUIDE_URL = "https://github.com/NoctraHQ/Nyx/blob/main/docs/recovery.md";

/**
 * Unlock screen: decrypts the stored wallet blob with the user's password
 * and opens an in-memory session. A wrong password and damaged data show
 * the same generic message. If no wallet exists here, the user is sent to
 * /create.
 */
export default function UnlockPage() {
  const router = useRouter();
  const { friendlyError } = useWallet();

  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [corrupted, setCorrupted] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clearSensitive = useCallback(() => {
    setPassword("");
  }, []);
  useSensitiveField(clearSensitive);

  // Read the stored wallet's identity (never its key material) on mount.
  useEffect(() => {
    try {
      const stored = storedPublicKey();
      if (stored === null) {
        router.replace("/create");
        return;
      }
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from localStorage (external system) on mount
      setPublicKey(stored);
    } catch (e) {
      if (e instanceof KeystoreCorruptedError || e instanceof KeystoreMissingError) {
        setCorrupted(true);
        return;
      }
      console.error(friendlyErrorMessage(e));
      setError(friendlyError(e));
    }
  }, [router, friendlyError]);

  const minutes = Math.round(INACTIVITY_TIMEOUT_MS / 60_000);

  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await unlockWithPassword(password);
      setPassword("");
      router.replace("/");
    } catch (e) {
      console.error(friendlyErrorMessage(e));
      // Display-only failure count for the local security log (#25).
      // The result is never read back here, so this cannot create a
      // lockout, delay, or oracle; the generic error below is unchanged.
      if (e instanceof WalletPasswordError) recordUnlockFailed();
      // WalletPasswordError already carries a generic, non-revealing message.
      setError(
        e instanceof WalletPasswordError
          ? e.message
          : e instanceof KeystoreCorruptedError || e instanceof KeystoreMissingError
            ? e.message
            : friendlyError(e)
      );
    } finally {
      setBusy(false);
    }
  };

  if (corrupted) {
    return (
      <Card className="mx-auto max-w-md">
        <CardTitle>Wallet data unreadable</CardTitle>
        <p className="text-sm text-ink dark:text-ink-dark">
          The stored wallet data is damaged and cannot be decrypted, and your password
          cannot repair it. If you have your secret key backed up (starts with S, 56
          characters), import it to restore the same account — this replaces the damaged
          data. Without that backup, this wallet cannot be recovered: Nyx has no account,
          email reset, or support override.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <Button onClick={() => router.replace("/create")}>Set up a wallet</Button>
          <a
            href={RECOVERY_GUIDE_URL}
            target="_blank"
            rel="noreferrer"
            className="text-sm font-medium text-blush-500 hover:text-blush-600"
          >
            Read the recovery guide →
          </a>
        </div>
      </Card>
    );
  }

  return (
    <Card className="mx-auto max-w-md">
      <CardTitle>Unlock your wallet</CardTitle>
      {publicKey && (
        <p className="text-sm text-dim dark:text-dim-dark">
          Stored account:{" "}
          <span className="font-mono text-xs text-ink dark:text-ink-dark">
            {publicKey.slice(0, 8)}…{publicKey.slice(-8)}
          </span>
        </p>
      )}
      <div className="mt-4 flex flex-col gap-4">
        <PasswordInput
          label="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          autoFocus
        />
        {error && <p className="text-sm text-danger dark:text-danger-dark">{error}</p>}
        <div>
          <Button onClick={() => void submit()} disabled={busy || password.length === 0}>
            {busy ? "Unlocking…" : "Unlock"}
          </Button>
        </div>
        <p className="text-xs text-dim dark:text-dim-dark">
          The key stays in memory only while unlocked and locks itself after {minutes}{" "}
          minutes of inactivity or when this tab closes.
        </p>
        <div className="border-t border-blush-200 pt-4">
          <p className="text-sm font-medium text-ink dark:text-ink-dark">Forgot your password?</p>
          <p className="mt-1 text-sm text-dim dark:text-dim-dark">
            There is no reset email or recovery link: Nyx has no account and never
            received your password. Your password only unlocks the encrypted copy stored
            in this browser. Your secret key backup (starts with S, 56 characters) is the
            account itself — import it to restore access and choose a new password.
            Without that backup, a locked wallet cannot be recovered.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <button
              type="button"
              className="text-sm font-medium text-blush-500 hover:text-blush-600"
              onClick={() => router.replace("/create")}
            >
              Restore with secret key backup →
            </button>
            <a
              href={RECOVERY_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="text-sm font-medium text-blush-500 hover:text-blush-600"
            >
              Read the recovery guide →
            </a>
          </div>
        </div>
      </div>
    </Card>
  );
}
