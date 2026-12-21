"use client";

import { useCallback, useState } from "react";
import { Card, CardTitle } from "./ui/Card";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { useWallet } from "./WalletProvider";
import { friendlyErrorMessage } from "../lib/errors";
import { fetchHistoryPage } from "../lib/stellar/payments";
import {
  classifyMatchingPayment,
  decodeRequest,
  encodeRequest,
  isExpired,
  remainingSeconds,
  type DecodedRequest,
  type RequestPaymentRecord,
  type ReceiveRequest,
} from "../lib/stellar/receive-request";

function formatExpiry(expiresAt: number): string {
  const then = new Date(expiresAt * 1000);
  return then.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

export function ReceiveRequestCard() {
  const { publicKey, status } = useWallet();
  const [mode, setMode] = useState<"encode" | "decode">("encode");
  const [request, setRequest] = useState<ReceiveRequest>(() => ({
    receiver: publicKey ?? "",
    asset: "native",
    expiresAt: Math.floor(Date.now() / 1000) + 30 * 60,
    requestId: "req-" + Math.random().toString(36).slice(2, 9),
  }));
  const [encoded, setEncoded] = useState<string | null>(null);
  const [decoded, setDecoded] = useState<DecodedRequest | null>(null);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [watchResults, setWatchResults] = useState<
    Array<{ payment: RequestPaymentRecord; classification: any }>
  >([]);
  const [watchLoading, setWatchLoading] = useState(false);

  const handleEncode = useCallback(() => {
    try {
      const result = encodeRequest(request);
      setEncoded(result);
      setDecoded(null);
      setWatchError(null);
    } catch (e) {
      setWatchError(friendlyErrorMessage(e));
    }
  }, [request]);

  const handleDecode = useCallback((payload: string) => {
    try {
      const result = decodeRequest(payload);
      setDecoded(result);
      setEncoded(null);
      setWatchError(null);
      setWatchResults([]);
    } catch (e) {
      setWatchError(friendlyErrorMessage(e));
    }
  }, []);

  const watchPayments = useCallback(async () => {
    if (!publicKey || !decoded) return;
    setWatchLoading(true);
    setWatchError(null);
    setWatchResults([]);
    try {
      const page = await fetchHistoryPage(publicKey);
      const matches = page.entries
        .slice(0, 5)
        .filter((entry) => entry.direction === "received")
        .map((entry) => {
          const payment: RequestPaymentRecord = {
            id: entry.id,
            transactionHash: entry.hash,
            memo: entry.memo,
            asset:
              entry.assetCode && entry.assetIssuer
                ? { code: entry.assetCode, issuer: entry.assetIssuer }
                : "native",
            amount: entry.amount,
            from: entry.counterparty,
            to: publicKey,
            createdAt: entry.createdAt,
          };
          const classification = classifyMatchingPayment(decoded, payment);
          return { payment, classification };
        });
      setWatchResults(matches);
    } catch (e) {
      setWatchError(friendlyErrorMessage(e));
    } finally {
      setWatchLoading(false);
    }
  }, [publicKey, decoded]);

  if (!publicKey) return null;

  const encodeForm = (
    <div className="mb-4" id="encode-mode">
      <CardTitle>Create receive request</CardTitle>
      <div className="grid grid-cols-2 gap-3 mb-3">
        <Input label="Receiver (auto-filled)" value={request.receiver} disabled />
        <Input
          label="Amount (optional, stroops-precise, e.g. 1.0000000)"
          value={request.amount ?? ""}
          onChange={(e) =>
            setRequest((r) => ({ ...r, amount: e.target.value || undefined }))
          }
        />
        <Input
          label="Memo (optional)"
          value={request.memo ?? ""}
          onChange={(e) =>
            setRequest((r) => ({ ...r, memo: e.target.value || undefined }))
          }
        />
      </div>
      <div className="grid grid-cols-2 gap-3 mb-3">
        <Input
          label="Expires at (epoch seconds)"
          value={String(request.expiresAt)}
          onChange={(e) =>
            setRequest((r) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n) && n > 0) return { ...r, expiresAt: n };
              return r;
            })
          }
        />
        <Input
          label="Request ID"
          value={request.requestId}
          onChange={(e) =>
            setRequest((r) => ({
              ...r,
              requestId:
                e.target.value || "req-" + Math.random().toString(36).slice(2, 9),
            }))
          }
        />
      </div>
      <Button onClick={handleEncode} disabled={status === "loading"}>
        Generate request
      </Button>
      {encoded && (
        <div className="mt-3 p-3 rounded-xl bg-blush-100 text-sm">
          <p className="font-mono text-xs break-all">{encoded}</p>
        </div>
      )}
    </div>
  );

  const decodeForm = (
    <div className="mb-4" id="decode-mode">
      <CardTitle>Decode receive request</CardTitle>
      <Input
        label="Paste Nyx receive request string"
        placeholder="e.g. nyx|r|G...|native||1700000000|req-1"
        onChange={(e) => handleDecode(e.target.value)}
        hint="Use the copy button on a receive request to get the string"
      />
      {decoded && (
        <div className="mt-3 p-3 rounded-xl bg-blush-100 text-sm">
          <dl className="divide-y divide-blush-200">
            <Row label="Receiver">{decoded.receiver}</Row>
            <Row label="Asset">
              {decoded.asset === "native"
                ? "XLM"
                : `${decoded.asset.code}:${decoded.asset.issuer}`}
            </Row>
            {decoded.amount !== undefined && <Row label="Amount">{decoded.amount}</Row>}
            {decoded.memo !== undefined && <Row label="Memo">{decoded.memo}</Row>}
            <Row label="Expires at">{formatExpiry(decoded.expiresAt)}</Row>
            <Row label="Request ID">{decoded.requestId}</Row>
            {decoded.requestId && !isExpired(decoded) && (
              <p className="mt-2 text-dim">
                Expires in {remainingSeconds(decoded)} seconds
                {isExpired(decoded) && " (expired)"}
              </p>
            )}
          </dl>
        </div>
      )}
    </div>
  );

  const watchSection = (
    <div className="mt-4" id="watch-mode">
      <CardTitle>Read-only payment watcher</CardTitle>
      <p className="mb-3 text-sm text-dim">
        Inspect recent incoming payments that match the decoded request. Nyx only reads;
        claiming happens elsewhere.
      </p>
      <Button onClick={() => void watchPayments()} disabled={watchLoading || !decoded}>
        {watchLoading ? "Watching…" : "Watch payments"}
      </Button>
      {watchLoading && <p>Loading…</p>}
      {watchError && (
        <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
          {watchError}
        </p>
      )}
      {!watchLoading && !watchError && watchResults.length > 0 && (
        <dl className="divide-y divide-blush-200">
          {watchResults.map((item, i) => {
            const c = item.classification as any;
            return (
              <div key={i} className="py-2">
                <dt className="text-sm font-medium text-ink">
                  {c.kind}: {c.amount || c.requested || c.receivedAddress || ""}
                </dt>
                <dd className="mt-1 text-sm text-dim">
                  {item.payment.from} → {item.payment.to}
                  {item.payment.memo && (
                    <p className="mt-0.5 text-xs text-dim">memo: {item.payment.memo}</p>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {!watchLoading && watchResults.length === 0 && (
        <p className="text-sm text-dim">No matching payments found in recent history.</p>
      )}
    </div>
  );

  return (
    <Card className="mx-auto max-w-md">
      <CardTitle>Receive request</CardTitle>
      <Button
        variant="secondary"
        onClick={() => setMode("encode")}
        className={mode === "encode" ? "bg-blush-600 text-white" : ""}
      >
        Create request
      </Button>
      <Button
        variant="secondary"
        onClick={() => setMode("decode")}
        className={mode === "decode" ? "bg-blush-600 text-white" : ""}
      >
        Decode request
      </Button>

      {mode === "encode" && encodeForm}
      {mode === "decode" && decodeForm}
      {mode === "decode" && decoded && watchSection}
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="text-sm text-dim">{label}</dt>
      <dd className="text-right text-sm font-medium text-ink">{children}</dd>
    </div>
  );
}
