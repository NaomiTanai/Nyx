import { afterEach, describe, expect, it, vi } from "vitest";

let walletStatus: "checking" | "none" | "locked" | "unlocked" = "checking";
let hookIndex = 0;
const slots: Array<{ current?: unknown; deps?: unknown[]; cleanup?: () => void }> = [];
const listeners = new Map<string, Set<() => void>>();

vi.mock("../components/WalletProvider", () => ({
  useWallet: () => ({ walletStatus }),
}));

vi.mock("react", () => ({
  useRef: (initial: unknown) => {
    const index = hookIndex++;
    slots[index] ??= { current: initial };
    return slots[index];
  },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    const index = hookIndex++;
    const slot = (slots[index] ??= {});
    const changed =
      !deps ||
      !slot.deps ||
      deps.length !== slot.deps.length ||
      deps.some((value, i) => !Object.is(value, slot.deps?.[i]));
    if (changed) {
      slot.cleanup?.();
      slot.deps = deps;
      const cleanup = effect();
      slot.cleanup = typeof cleanup === "function" ? cleanup : undefined;
    }
  },
}));

import { useSensitiveField } from "../components/useSensitiveField";

function renderHook(clear: () => void) {
  hookIndex = 0;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- test harness with mocked React hooks, not a component
  useSensitiveField(clear);
}

afterEach(() => {
  for (const slot of slots) {
    slot.cleanup?.();
    slot.cleanup = undefined;
  }
  slots.length = 0;
  listeners.clear();
  walletStatus = "checking";
  vi.unstubAllGlobals();
});

describe("useSensitiveField", () => {
  it("registers real visibilitychange and pagehide handlers and cleans them up", () => {
    const add = vi.fn((event: string, handler: () => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(handler);
      listeners.set(event, set);
    });
    const remove = vi.fn((event: string, handler: () => void) => {
      listeners.get(event)?.delete(handler);
    });
    const clear = vi.fn();
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: add,
      removeEventListener: remove,
    });
    vi.stubGlobal("window", { addEventListener: add, removeEventListener: remove });

    renderHook(clear);
    expect(add).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    expect(add).toHaveBeenCalledWith("pagehide", expect.any(Function));

    const visibilityHandler = [...(listeners.get("visibilitychange") ?? [])][0];
    (document as Document & { visibilityState: DocumentVisibilityState }).visibilityState = "visible";
    visibilityHandler();
    expect(clear).not.toHaveBeenCalled();

    (document as Document & { visibilityState: DocumentVisibilityState }).visibilityState = "hidden";
    visibilityHandler();
    expect(clear).toHaveBeenCalledTimes(1);
    [...(listeners.get("pagehide") ?? [])][0]();
    expect(clear).toHaveBeenCalledTimes(2);

    for (const slot of slots) {
      slot.cleanup?.();
      slot.cleanup = undefined;
    }
    expect(listeners.get("visibilitychange")?.size).toBe(0);
    expect(listeners.get("pagehide")?.size).toBe(0);
  });

  it("ignores initial checking-to-locked hydration but clears on a later lock transition", () => {
    const clear = vi.fn();
    vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });

    renderHook(clear);
    walletStatus = "locked";
    renderHook(clear);
    expect(clear).not.toHaveBeenCalled();

    walletStatus = "unlocked";
    renderHook(clear);
    walletStatus = "locked";
    renderHook(clear);
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
