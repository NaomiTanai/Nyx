import { isValidMemo } from "./stellar/validation";

export const MAX_MEMO_TEMPLATES = 20;
const KEY = "nyx.memo-templates.v1";

export interface MemoTemplate {
  name: string;
  memo: string;
}

function validName(name: string): boolean {
  const n = name.trim();
  return (
    n.length > 0 &&
    n.length <= 32 &&
    /^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u.test(n) &&
    !/^(system|admin|nyx|official)(\b|[:_-])/i.test(n)
  );
}

function validMemo(memo: string): boolean {
  return memo.trim().length > 0 && isValidMemo(memo);
}

export function parseMemoTemplates(raw: string | null): MemoTemplate[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const templates: MemoTemplate[] = [];
    for (const item of value) {
      if (
        !item ||
        typeof item !== "object" ||
        typeof item.name !== "string" ||
        typeof item.memo !== "string" ||
        !validName(item.name) ||
        !validMemo(item.memo)
      ) {
        continue;
      }
      const name = item.name.trim();
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      templates.push({ name, memo: item.memo });
      if (templates.length >= MAX_MEMO_TEMPLATES) break;
    }
    return templates;
  } catch {
    return [];
  }
}

function browserStorage(): Storage | null {
  return typeof window === "undefined" ? null : window.localStorage;
}

export function getMemoTemplates(storage?: Pick<Storage, "getItem">): MemoTemplate[] {
  try {
    const target = storage ?? browserStorage();
    return target ? parseMemoTemplates(target.getItem(KEY)) : [];
  } catch {
    return [];
  }
}

export function saveMemoTemplate(
  name: string,
  memo: string,
  storage?: Pick<Storage, "getItem" | "setItem">
): MemoTemplate[] {
  const target = storage ?? browserStorage();
  if (!target) throw Error("Browser storage is unavailable.");
  const n = name.trim();
  if (!validName(n)) throw Error("Invalid template name.");
  if (!validMemo(memo)) {
    throw Error("Memo must be between 1 and 28 UTF-8 bytes.");
  }
  const old = getMemoTemplates(target);
  if (old.some((x) => x.name.toLowerCase() === n.toLowerCase())) {
    throw Error("A template with that name already exists.");
  }
  if (old.length >= MAX_MEMO_TEMPLATES) {
    throw Error("Saved-template limit reached.");
  }
  const next = [...old, { name: n, memo }];
  try {
    target.setItem(KEY, JSON.stringify(next));
  } catch {
    throw Error("Could not save template; browser storage may be full.");
  }
  return next;
}

export function deleteMemoTemplate(
  name: string,
  storage?: Pick<Storage, "getItem" | "setItem">
): MemoTemplate[] {
  const target = storage ?? browserStorage();
  if (!target) throw Error("Browser storage is unavailable.");
  const next = getMemoTemplates(target).filter((x) => x.name !== name);
  try {
    target.setItem(KEY, JSON.stringify(next));
  } catch {
    throw Error("Could not update saved templates.");
  }
  return next;
}

export function applyMemoTemplate(template: MemoTemplate): string {
  if (!validName(template.name) || !validMemo(template.memo)) {
    throw Error("Saved template is no longer valid.");
  }
  return template.memo;
}
