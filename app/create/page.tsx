"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "../../components/ui/Button";
import { Card, CardTitle } from "../../components/ui/Card";
import { Input } from "../../components/ui/Input";
import { PasswordInput } from "../../components/ui/PasswordInput";
import { useSensitiveField } from "../../components/useSensitiveField";
import { useWallet } from "../../components/WalletProvider";
import { createWallet, finalizeWallet, isValidSecretKey } from "../../lib/wallet/wallet";
import { MIN_PASSWORD_LENGTH } from "../../lib/wallet/keystore";
import { estimatePasswordStrength } from "../../lib/wallet/password-strength";
import { friendlyErrorMessage } from "../../lib/errors";
import { recordBackupConfirmed } from "../../lib/wallet/security-log";
import { BackupVerification } from "../../components/BackupVerification";
import {
  saveBackupVerification,
  type BackupVerificationStatus,
} from "../../lib/backup-verification";

/**
 * The recovery guide lives in the repository docs; the app does not serve
 * docs itself, so help copy links to it on GitHub (external-link pattern
 * matches the explorer links elsewhere in the app).
 */
const RECOVERY_GUIDE_URL = "https://github.com/NoctraHQ/Nyx/blob/main/docs/recovery.md";

/** Which step of the setup flow the user is on. */
type Stage = "choice" | "backup" | "verify" | "password";

/**
 * Wallet setup: create a brand-new keypair (with a one-time secret key
 * display and explicit backup confirmation) or import an existing secret
 * key, then set the password that encrypts it. The secret key lives in this
 * component's state only until `finalizeWallet` encrypts it; it is never
 * logged, placed in the URL, or stored in plain text.
 */
export default function CreateWalletPage() {
  const router = useRouter();
  const { walletStatus, friendlyError } = useWallet();

  const [stage, setStage] = useState<Stage>("choice");
  const [mode, setMode] = useState<"create" | "import">("create");
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [secretKey, setSecretKey] = useState<string | null>(null);
  const [importValue, setImportValue] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmedBackup, setConfirmedBackup] = useState(false);
  const [backupOutcome, setBackupOutcome] =
    useState<BackupVerificationStatus>("unverified");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clearSensitive = useCallback(() => {
    setPassword("");
    setConfirmPassword("");
    setImportValue("");
    setSecretKey(null);
    setConfirmedBackup(false);
    // The backup step requires the secret key to render. Return to a valid
    // setup screen instead of leaving the user on an empty conditional step.
    setPublicKey(null);
    setStage("choice");
    setMode("create");
    setError(null);
    setImportError(null);
  }, []);
  useSensitiveField(clearSensitive);

  const replacing = walletStatus === "locked" || walletStatus === "unlocked";

  const strength = useMemo(
    () => estimatePasswordStrength(password, { publicKey }),
    [password, publicKey]
  );
  const passwordReady =
    password.length >= MIN_PASSWORD_LENGTH && confirmPassword === password;

  const startCreate = () => {
    setError(null);
    const created = createWallet();
    setMode("create");
    setPublicKey(created.publicKey);
    setSecretKey(created.secretKey);
    setStage("backup");
  };

  const startImport = () => {
    setError(null);
    setImportError(null);
    setMode("import");
    setPublicKey(null);
    setSecretKey(null);
    setStage("password");
  };

  const continueFromBackup = () => {
    if (!confirmedBackup || !secretKey) return;
    // Records the confirmation tick only — not proof the backup is
    // correct; guided re-entry verification (#29) follows. See #25.
    recordBackupConfirmed();
    setError(null);
    // Guided verification (issue #29): reproduce the secret from the
    // offline backup before a password is set. Skipping is explicit and
    // recorded as unverified; creation cannot silently skip this step.
    setStage("verify");
  };

  const restartCreate = () => {
    setSecretKey(null);
    setPublicKey(null);
    setConfirmedBackup(false);
    setBackupOutcome("unverified");
    setError(null);
    setStage("choice");
  };

  const submit = async () => {
    const secret = mode === "create" ? secretKey : importValue.trim();
    if (!secret || !isValidSecretKey(secret)) {
      if (mode === "import") {
        setImportError(
          "That is not a valid Stellar secret key (starts with S, 56 characters)."
        );
      } else {
        setError("The generated key was lost. Start over to create a new wallet.");
      }
      return;
    }
    if (!passwordReady) {
      setError(
        confirmPassword !== password
          ? "The two passwords do not match."
          : `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const address = await finalizeWallet(secret, password);
      // Non-secret flag only; import proves possession, create records the
      // verification outcome (verified or explicitly skipped).
      saveBackupVerification(mode === "import" ? "verified" : backupOutcome, address);
      // Scrub the plaintext key and password from this component's state.
      setSecretKey(null);
      setImportValue("");
      setPassword("");
      setConfirmPassword("");
      router.replace("/");
    } catch (e) {
      console.error(friendlyErrorMessage(e));
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      {replacing && stage === "choice" && (
        <div className="rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm text-ink dark:text-ink-dark">
          This browser already holds a wallet. Creating or importing a new one
          <span className="font-medium"> replaces and erases it</span> — make sure the
          current wallet&apos;s secret key is backed up first.{" "}
          <button
            type="button"
            className="font-medium text-blush-500 hover:text-blush-600"
            onClick={() => router.replace("/unlock")}
          >
            Go to unlock →
          </button>
        </div>
      )}

      {stage === "choice" && (
        <Card>
          <CardTitle>Set up your wallet</CardTitle>
          <p className="text-sm text-dim dark:text-dim-dark">
            Nyx generates its own keys and stores them encrypted with a password you
            choose. No browser extension is involved.
          </p>
          <p className="mt-2 text-sm text-dim dark:text-dim-dark">
            There is no Nyx account and no password reset. Your password only unlocks the
            copy stored in this browser; your secret key backup (starts with S, 56
            characters) is the only way to restore the wallet on another device or after a
            forgotten password.{" "}
            <a
              href={RECOVERY_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-blush-500 hover:text-blush-600"
            >
              Read the recovery guide →
            </a>
          </p>
          <div className="mt-4 flex flex-col gap-3">
            <Button onClick={startCreate}>Create a new wallet</Button>
            <Button variant="secondary" onClick={startImport}>
              Import an existing secret key
            </Button>
          </div>
        </Card>
      )}

      {stage === "backup" && publicKey && secretKey && (
        <Card>
          <CardTitle>Your new wallet — write this down now</CardTitle>
          <p className="text-sm text-ink dark:text-ink-dark">
            This is the <span className="font-medium">only time</span> Nyx will show your
            secret key — it cannot be shown or exported again later, even while the wallet
            is unlocked. Anyone with this key controls the account. Keep the backup
            somewhere safe and separate from this device: without it, a forgotten
            password, a lost device, or cleared browser data means the funds cannot be
            recovered.
          </p>
          <ReadOnlyField label="Public key (share to receive funds)" value={publicKey} />
          <div className="mt-3">
            <ReadOnlyField
              label="Secret key (never share, never lose)"
              value={secretKey}
              danger
            />
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm text-ink dark:text-ink-dark">
            <input
              type="checkbox"
              checked={confirmedBackup}
              onChange={(e) => setConfirmedBackup(e.target.checked)}
              className="mt-0.5 accent-blush-500"
            />
            I&apos;ve saved my secret key somewhere safe, offline — not as a screenshot or
            photo.
          </label>
          <div className="mt-4">
            <Button onClick={continueFromBackup} disabled={!confirmedBackup}>
              Continue
            </Button>
          </div>
        </Card>
      )}

      {stage === "verify" && secretKey && (
        <Card>
          <CardTitle>Verify your backup</CardTitle>
          <BackupVerification
            mode="create"
            createdSecret={secretKey}
            onVerified={() => {
              setBackupOutcome("verified");
              setStage("password");
            }}
            onSkip={() => {
              setBackupOutcome("unverified");
              setStage("password");
            }}
            onRestart={restartCreate}
          />
        </Card>
      )}

      {stage === "password" && (
        <Card>
          <CardTitle>
            {mode === "create" ? "Choose your password" : "Import and protect your key"}
          </CardTitle>
          {mode === "import" && (
            <p className="mb-4 text-sm text-dim dark:text-dim-dark">
              Importing restores the account this secret key controls and replaces any
              wallet stored in this browser. Choose a password for this browser&apos;s
              copy — it does not need to match any password used elsewhere.
            </p>
          )}
          {mode === "import" && (
            <div className="mb-4">
              <Input
                label="Secret key"
                placeholder="S…"
                value={importValue}
                onChange={(e) => setImportValue(e.target.value)}
                error={importError ?? undefined}
                hint="Starts with S, 56 characters. It is encrypted immediately and never stored in plain text."
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          )}
          <div className="flex flex-col gap-4">
            <div>
              <PasswordInput
                label="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                hint={`At least ${MIN_PASSWORD_LENGTH} characters. Nyx cannot reset it — if you forget it, only your secret key backup can restore access, with a new password.`}
                autoComplete="new-password"
              />
              <StrengthMeter
                score={strength.score}
                label={strength.label}
                suggestions={strength.suggestions}
              />
            </div>
            <PasswordInput
              label="Confirm password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              error={
                confirmPassword.length > 0 && confirmPassword !== password
                  ? "The two passwords do not match."
                  : undefined
              }
              autoComplete="new-password"
            />
            {error && (
              <p className="text-sm text-danger dark:text-danger-dark">{error}</p>
            )}
            <div className="flex gap-3">
              {mode === "import" && (
                <Button variant="secondary" onClick={() => setStage("choice")}>
                  Back
                </Button>
              )}
              <Button onClick={() => void submit()} disabled={busy || !passwordReady}>
                {busy
                  ? "Encrypting your wallet…"
                  : mode === "import"
                    ? "Import wallet"
                    : "Create wallet"}
              </Button>
            </div>
            <p className="text-xs text-dim dark:text-dim-dark">
              Encryption runs in your browser (AES-GCM, 600,000 key-derivation steps),
              which takes a second or two.
            </p>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Monospace, selectable display for key material with a copy button. */
function ReadOnlyField({
  label,
  value,
  danger = false,
}: {
  label: string;
  value: string;
  danger?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => setCopied(false));
  };
  return (
    <div className="mt-4">
      <p className="text-sm font-medium text-ink dark:text-ink-dark">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <code
          className={`flex-1 break-all rounded-xl border bg-blush-50 p-3 font-mono text-xs ${
            danger
              ? "border-danger/40 text-danger dark:text-danger-dark"
              : "border-blush-200 text-ink dark:text-ink-dark"
          }`}
        >
          {value}
        </code>
        <Button variant="ghost" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

function StrengthMeter({
  score,
  label,
  suggestions,
}: {
  score: number;
  label: string;
  suggestions: string[];
}) {
  const tone =
    label === "Weak" ? "bg-danger" : label === "Fair" ? "bg-blush-500" : "bg-success";
  return (
    <div aria-live="polite" className={score === 0 ? "sr-only" : "mt-2"}>
      {score > 0 && (
        <>
          <div className="flex items-center gap-2">
            <div className="flex h-1.5 flex-1 gap-1" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((step) => (
                <div
                  key={step}
                  className={`flex-1 rounded-full ${step <= score ? tone : "bg-blush-200"}`}
                />
              ))}
            </div>
            <span className="text-xs font-medium text-dim dark:text-dim-dark">
              Strength: {label}
            </span>
          </div>
          {suggestions.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-dim dark:text-dim-dark">
              {suggestions.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
