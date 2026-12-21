import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  createSavedContractsStore,
  SAVED_CONTRACTS_KEY,
  validateSavedContract,
  type SavedContractsStorage,
} from "../lib/soroban/saved-contracts";

const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const account = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
const input = { contractId: contract(1), label: "Pool", note: "Test contract" };
function memory(): SavedContractsStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
}

describe("saved contracts", () => {
  it("adds, persists, edits and removes a contract", () => {
    const storage = memory();
    const store = createSavedContractsStore("testnet", storage);
    store.save(input);
    const original = store.list()[0];
    const reopened = createSavedContractsStore("testnet", storage);
    expect(reopened.list()).toEqual([original]);
    reopened.save({ ...input, label: "Updated" }, input.contractId);
    expect(reopened.list()[0]).toMatchObject({ label: "Updated", addedAt: original.addedAt });
    reopened.remove(input.contractId);
    expect(createSavedContractsStore("testnet", storage).list()).toEqual([]);
  });

  it("rejects account addresses, bad checksums and duplicate contracts", () => {
    const store = createSavedContractsStore("testnet", memory());
    expect(() => store.save({ ...input, contractId: account })).toThrow(/C-address/);
    const bad = input.contractId.slice(0, -1) + (input.contractId.endsWith("A") ? "B" : "A");
    expect(() => store.save({ ...input, contractId: bad })).toThrow(/C-address/);
    store.save(input);
    expect(() => store.save(input)).toThrow(/already saved/);
    expect(store.list()).toHaveLength(1);
  });

  it("hides other networks and preserves their records when saving or deleting", () => {
    const storage = memory();
    const testnet = createSavedContractsStore("testnet", storage);
    testnet.save(input);
    const mainnet = createSavedContractsStore("mainnet", storage);
    expect(mainnet.list()).toEqual([]);
    mainnet.remove(input.contractId);
    mainnet.save({ contractId: contract(2), label: "Mainnet" });
    expect(mainnet.list()).toHaveLength(1);
    expect(createSavedContractsStore("testnet", storage).list()).toEqual(testnet.list());
  });

  it("round-trips JSON and reports duplicate, invalid and other-network entries", () => {
    const source = createSavedContractsStore("testnet", memory());
    source.save(input);
    const target = createSavedContractsStore("testnet", memory());
    expect(target.importJson(source.exportJson())).toMatchObject({ added: 1, duplicates: 0, rejected: 0 });
    expect(target.list()).toEqual(source.list());
    const entry = source.list()[0];
    expect(target.importJson(JSON.stringify({ version: 1, contracts: [
      entry, { ...entry, contractId: account }, { ...entry, contractId: contract(2), network: "mainnet" },
    ] }))).toMatchObject({ added: 0, duplicates: 1, rejected: 2 });
  });

  it("rejects an entire secret-shaped import without persisting any part", () => {
    const storage = memory();
    const store = createSavedContractsStore("testnet", storage);
    const entry = { ...input, network: "testnet", addedAt: 1 };
    const secret = "S" + "A".repeat(55);
    expect(() => store.importJson(JSON.stringify({ version: 1, contracts: [
      entry, { ...entry, note: secret },
    ] }))).toThrow(/Secret material/);
    expect(() => store.importJson(JSON.stringify({ version: 1, contracts: [
      { ...entry, privateKey: "placeholder" },
    ] }))).toThrow(/Secret material/);
    expect(store.list()).toEqual([]);
    expect(storage.getItem(SAVED_CONTRACTS_KEY)).toBeNull();
    expect(() => validateSavedContract({ ...entry, label: secret })).toThrow(/Secret material/);
  });

  it("falls back to session storage for corrupt data and quota failures", () => {
    const storage = memory();
    storage.setItem(SAVED_CONTRACTS_KEY, "{broken");
    const corrupt = createSavedContractsStore("testnet", storage);
    expect(corrupt.list()).toEqual([]);
    expect(corrupt.isPersistent()).toBe(false);
    corrupt.save(input);
    expect(corrupt.list()).toHaveLength(1);
    expect(storage.getItem(SAVED_CONTRACTS_KEY)).toBe("{broken");
    const quota = createSavedContractsStore("testnet", {
      getItem: () => null,
      setItem: () => { throw new Error("quota"); },
    });
    quota.save(input);
    expect(quota.isPersistent()).toBe(false);
    expect(quota.warning()).toMatch(/session only/);
    expect(quota.list()).toHaveLength(1);
  });
});
