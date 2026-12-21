import type { StellarNetwork } from "../env";
import { stellarConfig } from "../stellar/config";
import { isValidContractId } from "../stellar/validation";
import {
  ARG_TYPES,
  MAX_ARGS,
  MAX_NESTING_DEPTH,
  isValidFunctionName,
  validateArg,
  type ArgType,
} from "./args";

export const TEMPLATE_STORAGE_KEY = "nyx.simulation.templates.v1";
export const MAX_TEMPLATES = 100;
const MAX_FILE = 1_000_000;
const SECRET = /S[A-Z2-7]{55}/i;

export interface TemplateArg {
  type: ArgType;
  value: string;
}

export interface SimulationInput {
  contractId: string;
  functionName: string;
  args: TemplateArg[];
}

export interface SimulationTemplate extends SimulationInput {
  label: string;
  network: StellarNetwork;
  createdAt: number;
}

export interface TemplateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): TemplateStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a template object.");
  }
  return value as Record<string, unknown>;
}

function fields(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error("Unexpected template field.");
  }
}

/** Inspect decoded JSON too, so escaped characters cannot conceal a secret. */
function checkSecrets(value: unknown) {
  const pending = [value];
  const seen = new WeakSet<object>();
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === "string" && SECRET.test(item)) {
      throw new Error("Secret material is not allowed in templates.");
    }
    if (typeof item === "object" && item !== null && !seen.has(item)) {
      seen.add(item);
      for (const [key, child] of Object.entries(item)) {
        if (SECRET.test(key) || /^(secret|secretKey|privateKey|seed|mnemonic|password)$/i.test(key)) {
          throw new Error("Secret material is not allowed in templates.");
        }
        pending.push(child);
      }
    }
  }
}

/** Require nested leaves to be strings as well, avoiding JSON number rounding. */
function validateDescriptor(value: unknown, depth = 0): TemplateArg {
  if (depth > MAX_NESTING_DEPTH) throw new Error("Argument nesting is too deep.");
  const arg = object(value);
  fields(arg, ["type", "value"]);
  if (
    typeof arg.type !== "string" ||
    !(ARG_TYPES as readonly string[]).includes(arg.type) ||
    typeof arg.value !== "string" ||
    arg.value.length > MAX_FILE
  ) {
    throw new Error("Arguments need a supported type and a string value.");
  }
  const descriptor = { type: arg.type as ArgType, value: arg.value };
  if (descriptor.type === "vec" || descriptor.type === "map") {
    const items: unknown = JSON.parse(descriptor.value);
    checkSecrets(items);
    if (!Array.isArray(items) || items.length > 64) throw new Error("Invalid argument collection.");
    for (const item of items) {
      if (descriptor.type === "vec") validateDescriptor(item, depth + 1);
      else {
        const pair = object(item);
        fields(pair, ["key", "value"]);
        validateDescriptor(pair.key, depth + 1);
        validateDescriptor(pair.value, depth + 1);
      }
    }
  }
  const error = validateArg(descriptor, depth);
  if (error) throw new Error(error);
  return descriptor;
}

export function validateTemplate(value: unknown): SimulationTemplate {
  checkSecrets(value);
  const item = object(value);
  fields(item, ["label", "contractId", "functionName", "args", "network", "createdAt"]);
  if (typeof item.label !== "string" || !item.label.trim() || item.label.trim().length > 80) {
    throw new Error("Enter a label of 1–80 characters.");
  }
  if (typeof item.contractId !== "string" || !isValidContractId(item.contractId)) {
    throw new Error("Enter a valid contract C-address.");
  }
  if (typeof item.functionName !== "string" || !isValidFunctionName(item.functionName)) {
    throw new Error("Invalid function name.");
  }
  if (item.network !== "testnet" && item.network !== "mainnet") throw new Error("Unknown network.");
  if (typeof item.createdAt !== "number" || !Number.isSafeInteger(item.createdAt) || item.createdAt < 0) {
    throw new Error("Invalid creation timestamp.");
  }
  if (!Array.isArray(item.args) || item.args.length > MAX_ARGS) throw new Error("Invalid argument list.");
  return {
    label: item.label.trim(),
    contractId: item.contractId.trim(),
    functionName: item.functionName.trim(),
    args: item.args.map((arg) => validateDescriptor(arg)),
    network: item.network,
    createdAt: item.createdAt,
  };
}

function read(raw: string): SimulationTemplate[] {
  if (raw.length > MAX_FILE) throw new Error("Template file is too large.");
  const parsed: unknown = JSON.parse(raw);
  checkSecrets(parsed);
  const data = object(parsed);
  fields(data, ["version", "templates"]);
  if (data.version !== 1 || !Array.isArray(data.templates) || data.templates.length > MAX_TEMPLATES) {
    throw new Error("Invalid template file or unsupported version.");
  }
  return data.templates.map(validateTemplate);
}

function serialize(entries: SimulationTemplate[]) {
  const raw = JSON.stringify({ version: 1, templates: entries });
  if (raw.length > MAX_FILE) throw new Error("Template storage limit exceeded.");
  return raw;
}

function fingerprint(item: SimulationTemplate) {
  return JSON.stringify([item.network, item.contractId, item.functionName, item.args]);
}

export function createTemplateStore(
  network: StellarNetwork = stellarConfig.name,
  storage: TemplateStorage | null = browserStorage()
) {
  let entries: SimulationTemplate[] = [];
  let persistent = storage !== null;
  try {
    const raw = storage?.getItem(TEMPLATE_STORAGE_KEY);
    if (raw) entries = read(raw);
  } catch {
    persistent = false;
  }

  function replace(next: SimulationTemplate[]) {
    if (next.length > MAX_TEMPLATES) throw new Error("Template limit reached.");
    const raw = serialize(next);
    entries = next;
    if (persistent && storage) {
      try {
        storage.setItem(TEMPLATE_STORAGE_KEY, raw);
      } catch {
        persistent = false;
      }
    }
  }

  return {
    list: () => entries.map(validateTemplate),
    save(label: string, input: SimulationInput) {
      const item = validateTemplate({ ...input, label, network, createdAt: Date.now() });
      const duplicate = entries.some((entry) => fingerprint(entry) === fingerprint(item));
      replace([...entries, item]);
      return { duplicate };
    },
    remove(index: number) {
      if (entries[index]?.network !== network) throw new Error("Template is not on this network.");
      replace(entries.filter((_, i) => i !== index));
    },
    apply(index: number): SimulationInput {
      const item = validateTemplate(entries[index]);
      if (item.network !== network) throw new Error("Template is not on this network.");
      return { contractId: item.contractId, functionName: item.functionName, args: item.args };
    },
    exportJson: () => serialize(entries.filter((item) => item.network === network)),
    importJson(raw: string) {
      // Validate the entire file before changing memory or storage.
      const incoming = read(raw);
      const seen = new Set(entries.map(fingerprint));
      const additions: SimulationTemplate[] = [];
      let duplicates = 0;
      let rejected = 0;
      for (const item of incoming) {
        if (item.network !== network) { rejected++; continue; }
        const key = fingerprint(item);
        if (seen.has(key)) { duplicates++; continue; }
        seen.add(key);
        additions.push(item);
      }
      if (additions.length) replace([...entries, ...additions]);
      return { added: additions.length, duplicates, rejected };
    },
    isPersistent: () => persistent,
  };
}
