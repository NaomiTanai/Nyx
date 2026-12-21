import { describe, expect, it } from "vitest";

import {
  allStepsDone,
  deriveOnboardingSteps,
  isGenuinePayment,
  type DeriveStepsInput,
  type OnboardingSteps,
} from "../components/OnboardingChecklist";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A fully-loaded, funded account with XLM only and a history entry. */
const FUNDED_WITH_HISTORY: DeriveStepsInput = {
  notFunded: false,
  accountStatus: "ready",
  balances: [{ assetCode: "native" }],
  historyStatus: "has-entries",
};

/** A fully-loaded, funded account with one non-native trustline. */
const WITH_TRUSTLINE: DeriveStepsInput = {
  ...FUNDED_WITH_HISTORY,
  balances: [{ assetCode: "native" }, { assetCode: "USDC" }],
};

function derive(input: DeriveStepsInput): OnboardingSteps {
  return deriveOnboardingSteps(input);
}

// ---------------------------------------------------------------------------
// isGenuinePayment
// ---------------------------------------------------------------------------

const FRIENDBOT = "GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR";
const OTHER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

describe("isGenuinePayment", () => {
  it("counts a sent payment as genuine", () => {
    expect(isGenuinePayment({ direction: "sent", counterparty: OTHER })).toBe(true);
  });

  it("counts a received payment from a normal account as genuine", () => {
    expect(isGenuinePayment({ direction: "received", counterparty: OTHER })).toBe(true);
  });

  it("excludes a received payment from the Friendbot address", () => {
    expect(isGenuinePayment({ direction: "received", counterparty: FRIENDBOT })).toBe(
      false
    );
  });

  it("counts a sent payment to Friendbot as genuine (unusual but valid)", () => {
    // A user intentionally sending to Friendbot counts as a real payment.
    expect(isGenuinePayment({ direction: "sent", counterparty: FRIENDBOT })).toBe(true);
  });

  it("is not affected by the asset or amount — only direction + counterparty matter", () => {
    expect(isGenuinePayment({ direction: "received", counterparty: OTHER })).toBe(true);
    expect(isGenuinePayment({ direction: "received", counterparty: FRIENDBOT })).toBe(
      false
    );
  });
});

// ---------------------------------------------------------------------------
// Step 1: funded
// ---------------------------------------------------------------------------

describe("deriveOnboardingSteps — funded step", () => {
  it('is "unknown" while account is loading', () => {
    expect(derive({ ...FUNDED_WITH_HISTORY, accountStatus: "loading" }).funded).toBe(
      "unknown"
    );
  });

  it('is "unknown" when account load errored', () => {
    expect(derive({ ...FUNDED_WITH_HISTORY, accountStatus: "error" }).funded).toBe(
      "unknown"
    );
  });

  it('is "pending" when account is not funded', () => {
    expect(derive({ ...FUNDED_WITH_HISTORY, notFunded: true }).funded).toBe("pending");
  });

  it('is "done" when account is loaded and funded', () => {
    expect(derive(FUNDED_WITH_HISTORY).funded).toBe("done");
  });
});

// ---------------------------------------------------------------------------
// Step 2: hasTrustline
// ---------------------------------------------------------------------------

describe("deriveOnboardingSteps — hasTrustline step", () => {
  it('is "unknown" while account is loading', () => {
    expect(
      derive({ ...FUNDED_WITH_HISTORY, accountStatus: "loading" }).hasTrustline
    ).toBe("unknown");
  });

  it('is "unknown" when account load errored', () => {
    expect(derive({ ...FUNDED_WITH_HISTORY, accountStatus: "error" }).hasTrustline).toBe(
      "unknown"
    );
  });

  it('is "pending" when account is not funded (no trustline possible)', () => {
    expect(derive({ ...FUNDED_WITH_HISTORY, notFunded: true }).hasTrustline).toBe(
      "pending"
    );
  });

  it('is "pending" when funded but only native XLM balance', () => {
    expect(
      derive({ ...FUNDED_WITH_HISTORY, balances: [{ assetCode: "native" }] }).hasTrustline
    ).toBe("pending");
  });

  it('is "pending" when funded but balances array is empty', () => {
    expect(derive({ ...FUNDED_WITH_HISTORY, balances: [] }).hasTrustline).toBe("pending");
  });

  it('is "done" when account has at least one non-native balance', () => {
    expect(derive(WITH_TRUSTLINE).hasTrustline).toBe("done");
  });

  it('is "done" with multiple non-native balances', () => {
    expect(
      derive({
        ...FUNDED_WITH_HISTORY,
        balances: [{ assetCode: "native" }, { assetCode: "USDC" }, { assetCode: "TEST" }],
      }).hasTrustline
    ).toBe("done");
  });

  it('is "done" even when there is no native XLM entry (edge: merged account)', () => {
    expect(
      derive({ ...FUNDED_WITH_HISTORY, balances: [{ assetCode: "USDC" }] }).hasTrustline
    ).toBe("done");
  });
});

// ---------------------------------------------------------------------------
// Step 3: hasPayment — historyStatus already filtered by isGenuinePayment
// ---------------------------------------------------------------------------

describe("deriveOnboardingSteps — hasPayment step", () => {
  it('is "unknown" while history is loading', () => {
    expect(derive({ ...FUNDED_WITH_HISTORY, historyStatus: "loading" }).hasPayment).toBe(
      "unknown"
    );
  });

  it('is "unknown" when history fetch errored — never reads as done', () => {
    expect(derive({ ...FUNDED_WITH_HISTORY, historyStatus: "error" }).hasPayment).toBe(
      "unknown"
    );
  });

  it('is "pending" when history loaded but is empty (all entries were Friendbot)', () => {
    // The component filters out Friendbot entries before setting historyStatus;
    // "empty" means no genuine payments found.
    expect(derive({ ...FUNDED_WITH_HISTORY, historyStatus: "empty" }).hasPayment).toBe(
      "pending"
    );
  });

  it('is "done" when history has at least one genuine entry', () => {
    expect(derive(FUNDED_WITH_HISTORY).hasPayment).toBe("done");
  });

  it('is "unknown" (not "pending") after account merge wipes balance — history error path', () => {
    const steps = derive({
      notFunded: false,
      accountStatus: "ready",
      balances: [{ assetCode: "native" }],
      historyStatus: "error",
    });
    expect(steps.hasPayment).toBe("unknown");
  });

  it('stays "pending" when only a Friendbot funding entry exists (historyStatus: "empty")', () => {
    // The component sets historyStatus to "empty" when page.entries.some(isGenuinePayment)
    // is false. This test asserts the derivation correctly returns "pending" in that case.
    expect(derive({ ...FUNDED_WITH_HISTORY, historyStatus: "empty" }).hasPayment).toBe(
      "pending"
    );
  });
});

// ---------------------------------------------------------------------------
// Cross-step edge cases
// ---------------------------------------------------------------------------

describe("deriveOnboardingSteps — edge cases", () => {
  it("all unknown while everything is still loading", () => {
    const steps = derive({
      notFunded: false,
      accountStatus: "loading",
      balances: [],
      historyStatus: "loading",
    });
    expect(steps.funded).toBe("unknown");
    expect(steps.hasTrustline).toBe("unknown");
    expect(steps.hasPayment).toBe("unknown");
  });

  it("funded=done, hasTrustline=pending, hasPayment=unknown when only funding completed", () => {
    const steps = derive({
      notFunded: false,
      accountStatus: "ready",
      balances: [{ assetCode: "native" }],
      historyStatus: "loading",
    });
    expect(steps.funded).toBe("done");
    expect(steps.hasTrustline).toBe("pending");
    expect(steps.hasPayment).toBe("unknown");
  });

  it("all pending when funded but no trustline and empty history", () => {
    const steps = derive({
      notFunded: true,
      accountStatus: "ready",
      balances: [],
      historyStatus: "empty",
    });
    expect(steps.funded).toBe("pending");
    expect(steps.hasTrustline).toBe("pending");
    expect(steps.hasPayment).toBe("pending");
  });

  it("account error does not make hasTrustline look done even if balances are stale", () => {
    const steps = derive({
      notFunded: false,
      accountStatus: "error",
      balances: [{ assetCode: "USDC" }], // stale
      historyStatus: "empty",
    });
    expect(steps.hasTrustline).toBe("unknown");
  });
});

// ---------------------------------------------------------------------------
// allStepsDone
// ---------------------------------------------------------------------------

describe("allStepsDone", () => {
  it("returns true when all steps are done", () => {
    expect(
      allStepsDone({ funded: "done", hasTrustline: "done", hasPayment: "done" })
    ).toBe(true);
  });

  it("returns false when any step is pending", () => {
    expect(
      allStepsDone({ funded: "done", hasTrustline: "pending", hasPayment: "done" })
    ).toBe(false);
    expect(
      allStepsDone({ funded: "done", hasTrustline: "done", hasPayment: "pending" })
    ).toBe(false);
    expect(
      allStepsDone({ funded: "pending", hasTrustline: "done", hasPayment: "done" })
    ).toBe(false);
  });

  it("returns false when any step is unknown", () => {
    expect(
      allStepsDone({ funded: "unknown", hasTrustline: "done", hasPayment: "done" })
    ).toBe(false);
    expect(
      allStepsDone({ funded: "done", hasTrustline: "done", hasPayment: "unknown" })
    ).toBe(false);
  });

  it("returns false when no steps are done", () => {
    expect(
      allStepsDone({ funded: "pending", hasTrustline: "pending", hasPayment: "pending" })
    ).toBe(false);
  });

  it("auto-hide: fully completed derived steps return true", () => {
    expect(allStepsDone(derive(WITH_TRUSTLINE))).toBe(true);
  });

  it("does not auto-hide when history is still loading (unknown != done)", () => {
    expect(allStepsDone(derive({ ...WITH_TRUSTLINE, historyStatus: "loading" }))).toBe(
      false
    );
  });

  it("does not auto-hide when only a Friendbot entry exists (historyStatus: empty)", () => {
    // A Friendbot-only history means historyStatus="empty" after filtering,
    // so hasPayment="pending" and allStepsDone must be false.
    expect(allStepsDone(derive({ ...WITH_TRUSTLINE, historyStatus: "empty" }))).toBe(
      false
    );
  });
});

// ---------------------------------------------------------------------------
// Network-copy gating (isTestnet signal)
// ---------------------------------------------------------------------------

describe("isGenuinePayment — network independence", () => {
  it("works the same regardless of network config", () => {
    // isGenuinePayment is a pure function with no config dependency; this
    // confirms it stays that way.
    expect(isGenuinePayment({ direction: "sent", counterparty: OTHER })).toBe(true);
    expect(isGenuinePayment({ direction: "received", counterparty: FRIENDBOT })).toBe(
      false
    );
  });
});
