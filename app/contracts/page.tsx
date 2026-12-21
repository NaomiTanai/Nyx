import { ContractEvents } from "../../components/ContractEvents";
import { ContractInvokeForm } from "../../components/ContractInvokeForm";
import { SavedContracts } from "../../components/SavedContracts";
import { ContractMetadata } from "../../components/ContractMetadata";
import { SorobanTxPreview } from "../../components/SorobanTxPreview";
import { parseContractDeepLink } from "../../lib/soroban/recent";

/**
 * Contracts page: simulate a Soroban contract call read-only, and inspect a
 * pasted transaction envelope before anyone could ever sign it.
 *
 * Deep links (`/contracts?contract=C…&fn=balance`) pre-fill the form after
 * validation; they never trigger a simulation on their own.
 */
export default async function ContractsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const deepLink = parseContractDeepLink(await searchParams);
  return (
    <div className="flex flex-col gap-4">
      <SavedContracts />
      <ContractMetadata />
      <ContractInvokeForm
        initialContractId={deepLink.contractId ?? ""}
        initialFunctionName={deepLink.functionName ?? ""}
        invalidDeepLinkParams={deepLink.invalidParams}
      />
      <ContractEvents />
      <SorobanTxPreview />
    </div>
  );
}
