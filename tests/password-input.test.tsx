// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AUTO_HIDE_MS, PasswordInput, readCapsLockState } from "../components/ui/PasswordInput";
import { click, createHarness } from "./components/helpers";

afterEach(() => vi.useRealTimers());

describe("PasswordInput", () => {
  it("renders one masked input with accessible hint wiring and safe mobile attributes", async () => {
    const h=createHarness();
    await h.render(<PasswordInput label="Password" autoComplete="new-password" hint="At least 12 characters." />);
    const input=h.byLabel("Password");
    expect(h.container.querySelectorAll("input")).toHaveLength(1);
    expect(input.type).toBe("password");
    expect(input.autocomplete).toBe("new-password");
    expect(input.getAttribute("autocapitalize")).toBe("off");
    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("aria-describedby")).toBe("input-password-hint");
    expect(h.text()).toContain("At least 12 characters.");
    await h.unmount();
  });

  it("reveals and masks using an accessible non-submitting toggle", async () => {
    const h=createHarness();
    await h.render(<PasswordInput label="Password" />);
    const input=h.byLabel("Password");
    await click(h.button("Show"));
    expect(input.type).toBe("text");
    expect(h.button("Hide").type).toBe("button");
    expect(h.button("Hide").getAttribute("aria-pressed")).toBe("true");
    await click(h.button("Hide"));
    expect(input.type).toBe("password");
    await h.unmount();
  });

  it("stays revealed when focus moves from the input to the toggle", async () => {
    const h=createHarness();
    await h.render(<PasswordInput label="Password" />);
    const input=h.byLabel("Password");
    await click(h.button("Show"));
    await act(async()=>{input.focus();h.button("Hide").focus();});
    expect(input.type).toBe("text");
    await h.unmount();
  });

  it("hides when keyboard focus leaves the whole component", async () => {
    const h=createHarness();
    await h.render(<PasswordInput label="Password" />);
    const input=h.byLabel("Password");
    await click(h.button("Show"));
    const outside=document.createElement("button");
    document.body.appendChild(outside);
    await act(async()=>{h.button("Hide").focus();outside.focus();});
    expect(input.type).toBe("password");
    outside.remove();
    await h.unmount();
  });

  it("auto-hides after the configured timeout", async () => {
    vi.useFakeTimers();
    const h=createHarness();
    await h.render(<PasswordInput label="Password" autoHideMs={250} />);
    const input=h.byLabel("Password");
    await click(h.button("Show"));
    expect(input.type).toBe("text");
    await act(async()=>{await vi.advanceTimersByTimeAsync(250);});
    expect(input.type).toBe("password");
    await h.unmount();
  });

  it("wires current-password autocomplete and inline errors accessibly", async () => {
    const h=createHarness();
    await h.render(<PasswordInput label="Confirm password" autoComplete="current-password" error="The two passwords do not match." />);
    const input=h.byLabel("Confirm password");
    expect(input.autocomplete).toBe("current-password");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("input-confirm-password-error");
    expect(h.byRole("alert")).toHaveLength(1);
    expect(h.text()).toContain("The two passwords do not match.");
    await h.unmount();
  });

  it("defines a positive default auto-hide timeout", () => expect(DEFAULT_AUTO_HIDE_MS).toBeGreaterThan(0));
});

describe("readCapsLockState", () => {
  it("reads Caps Lock when supported", () => expect(readCapsLockState({getModifierState:(key:string)=>key==="CapsLock"})).toBe(true));
  it("returns false when Caps Lock is off", () => expect(readCapsLockState({getModifierState:()=>false})).toBe(false));
  it("safely handles missing modifier support", () => {
    expect(readCapsLockState(null)).toBe(false);
    expect(readCapsLockState(undefined)).toBe(false);
    expect(readCapsLockState({})).toBe(false);
  });
});
