import type { StellarNetwork } from "../env";
import { stellarConfig } from "../stellar/config";
import { isValidContractId } from "../stellar/validation";

export const SAVED_CONTRACTS_KEY = "nyx.contracts.saved.v1";
export const MAX_SAVED_CONTRACTS = 500;
const MAX_JSON_LENGTH = 1_000_000;
const SECRET = /S[A-Z2-7]{55}/i;

export interface SavedContract {
  contractId: string;
  label: string;
  network: StellarNetwork;
  note?: string;
  addedAt: number;
}

export interface SavedContractsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): SavedContractsStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Reject secret-shaped strings anywhere, including unexpected field names. */
function containsSecret(value: unknown): boolean {
  const pending: unknown[] = [value];
  while (pending.length) {
    const next = pending.pop();
    if (typeof next === "string" && SECRET.test(next)) return true;
    if (typeof next === "object" && next !== null) {
      for (const [key, item] of Object.entries(next)) {
        if (SECRET.test(key) || /^(secret|secretKey|privateKey|seed|mnemonic|password|passphrase)$/i.test(key)) {
          return true;
        }
        pending.push(item);
      }
    }
  }
  return false;
}

export function validateSavedContract(value: unknown): SavedContract {
  const item = record(value);
  if (!item || containsSecret(item)) {
    throw new Error("Secret material is not allowed in saved contracts.");
  }
  if (Object.keys(item).some((key) => !["contractId", "label", "network", "note", "addedAt"].includes(key))) {
    throw new Error("Unknown saved contract field.");
  }
  if (typeof item.contractId !== "string" || !isValidContractId(item.contractId)) {
    throw new Error("Enter a valid C-address; account G-addresses are not contracts.");
  }
  if (typeof item.label !== "string" || !item.label.trim() || item.label.trim().length > 80) {
    throw new Error("Enter a label of 1–80 characters.");
  }
  if (item.network !== "testnet" && item.network !== "mainnet") {
    throw new Error("Unknown Stellar network.");
  }
  if (item.note !== undefined && (typeof item.note !== "string" || item.note.trim().length > 500)) {
    throw new Error("Notes must be at most 500 characters.");
  }
  if (typeof item.addedAt !== "number" || !Number.isSafeInteger(item.addedAt) || item.addedAt < 0) {
    throw new Error("Invalid creation timestamp.");
  }
  return {
    contractId: item.contractId.trim(),
    label: item.label.trim(),
    network: item.network,
    ...(typeof item.note === "string" && item.note.trim() ? { note: item.note.trim() } : {}),
    addedAt: item.addedAt,
  };
}

function parseEnvelope(raw: string): unknown[] {
  if (raw.length > MAX_JSON_LENGTH) throw new Error("Saved contracts file is too large.");
  const parsed: unknown = JSON.parse(raw);
  if (containsSecret(parsed)) throw new Error("Secret material is not allowed.");
  const data = record(parsed);
  if (!data || data.version !== 1 || !Array.isArray(data.contracts) ||
      Object.keys(data).some((key) => key !== "version" && key !== "contracts")) {
    throw new Error("Invalid saved contracts file or unsupported version.");
  }
  return data.contracts;
}

export interface ImportReport {
  added: number;
  duplicates: number;
  rejected: number;
  reasons: string[];
}

/** A store instance keeps an in-memory fallback if browser storage fails. */
export function createSavedContractsStore(
  network: StellarNetwork = stellarConfig.name,
  storage: SavedContractsStorage | null = defaultStorage()
) {
  let persistent = storage !== null;
  let entries: SavedContract[] = [];
  let warning = "";
  try {
    const raw = storage?.getItem(SAVED_CONTRACTS_KEY);
    if (raw) {
      const seen = new Set<string>();
      for (const value of parseEnvelope(raw)) {
        const item = validateSavedContract(value);
        if (seen.has(item.contractId)) throw new Error("Duplicate stored contract.");
        seen.add(item.contractId);
        entries.push(item);
        if (entries.length > MAX_SAVED_CONTRACTS) throw new Error("Too many saved contracts.");
      }
    }
  } catch {
    entries = [];
    persistent = false;
    warning = "Saved contracts could not be read. Changes will last for this session only.";
  }
  function persist() {
    if (!persistent || !storage) return;
    try {
      storage.setItem(SAVED_CONTRACTS_KEY, JSON.stringify({ version: 1, contracts: entries }));
    } catch {
      persistent = false;
      warning = "Browser storage is unavailable. Changes will last for this session only.";
    }
  }
  function list(): SavedContract[] {
    return entries.filter((item) => item.network === network).map((item) => ({ ...item }));
  }
  function save(input: { contractId: string; label: string; note?: string }, previousId?: string) {
    const previous = previousId === undefined ? undefined :
      entries.find((item) => item.contractId === previousId && item.network === network);
    if (previousId !== undefined && !previous) throw new Error("Saved contract not found on this network.");
    const item = validateSavedContract({ ...input, network, addedAt: previous?.addedAt ?? Date.now() });
    if (entries.some((entry) => entry.contractId === item.contractId && entry !== previous)) {
      throw new Error("This contract is already saved.");
    }
    if (!previous && entries.length >= MAX_SAVED_CONTRACTS) throw new Error("Address book is full.");
    entries = previous ? entries.map((entry) => entry === previous ? item : entry) : [...entries, item];
    persist();
    return list();
  }
  function remove(contractId: string) {
    entries = entries.filter((item) => item.contractId !== contractId || item.network !== network);
    persist();
    return list();
  }
  function importJson(raw: string): ImportReport {
    const incoming = parseEnvelope(raw);
    const report: ImportReport = { added: 0, duplicates: 0, rejected: 0, reasons: [] };
    const seen = new Set(entries.map((item) => item.contractId));
    const additions: SavedContract[] = [];
    for (const [index, value] of incoming.entries()) {
      try {
        const item = validateSavedContract(value);
        if (item.network !== network) throw new Error("Contract belongs to a different network.");
        if (seen.has(item.contractId)) {
          report.duplicates++;
          continue;
        }
        if (entries.length + additions.length >= MAX_SAVED_CONTRACTS) throw new Error("Address book is full.");
        seen.add(item.contractId);
        additions.push(item);
        report.added++;
      } catch (error) {
        report.rejected++;
        if (report.reasons.length < 20) report.reasons.push(
          `Entry ${index + 1}: ${error instanceof Error ? error.message : "Invalid contract."}`
        );
      }
    }
    if (additions.length) {
      entries = [...entries, ...additions];
      persist();
    }
    return report;
  }
  return {
    network,
    list,
    save,
    remove,
    importJson,
    exportJson: () => JSON.stringify({ version: 1, contracts: list() }, null, 2),
    isPersistent: () => persistent,
    warning: () => warning || (!persistent ? "Browser storage is unavailable. Changes will last for this session only." : ""),
  };
}
