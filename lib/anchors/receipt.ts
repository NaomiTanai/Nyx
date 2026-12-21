import { explorerTxUrlForNetwork } from "../stellar/config";

/**
 * Redacted anchor receipt (issue #127).
 *
 * Builds a support-friendly receipt from a local anchor record. The
 * redaction policy is deliberately strict: memo contents are never
 * copied into the receipt, account addresses are truncated, and any
 * secret-shaped value (Stellar secret key or JWT) anywhere in the
 * fields we read refuses generation instead of being echoed.
 */

export interface AnchorReceiptRecord {
  anchorDomain: string;
  transactionId: string;
  direction: string;
  assetCode: string;
  issuer?: string;
  amount: string;
  status: string;
  statusHistory?: Array<{ status: string; at: string }>;
  transactionHash?: string;
  network: string;
  memo?: string;
  [key: string]: unknown;
}

export interface AnchorReceipt {
  anchorDomain: string;
  transactionId: string;
  direction: string;
  assetCode: string;
  issuer: string | null;
  amount: string;
  status: string;
  statusHistory: Array<{ status: string; at: string }>;
  transactionHash: string | null;
  explorerUrl: string | null;
  network: string;
  isTestnet: boolean;
  memoPresent: boolean;
}

// No global flag: a shared /g regex carries lastIndex between calls, so
// a throw after a match could make the next check start mid-string and
// miss a secret. Detection only needs one match.
const SECRET_SHAPED =
  /\bS[A-Z2-7]{55}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const ACCOUNT_ADDRESS = /\bG[A-Z2-7]{55}\b/g;
const TX_HASH = /^[0-9a-fA-F]{64}$/;

function truncateAddress(value: string): string {
  return value.length > 12 ? `${value.slice(0, 5)}…${value.slice(-4)}` : value;
}

function clean(value: unknown, max = 160): string {
  if (typeof value !== "string") return "";
  if (SECRET_SHAPED.test(value)) {
    throw new Error("Receipt contains a secret-shaped value and was not generated.");
  }
  return value
    .replace(ACCOUNT_ADDRESS, (match) => truncateAddress(match))
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, max);
}

export function buildAnchorReceipt(record: AnchorReceiptRecord): AnchorReceipt {
  if (!record || typeof record !== "object") {
    throw new Error("A local anchor record is required.");
  }
  // The memo itself is never read into the receipt; only its presence
  // is reported. A secret-shaped memo still refuses generation, so a
  // record that was polluted with a secret is not shared at all.
  if (typeof record.memo === "string" && SECRET_SHAPED.test(record.memo)) {
    throw new Error("Receipt contains a secret-shaped value and was not generated.");
  }

  const domain = clean(record.anchorDomain, 253);
  if (!domain || /[\u0000-\u0020/@]/.test(domain)) {
    throw new Error("Anchor domain is invalid.");
  }

  const network = clean(record.network, 24).toLowerCase();
  const rawHash =
    typeof record.transactionHash === "string" ? record.transactionHash.trim() : "";
  if (rawHash && SECRET_SHAPED.test(rawHash)) {
    throw new Error("Receipt contains a secret-shaped value and was not generated.");
  }
  // Only a well-formed hash is kept, and the explorer link is always
  // derived from that hash and the record's network. A supplied URL is
  // never trusted or copied into the receipt.
  const transactionHash = TX_HASH.test(rawHash) ? rawHash.toLowerCase() : null;
  const explorerUrl = transactionHash
    ? explorerTxUrlForNetwork(network, transactionHash)
    : null;

  const issuer = record.issuer ? truncateAddress(clean(record.issuer, 64)) : null;

  return {
    anchorDomain: domain,
    transactionId: clean(record.transactionId, 256),
    direction: clean(record.direction, 32),
    assetCode: clean(record.assetCode, 12),
    issuer,
    amount: clean(record.amount, 80),
    status: clean(record.status, 48),
    statusHistory: (record.statusHistory ?? []).slice(0, 30).map((entry) => ({
      status: clean(entry.status, 48),
      at: clean(entry.at, 48),
    })),
    transactionHash,
    explorerUrl,
    network,
    isTestnet: network === "testnet",
    memoPresent: typeof record.memo === "string" && record.memo.length > 0,
  };
}

export function anchorReceiptText(receipt: AnchorReceipt): string {
  const lines = [
    "Nyx anchor receipt",
    `Anchor: ${receipt.anchorDomain}`,
    `Transaction ID: ${receipt.transactionId}`,
    `Direction: ${receipt.direction}`,
    `Asset: ${receipt.assetCode}`,
    `Issuer: ${receipt.issuer ?? "not supplied"}`,
    `Amount: ${receipt.amount}`,
    `Status: ${receipt.status}`,
    ...receipt.statusHistory.map((entry) => `History: ${entry.status} — ${entry.at}`),
    `Network: ${receipt.network}`,
    `Memo: ${receipt.memoPresent ? "present (contents withheld)" : "none"}`,
    `Transaction hash: ${receipt.transactionHash ?? "not available"}`,
    `Explorer: ${receipt.explorerUrl ?? "not available"}`,
  ];
  if (receipt.isTestnet) {
    lines.push("Testnet only — this has no monetary value.");
  }
  return lines.join("\n");
}
