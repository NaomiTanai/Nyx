export interface PaymentReceiptSummary {
  network?: string;
  destination?: string;
  destinationFingerprint?: string;
  assetCode?: string;
  assetIssuer?: string;
  amount?: string;
  memo?: string;
  feeXlm?: string;
  timestamp?: string;
}

export function buildPaymentReceiptText(
  receipt: PaymentReceiptSummary | null,
  hash: string,
  explorerUrl: string,
  fallbackNetwork: string
): string {
  const assetCode = receipt?.assetCode === "native" ? "XLM" : (receipt?.assetCode ?? "");
  const lines = [
    "Nyx payment receipt",
    `Network: ${receipt?.network ?? fallbackNetwork}`,
    "Status: accepted by the network (finality per explorer/history)",
    `Hash: ${hash}`,
    `Explorer: ${explorerUrl}`,
    `Timestamp: ${receipt?.timestamp ?? ""}`,
    `To: ${receipt?.destination ?? ""}`,
    `Destination fingerprint: ${receipt?.destinationFingerprint ?? ""}`,
    `Asset: ${assetCode}${receipt?.assetIssuer ? ` (${receipt.assetIssuer})` : ""}`,
    `Amount: ${receipt?.amount ?? ""}`,
    ...(receipt?.memo ? [`Memo: ${receipt.memo}`] : []),
    `Fee quoted: ${receipt?.feeXlm ?? "unknown"}`,
  ];
  return lines.join("\n");
}
