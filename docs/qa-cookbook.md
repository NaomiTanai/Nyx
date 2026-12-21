# Testnet QA data cookbook

Recipes for creating repeatable account and trustline states for the
[manual testing checklist](testing-checklist.md). These recipes use Nyx, the
Stellar public testnet, Friendbot, and a public explorer; they need no signup
with an anchor or other service. Testnet is public and disposable. Explorer
pages and transactions are public too.

Use the [StellarExpert testnet explorer](https://stellar.expert/explorer/testnet)
for account and transaction verification. Nyx reads reserves from
[Horizon testnet's latest ledger](https://horizon-testnet.stellar.org/ledgers?order=desc&limit=1).

## Safety first

- Use **throwaway testnet keys only**. Create them in Nyx with
  `NEXT_PUBLIC_STELLAR_NETWORK=testnet`; never enter, import, fund, or reuse a
  mainnet/real secret key for QA.
- Label accounts in your own notes by purpose and short public-key prefix, for
  example `qa-issuer-GABC…`. Do not put secret keys in notes, screenshots,
  issue comments, PRs, recordings, or chat. Redact full public keys when they
  are not needed to verify a result.
- Keep any testnet secret only as long as needed to unlock the throwaway
  wallet. After QA, log out in Nyx and discard the secret and password; testnet
  funds have no real-world value. Never publish a secret, even if the account
  seems disposable.
- Verify public addresses and transactions on the Stellar testnet explorer;
  check that the explorer is on **testnet**, not mainnet.
- Friendbot and testnet can be slow, rate limited, or reset. Retry later if
  Friendbot is unavailable; do not substitute real funds. A reset can erase
  balances, trustlines, and history and can make saved accounts unusable.

## Reserve figures used below

Nyx reads the current base reserve from the latest Horizon ledger. The code's
fallback is `ESTIMATED_BASE_RESERVE_STROOPS = 5_000_000`, or 0.5 XLM, in
[`lib/stellar/reserves.ts`](../lib/stellar/reserves.ts). Minimum balance is
`(2 + subentries − sponsored + sponsoring) × base reserve`, as implemented in
[`lib/stellar/account.ts`](../lib/stellar/account.ts) and its reserve helper.
Live verification: Horizon's latest testnet ledger record returned sequence
`6,353,515`, `base_reserve_in_stroops: 5_000_000`, and
`base_fee_in_stroops: 100`. That ledger confirms a 0.5 XLM base reserve and
0.0000100 XLM base fee. A basic account needs 1 XLM; each unsponsored
trustline adds 0.5 XLM. Reserves are not transaction fees. The ledger changes,
so reopen the Horizon link above and use Nyx's live reserve display before a
later QA pass. Leave headroom above the floor for fees.

## Recipe 1: unfunded account

**Prerequisites:** Nyx running on testnet; no wallet in this browser profile.

1. Create a new wallet in Nyx and record only its public key for lookup. Keep
   the throwaway secret private and locally controlled.
2. Do not press the Friendbot button.
3. Open the testnet explorer's account lookup and search the public key.

**Expected result:** Nyx shows the unfunded empty state and offers Friendbot.
The explorer reports no account / not found. There is no on-ledger balance or
reserve yet.

**Explorer verification:** Confirm testnet is selected and the address is not
found. A valid address format alone does not mean an account exists.

**Reset:** The state is already ephemeral. If you fund it accidentally, use a
new throwaway wallet rather than trying to reverse funding.

## Recipe 2: Friendbot-funded account

**Prerequisites:** Recipe 1's new throwaway wallet; public testnet access.

1. On the unfunded wallet dashboard, choose **Fund this account with
   Friendbot** once and wait for Nyx to report success and load balances.
2. If Friendbot reports rate limiting or is unreachable, wait and retry later.
   Do not repeatedly click while a request is pending.
3. Open the testnet explorer for the public key.

**Expected result:** The account exists and has approximately 10,000 XLM from
Friendbot (the exact amount can change). With no subentries, its reserve floor
is two base reserves: 1 XLM at the 0.5 XLM fallback. Available XLM is total
minus the live minimum balance and any selling liabilities.

**Explorer verification:** The account page shows its native balance and
recent funding operation. Nyx's amount may differ slightly from available
because it separates reserved XLM.

**Executed evidence (redacted):** Recipe 1 showed the account as not found
on testnet. After Recipe 2, Nyx showed `9,999 XLM available` and a `1 XLM`
minimum reserve; the [testnet explorer account record](https://stellar.expert/explorer/testnet/account/GCGZHKJL4275WX34CR5CKQEXSGWATSVZ3GB4TKCIWDHGZJCKRMZW6CWA)
showed a `10,000 XLM` starting balance. Public address shown as
`GCGZHK…6CWA`; no secret key is included.

**Reset:** Friendbot normally funds an address once. On testnet reset, check
the address again; if absent, retry Friendbot. If it remains unavailable, make
a fresh throwaway account and repeat.

## Recipe 3: custom-asset trustline with a balance — not yet reproducible

**Status:** Nyx can create a trustline, but it has no asset issuance flow.
The controlled custom-asset-with-balance state cannot be produced end-to-end
with Nyx, Friendbot, and testnet alone. Do not follow this as an executable
recipe until issuance or fixture support described under
[States needing fixtures](#states-needing-fixtures) exists.

**What is currently testable:** Create and Friendbot-fund two throwaway
accounts, then use the holder's Trustlines page to add a zero-balance line for
a chosen code and issuer public key. This verifies only trustline creation;
it does not produce a balance or prove issuance. The issuer account must be
funded before an issuance operation can be submitted.

**Missing step:** A way to issue the custom asset to the holder from the
issuer. An existing public test asset is not a controlled substitute: it
depends on an external issuer and its available balance/distribution.

**Expected result once issuance exists:** The holder has a custom asset
trustline with nonzero balance and sees it in the asset picker. One unsponsored
trustline adds one subentry, raising the minimum to three base reserves: 1.5
XLM at the verified 0.5 XLM testnet reserve.

**Explorer verification once issuance exists:** The holder account page shows
the credit balance line with both asset code and issuer, plus the incoming
payment operation. Verify the issuer address in full.

**Reset/cleanup:** A trustline with nonzero balance cannot be removed. Once
issuance is available, send the asset back to the issuer to zero the line,
then remove it if Nyx supports removal. Otherwise discard both throwaway
wallets. A testnet reset erases both accounts and the trustline.

## Recipe 4: trustline-blocked payment

**Status: not yet reproducible end-to-end with Nyx alone.** The sender must
hold an issued asset and the recipient must lack that exact trustline. Nyx
currently cannot issue the asset, and no deterministic testnet source is
specified. Do not attempt this with an arbitrary asset or recipient. The
missing dependency is an issuance route from Recipe 3 or a repeatable
fixture/mock from [High #72](https://github.com/NoctraHQ/Nyx/issues/72).

**Prerequisites once supported:** A funded throwaway asset holder with a
positive custom-asset balance, plus a funded throwaway recipient without the
matching code-and-issuer trustline.

**Steps once supported:** Start a small payment of that asset from the holder
to the untrusted recipient in Nyx and submit it if Nyx allows review.

**Expected result once reproducible:** Nyx prevents or reports the payment as
blocked because the recipient must add a trustline. The recipient gets no
asset.

**Explorer verification once reproducible:** Confirm the recipient has no
credit operation for the asset. If Horizon returns a transaction hash, open
it on the testnet explorer and inspect its failed status.

**Reset:** Use a fresh recipient or remove a zero-balance trustline after the
test. Testnet reset removes all accounts and lines.

## Recipe 5: failed payment

**Status: not yet reproducible as an on-chain failed transaction with Nyx
alone.** The trustline-blocked attempt in Recipe 4 depends on an asset Nyx
cannot issue. Malformed addresses, invalid amounts, and payments exceeding
spendable funds are rejected locally and have no transaction hash; do not
report these as on-chain failures. High #72 needs to provide a deterministic
failed-submission fixture or Nyx needs a safe repeatable issuance route.

**Available local negative check prerequisites:** A Friendbot-funded
throwaway sender wallet.

**Available local negative check steps:**

1. In **Send**, choose XLM and enter an amount greater than the displayed
   spendable balance.
2. Confirm Nyx blocks review/submission.
3. Search the sender account on the testnet explorer.

**Expected result:** Nyx blocks the action locally. The explorer has no new
transaction because nothing was submitted. This verifies local validation
only; it is not an on-chain failure.

**Explorer verification:** Confirm there is no transaction hash or new
payment operation. A real future network failure should have a hash that can
be inspected on the testnet explorer.

Do not assume a local rejection creates history, and do not send to an
arbitrary address to force failure.

**Reset:** Once the required fixture or issuance route exists, use a fresh
recipient or keep the recipient untrusted between attempts.

## Recipe 6: multi-page payment history

**Status: reproducible in Nyx with manual repetitions; no script or fixture
is required.** It takes at least 21 individually reviewed and confirmed
payments because Nyx has no bulk test-data generator.

**Prerequisites:** Two funded throwaway accounts. Sender has sufficient
available XLM; remember the 1 XLM basic reserve floor at the 0.5 XLM fallback
and transaction fees. Use a controlled recipient.

1. From the sender, use Nyx to send at least 21 small XLM payments (for
   example 0.01 XLM each) to the recipient. Give each a distinct short memo
   such as `qa155-01` … `qa155-21` where supported. Confirm each separately;
   Nyx signs locally. This recipe intentionally uses Nyx rather than scripts.
2. Open activity/history after each handful of sends and wait for Horizon to
   index them; use only the throwaway sender and a controlled recipient.
3. Select **Load more** until older rows appear and then until no more pages
   are available.

**Expected result:** More than one page of rows; loading older rows appends
without duplicates and eventually stops. Each row's transaction link opens
the matching testnet transaction. The sender's available balance decreases
by the amounts and fees but remains above its reserve floor.

**Explorer verification:** The sender's testnet account operations list
contains the distinct payments. Compare memo, amount, and transaction links
with Nyx. Horizon indexing may take a short time.

**Reset:** Testnet resets erase history. Otherwise these transactions are
permanent public testnet history; discard the throwaway wallets after QA.

## States needing fixtures

The manual checklist contains UI and integration cases that cannot be made
reliably with only Nyx and testnet. In particular, custom asset issuance (Nyx
has no issuance flow), trustline-blocked payments and on-chain failed payments
that require an issued asset, scripted very large history, controlled Horizon
outage/429 responses, sponsored reserve combinations, deterministic malformed
Horizon records, account-limit and liability edge cases, and repeatable
transaction/build failures need app support or fixtures/mocks. The 21-payment
history recipe above is possible manually but has no bulk generator. High #72
is the proposed fixture/mock work; High #66 covers the Playwright harness.
Keep those checks in the automated suite or mark them blocked when no fixture
exists. Do not claim an unavailable live state was verified. UI-only
validation errors can be exercised with invalid input but do not produce
on-chain transactions.

## Checklist cross-reference

- [Checklist §1: wallet creation/funding](testing-checklist.md#1-create-a-wallet-and-fund-it):
  Recipes 1–2.
- [Checklist §3: XLM payments](testing-checklist.md#3-send-xlm-between-two-accounts):
  Recipe 2 and the funded accounts in Recipe 6.
- [Checklist §5: custom assets and trustlines](testing-checklist.md#5-add-a-trustline-and-a-custom-asset):
  Recipes 3–5.
- [Checklist §7: history pagination](testing-checklist.md#7-history-and-pagination):
  Recipe 6.
- [Checklist §20: balance reserves](testing-checklist.md#20-balance-breakdown-issue-52):
  Reserve figures and Recipe 3.
