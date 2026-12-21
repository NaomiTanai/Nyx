"use client";

import { useEffect, useRef, useState } from "react";
import { stellarConfig } from "../lib/stellar/config";
import {
  createTemplateStore,
  type SimulationInput,
  type SimulationTemplate,
} from "../lib/soroban/templates";
import { Button } from "./ui/Button";
import { Card, CardTitle } from "./ui/Card";
import { Input } from "./ui/Input";

export function SimulationTemplates({
  current,
  onApply,
  disabled = false,
}: {
  current: SimulationInput;
  onApply: (input: SimulationInput) => void;
  disabled?: boolean;
}) {
  const store = useRef<ReturnType<typeof createTemplateStore> | null>(null);
  const [items, setItems] = useState<SimulationTemplate[]>([]);
  const [ready, setReady] = useState(false);
  const [persistent, setPersistent] = useState(true);
  const [label, setLabel] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const book = createTemplateStore();
    store.current = book;
    // Read browser storage after mount to avoid hydration differences.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItems(book.list());
    setPersistent(book.isPersistent());
    setReady(true);
  }, []);

  function refresh() {
    const book = store.current;
    if (!book) return;
    setItems(book.list());
    setPersistent(book.isPersistent());
  }

  function action(run: () => string) {
    setError("");
    setStatus("");
    try {
      setStatus(run());
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Template operation failed.");
    }
  }

  async function importFile(file: File) {
    if (file.size > 1_000_000) {
      setError("Template file is too large.");
      return;
    }
    try {
      const raw = await file.text();
      action(() => {
        const report = store.current?.importJson(raw);
        return report
          ? `Added: ${report.added}; duplicates: ${report.duplicates}; other network: ${report.rejected}.`
          : "";
      });
    } catch {
      setError("Unable to read template file.");
    }
  }

  function download() {
    action(() => {
      if (!store.current) return "";
      const blob = new Blob([store.current.exportJson()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `nyx-simulation-templates-${stellarConfig.name}.json`;
      link.click();
      URL.revokeObjectURL(url);
      return "Templates exported.";
    });
  }

  return (
    <Card>
      <CardTitle>Simulation templates</CardTitle>
      <p className="mb-3 text-sm text-dim">
        Save typed arguments on this device. Never save private keys or sensitive
        arguments. Applying a template fills the form only; it does not simulate or sign.
      </p>
      {!persistent && <p role="status" className="text-sm text-dim">Storage unavailable or damaged; changes last for this session only.</p>}
      {error && <p role="alert" className="break-words text-sm text-danger">{error}</p>}
      {status && <p role="status" className="text-sm text-ink">{status}</p>}
      <div className="flex flex-col gap-3">
        <Input label="Template label" value={label} maxLength={80} onChange={(event) => setLabel(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!ready || disabled} onClick={() => action(() => {
            if (!store.current) return "";
            const result = store.current.save(label, current);
            setLabel("");
            return result.duplicate ? "Saved. An identical call already exists." : "Template saved.";
          })}>Save current form</Button>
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
        {ready && !items.length && <p className="text-sm text-dim">No saved simulation templates.</p>}
        <ul className="flex flex-col gap-2">
          {items.map((item, index) => {
            const otherNetwork = item.network !== stellarConfig.name;
            return (
              <li key={index} className="rounded-xl border border-blush-200 p-3">
                <p className="break-words font-medium text-ink">{item.label} · {item.network}</p>
                <p className="break-all text-xs text-dim">{item.contractId}</p>
                <p className="text-sm text-dim">{item.functionName} · {item.args.length} arguments</p>
                {otherNetwork && <p className="text-xs text-dim">Switch to {item.network} to use this template.</p>}
                <div className="mt-2 flex gap-2">
                  <Button type="button" variant="secondary" disabled={otherNetwork || disabled} onClick={() => action(() => {
                    if (store.current) onApply(store.current.apply(index));
                    return "Form populated. Select Simulate when ready.";
                  })}>Apply</Button>
                  <Button type="button" variant="ghost" disabled={otherNetwork} onClick={() => action(() => {
                    store.current?.remove(index);
                    return "Template deleted.";
                  })}>Delete</Button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}
