"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createSavedContractsStore, type SavedContract } from "../lib/soroban/saved-contracts";
import { stellarConfig } from "../lib/stellar/config";
import { Button } from "./ui/Button";
import { Card, CardTitle } from "./ui/Card";
import { Input } from "./ui/Input";

export function SavedContracts({ onSelect }: { onSelect?: (contractId: string) => void }) {
  const store = useRef<ReturnType<typeof createSavedContractsStore> | null>(null);
  const [entries, setEntries] = useState<SavedContract[]>([]);
  const [ready, setReady] = useState(false);
  const [warning, setWarning] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [contractId, setContractId] = useState("");
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<string | undefined>();
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  useEffect(() => {
    const book = createSavedContractsStore();
    store.current = book;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading saved contracts from localStorage (external system) on mount
    setEntries(book.list());
    setWarning(book.warning());
    setReady(true);
  }, []);

  function refresh() {
    if (!store.current) return;
    setEntries(store.current.list());
    setWarning(store.current.warning());
  }

  function reset() {
    setContractId("");
    setLabel("");
    setNote("");
    setEditing(undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      if (!store.current) return;
      store.current.save({ contractId, label, note }, editing);
      refresh();
      setMessage(editing ? "Contract updated." : "Contract saved.");
      reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save contract.");
    }
  }

  async function importFile(file: File) {
    setError("");
    setMessage("");
    try {
      if (!store.current) return;
      if (file.size > 1_000_000) throw new Error("Saved contracts file is too large.");
      const report = store.current.importJson(await file.text());
      refresh();
      setMessage(`Added: ${report.added}; duplicates: ${report.duplicates}; rejected: ${report.rejected}.`);
      if (report.reasons.length) setError(report.reasons.join(" "));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to import saved contracts.");
    }
  }

  function download() {
    if (!store.current) return;
    const url = URL.createObjectURL(new Blob([store.current.exportJson()], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `nyx-contracts-${stellarConfig.name}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const search = query.trim().toLowerCase();
  const visible = entries.filter((item) =>
    [item.label, item.contractId, item.note ?? ""].some((value) => value.toLowerCase().includes(search))
  );

  return (
    <Card>
      <CardTitle>Saved contracts</CardTitle>
      <p className="mb-3 text-sm text-dim">
        Local address book · {stellarConfig.name}. Only contracts for this network are shown.
        Never enter private keys or recovery phrases.
      </p>
      {warning && <p role="status" className="mb-3 text-sm text-dim">{warning}</p>}
      {error && <p role="alert" className="mb-3 break-words text-sm text-danger">{error}</p>}
      {message && <p role="status" className="mb-3 text-sm text-ink">{message}</p>}
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Input label="Saved contract address" value={contractId} onChange={(event) => setContractId(event.target.value)} required maxLength={56} autoComplete="off" />
        <Input label="Contract label" value={label} onChange={(event) => setLabel(event.target.value)} required maxLength={80} />
        <Input label="Contract note (optional)" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!ready}>{editing ? "Save changes" : "Add contract"}</Button>
          {editing && <Button type="button" variant="secondary" onClick={reset}>Cancel edit</Button>}
        </div>
      </form>
      <div className="mt-4 flex flex-col gap-3">
        <Input label="Search saved contracts" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" disabled={!ready} onClick={download}>Export JSON</Button>
          <label className="text-sm text-ink">
            Import JSON
            <input type="file" accept=".json,application/json" disabled={!ready} className="block max-w-full text-xs" onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importFile(file);
            }} />
          </label>
        </div>
        {!ready ? <p className="text-sm text-dim">Loading saved contracts…</p> :
          visible.length === 0 ? <p className="text-sm text-dim">{entries.length ? "No matching contracts." : "No saved contracts on this network."}</p> :
          <ul className="flex flex-col gap-2">
            {visible.map((item) => (
              <li key={item.contractId} className="rounded-xl border border-blush-200 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-all font-medium text-ink">{item.label}</span>
                  <span className="rounded-full bg-blush-100 px-2 py-1 text-xs text-dim">{item.network}</span>
                </div>
                <p className="break-all text-xs text-dim">{item.contractId}</p>
                {item.note && <p className="break-words text-sm text-ink">{item.note}</p>}
                <div className="mt-2 flex flex-wrap gap-2">
                  {onSelect && <Button type="button" variant="secondary" onClick={() => onSelect(item.contractId)}>Select</Button>}
                  <Button type="button" variant="ghost" onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(item.contractId);
                      setMessage("Contract address copied.");
                      setError("");
                    } catch {
                      setError("Clipboard unavailable. Select and copy the address manually.");
                    }
                  }}>Copy address</Button>
                  <Button type="button" variant="ghost" onClick={() => {
                    setEditing(item.contractId);
                    setContractId(item.contractId);
                    setLabel(item.label);
                    setNote(item.note ?? "");
                    setError("");
                  }}>Edit</Button>
                  {pendingDelete === item.contractId ? <>
                    <Button type="button" variant="danger" onClick={() => {
                      store.current?.remove(item.contractId);
                      if (editing === item.contractId) reset();
                      setPendingDelete(null);
                      refresh();
                      setMessage("Contract deleted.");
                    }}>Confirm delete</Button>
                    <Button type="button" variant="ghost" onClick={() => setPendingDelete(null)}>Cancel</Button>
                  </> : <Button type="button" variant="ghost" onClick={() => setPendingDelete(item.contractId)}>Delete</Button>}
                </div>
              </li>
            ))}
          </ul>}
      </div>
    </Card>
  );
}
