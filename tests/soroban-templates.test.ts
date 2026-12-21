import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  createTemplateStore,
  validateTemplate,
  TEMPLATE_STORAGE_KEY,
  type TemplateStorage,
  type SimulationTemplate,
} from "../lib/soroban/templates";

const contractId = StrKey.encodeContract(Buffer.alloc(32, 1));
const fixture: SimulationTemplate = {
  label: "Balance",
  contractId,
  functionName: "balance",
  args: [
    { type: "i128", value: (2n ** 127n - 1n).toString() },
    { type: "u128", value: (2n ** 128n - 1n).toString() },
  ],
  network: "testnet",
  createdAt: 1,
};

function memory(): TemplateStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
}

const json = (templates: unknown[]) => JSON.stringify({ version: 1, templates });

describe("simulation templates", () => {
  it("preserves exact integers through import, storage, export and apply", () => {
    const storage = memory();
    const book = createTemplateStore("testnet", storage);
    expect(book.importJson(json([fixture]))).toEqual({ added: 1, duplicates: 0, rejected: 0 });
    const loaded = createTemplateStore("testnet", storage);
    expect(loaded.list()).toEqual([fixture]);
    expect(loaded.apply(0)).toEqual({
      contractId, functionName: fixture.functionName, args: fixture.args,
    });
    expect(JSON.parse(loaded.exportJson())).toEqual(JSON.parse(json([fixture])));
    loaded.remove(0);
    expect(createTemplateStore("testnet", storage).list()).toEqual([]);
  });

  it("accepts integer boundaries but rejects overflow and numeric JSON leaves", () => {
    for (const [type, value] of [
      ["i128", -(2n ** 127n)], ["i128", 2n ** 127n - 1n],
      ["u128", 0n], ["u128", 2n ** 128n - 1n],
    ]) {
      expect(() => validateTemplate({ ...fixture, args: [{ type, value: String(value) }] })).not.toThrow();
    }
    for (const [type, value] of [
      ["i128", -(2n ** 127n) - 1n], ["i128", 2n ** 127n],
      ["u128", -1n], ["u128", 2n ** 128n],
    ]) {
      expect(() => validateTemplate({ ...fixture, args: [{ type, value: String(value) }] })).toThrow(/range/);
    }
    expect(() => validateTemplate({ ...fixture, args: [
      { type: "vec", value: JSON.stringify([{ type: "i128", value: 5 }]) },
    ] })).toThrow(/string value/);
  });

  it("validates nested typed collections and enforces the depth limit", () => {
    const leaf = { type: "symbol", value: "hello" };
    const map = { type: "map", value: JSON.stringify([{ key: leaf, value: { type: "bool", value: "true" } }]) };
    expect(validateTemplate({ ...fixture, args: [map] }).args).toEqual([map]);
    let nested = leaf;
    for (let i = 0; i < 5; i++) nested = { type: "vec", value: JSON.stringify([nested]) };
    expect(() => validateTemplate({ ...fixture, args: [nested] })).toThrow(/nesting/);
    expect(() => validateTemplate({ ...fixture, functionName: "bad-name" })).toThrow(/function/);
    expect(() => validateTemplate({ ...fixture, contractId: "G-invalid" })).toThrow(/C-address/);
  });

  it("allows duplicate labels, flags identical saves and reports import duplicates", () => {
    const book = createTemplateStore("testnet", memory());
    const { contractId, functionName, args } = fixture;
    const input = { contractId, functionName, args };
    expect(book.save("Repeated", input).duplicate).toBe(false);
    expect(book.save("Repeated", input).duplicate).toBe(true);
    expect(book.list()).toHaveLength(2);
    expect(book.importJson(json([fixture]))).toEqual({ added: 0, duplicates: 1, rejected: 0 });
  });

  it("rejects cross-network apply and excludes other networks from export", () => {
    const storage = memory();
    createTemplateStore("testnet", storage).importJson(json([fixture]));
    const mainnet = createTemplateStore("mainnet", storage);
    expect(mainnet.list()).toEqual([fixture]);
    expect(() => mainnet.apply(0)).toThrow(/network/);
    expect(JSON.parse(mainnet.exportJson()).templates).toEqual([]);
    expect(mainnet.importJson(json([fixture])).rejected).toBe(1);
  });

  it("rejects a whole secret-bearing import without storing any entries", () => {
    const storage = memory();
    const book = createTemplateStore("testnet", storage);
    const secret = "S" + "A".repeat(55);
    const unsafe = { ...fixture, args: [{ type: "string", value: secret }] };
    expect(() => book.importJson(json([fixture, unsafe]))).toThrow(/Secret material/);
    expect(() => book.importJson(json([{ ...fixture, privateKey: "placeholder" }]))).toThrow(/Secret material/);
    expect(book.list()).toEqual([]);
    expect(storage.getItem(TEMPLATE_STORAGE_KEY)).toBeNull();
  });

  it("uses session-only storage on corruption or quota failure", () => {
    const storage = memory();
    storage.setItem(TEMPLATE_STORAGE_KEY, "{invalid");
    const book = createTemplateStore("testnet", storage);
    expect(book.isPersistent()).toBe(false);
    book.importJson(json([fixture]));
    expect(book.list()).toEqual([fixture]);
    expect(storage.getItem(TEMPLATE_STORAGE_KEY)).toBe("{invalid");
    const quota = createTemplateStore("testnet", {
      getItem: () => null,
      setItem: () => { throw new Error("quota"); },
    });
    quota.importJson(json([fixture]));
    expect(quota.isPersistent()).toBe(false);
    expect(quota.list()).toEqual([fixture]);
  });
});
