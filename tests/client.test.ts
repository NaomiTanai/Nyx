import { afterEach, describe, expect, it, vi } from "vitest";

import {
  HORIZON_TIMEOUT_MS,
  HorizonTimeoutError,
  MIN_REFRESH_INTERVAL_MS,
  withTimeout,
} from "../lib/stellar/client";

describe("withTimeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves before the deadline and clears its timer", async () => {
    vi.useFakeTimers();

    let resolveRequest!: (value: string) => void;
    const request = new Promise<string>((resolve) => {
      resolveRequest = resolve;
    });
    const result = withTimeout(request, 50);

    await vi.advanceTimersByTimeAsync(49);
    resolveRequest("ok");

    await expect(result).resolves.toBe("ok");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects a request that never settles with a payload-free timeout error", async () => {
    vi.useFakeTimers();

    const result = withTimeout(new Promise<never>(() => {}), 50);
    const rejection = result.catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(50);
    const error = await rejection;

    expect(error).toBeInstanceOf(HorizonTimeoutError);
    if (!(error instanceof HorizonTimeoutError)) {
      throw new Error("Expected HorizonTimeoutError");
    }
    expect(error.name).toBe("HorizonTimeoutError");
    expect(vi.getTimerCount()).toBe(0);
    expect(Object.keys(error)).toEqual(["name"]);
    expect(error).not.toHaveProperty("cause");
    expect(error).not.toHaveProperty("response");
    expect(error).not.toHaveProperty("request");
  });

  it("propagates the original rejection unchanged and clears its timer", async () => {
    vi.useFakeTimers();

    const error = new Error("request failed");
    const result = withTimeout(Promise.reject(error), 50);

    await expect(result).rejects.toBe(error);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates a rejection scheduled at the deadline when it was queued first", async () => {
    vi.useFakeTimers();

    const error = new Error("deadline race");
    const request = new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(error), 50);
    });
    const result = withTimeout(request, 50);
    const assertion = expect(result).rejects.toBe(error);

    await vi.advanceTimersByTimeAsync(50);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start a timer when evaluating the wrapped call throws synchronously", () => {
    vi.useFakeTimers();

    const error = new Error("synchronous failure");
    const request = () => {
      throw error;
    };

    expect(() => withTimeout(request())).toThrow(error);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps concurrent request timers independent", async () => {
    vi.useFakeTimers();

    let resolveFirst!: (value: string) => void;
    const first = withTimeout(
      new Promise<string>((resolve) => {
        resolveFirst = resolve;
      }),
      50
    );
    const second = withTimeout(new Promise<never>(() => {}), 100);
    const secondRejection = expect(second).rejects.toBeInstanceOf(
      HorizonTimeoutError
    );

    expect(vi.getTimerCount()).toBe(2);
    resolveFirst("first");
    await expect(first).resolves.toBe("first");
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(100);
    await secondRejection;
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Horizon timing constants", () => {
  it("keeps the timeout positive and longer than the automatic refresh interval", () => {
    expect(MIN_REFRESH_INTERVAL_MS).toBeGreaterThan(0);
    expect(HORIZON_TIMEOUT_MS).toBeGreaterThan(MIN_REFRESH_INTERVAL_MS);
  });
});
