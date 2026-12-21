import { describe, expect, it } from "vitest";
import {
  applyMemoTemplate,
  deleteMemoTemplate,
  getMemoTemplates,
  saveMemoTemplate,
} from "../lib/memo-templates";

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe("memo templates", () => {
  it("supports save, retrieve, apply and delete", () => {
    const s = storage();
    saveMemoTemplate("Rent", "May rent", s);
    expect(applyMemoTemplate(getMemoTemplates(s)[0])).toBe("May rent");
    expect(deleteMemoTemplate("Rent", s)).toEqual([]);
  });

  it("enforces UTF-8 memo bytes including emoji", () => {
    const s = storage();
    expect(() => saveMemoTemplate("Emoji", "🌑".repeat(8), s)).toThrow();
    expect(() => saveMemoTemplate("Emoji", "🌑".repeat(7), s)).not.toThrow();
  });

  it("rejects empty memo templates", () => {
    const s = storage();
    expect(() => saveMemoTemplate("Empty", "", s)).toThrow();
    expect(() => saveMemoTemplate("Blank", "   ", s)).toThrow();
    expect(() => applyMemoTemplate({ name: "Empty", memo: "" })).toThrow();
    s.setItem("nyx.memo-templates.v1", JSON.stringify([{ name: "Empty", memo: "" }]));
    expect(getMemoTemplates(s)).toEqual([]);
  });

  it("rejects duplicate and impersonating names", () => {
    const s = storage();
    saveMemoTemplate("Invoice", "INV", s);
    expect(() => saveMemoTemplate("invoice", "x", s)).toThrow();
    expect(() => saveMemoTemplate("Admin: safe", "x", s)).toThrow();
  });

  it("dedupes stored names case-insensitively, keeping the first", () => {
    const s = storage();
    s.setItem(
      "nyx.memo-templates.v1",
      JSON.stringify([
        { name: "Rent", memo: "May rent" },
        { name: "rent", memo: "June rent" },
        { name: "RENT", memo: "July rent" },
      ])
    );
    expect(getMemoTemplates(s)).toEqual([{ name: "Rent", memo: "May rent" }]);
  });

  it("handles corrupt storage and filters oversized old values", () => {
    const s = storage();
    s.setItem("nyx.memo-templates.v1", "{");
    expect(getMemoTemplates(s)).toEqual([]);
    s.setItem(
      "nyx.memo-templates.v1",
      JSON.stringify([{ name: "Old", memo: "x".repeat(29) }])
    );
    expect(getMemoTemplates(s)).toEqual([]);
  });

  it("reports quota exhaustion", () => {
    const s = {
      getItem: () => null,
      setItem: () => {
        throw Error("quota");
      },
    };
    expect(() => saveMemoTemplate("Rent", "May", s)).toThrow(/storage may be full/);
  });
});
