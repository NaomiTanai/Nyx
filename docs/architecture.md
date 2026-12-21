# Architecture

Nyx is deliberately layered: a thin Next.js UI on top of pure TypeScript
Stellar logic. Everything that understands Stellar lives in `lib/stellar/`
and is unit-testable without a browser; everything that understands pixels
lives in `app/` and `components/` and holds no business logic.

Significant decisions are recorded as ADRs. The full list, with status, is
in [docs/adr/README.md](adr/README.md); new ones start from the
[template](adr/template.md).

## Layers

```
┌────────────────────────────────────────────────────┐
│ app/            Next.js routes (page shells only)  │
│ components/     feature components + ui/ tokens    │
├────────────────────────────────────────────────────┤
│ WalletProvider  shared session: keystore state,    │
│                 balances, sign-and-submit          │
│ WalletGate      /create & /unlock redirect rules   │
├────────────────────────────────────────────────────┤
│ lib/wallet/     key material lives HERE, nowhere   │
│                 else                               │
│   keystore.ts   PBKDF2 + AES-GCM encrypt/decrypt   │
│   storage.ts    encrypted blob in localStorage     │
│   session.ts    in-memory key, 5-min auto-lock     │
│   wallet.ts     create/import/unlock/logout flows  │
├────────────────────────────────────────────────────┤
│ lib/stellar/    pure Stellar logic (no React)      │
│   config.ts     network/env selection              │
│   client.ts     Horizon server + request policy    │
│   account.ts    load account, balances, reserves   │
│   reserves.ts   exact minimum-balance math (#52)   │
│   lifecycle.ts  account states + error copy (#35)  │
│   watcher.ts    live cursor watcher + reconcile     │
│   payments.ts   send-tx building, history paging   │
│   trustlines.ts changeTrust building               │
│   streampay.ts  read-only StreamPay stream viewer  │
│   receive-request.ts  receive requests w/ amount lock + expiry  │
│   federation.ts SEP-0002 name*domain resolution    │
│   validation.ts input checks, exact decimals       │
├────────────────────────────────────────────────────┤
│ lib/env.ts      startup schema validation          │
│ @stellar/stellar-sdk (Web Crypto for keystore)     │
└────────────────────────────────────────────────────┘
```

## Repository & contribution boundary map

Routes in `app/` are thin shells over feature components in `components/` and
pure logic in `lib/`. Before opening a PR, check whether a path is a **Safe
contribution zone** or **Maintainer-only** (consistent with
[ADR 0001](adr/0001-self-custody-keys.md), [docs/security.md](security.md),
and [docs/wave.md](wave.md)):

| Area                                  | Key paths                                                                                                                                                                  | Responsibility                                                                       | Contribution policy                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| **App routes**                        | `app/page.tsx`, `/create`, `/unlock`, `/send`, `/receive`, `/trustlines`, `/streams`, `/market`, `/swap`, `/contracts`, `/anchors`, `/status`                              | Thin Next.js page shells & layout (`app/layout.tsx`, `app/globals.css`)              | Safe for UI/a11y/read-only work (keep `/create`, `/unlock`, and signing confirmations intact) |
| **Feature & UI components**           | `components/BalanceList.tsx`, `HistoryList.tsx`, `HistoryDetail.tsx`, `Header.tsx`, `NetworkBanner.tsx`, `components/ui/*`                                                 | Presentation, accessibility, blush design tokens                                     | Safe contribution zone (no direct Horizon/crypto calls)                                       |
| **Read-only Stellar & history logic** | `lib/stellar/history.ts`, `account.ts`, `reserves.ts`, `lifecycle.ts`, `orderbook.ts`, `paths.ts`, `streampay.ts`, `asset-search.ts`, `asset-metadata.ts`, `lib/history/*` | Pure TypeScript Horizon/RPC reads, decoding, formatting, pagination                  | Safe contribution zone (unit tests required)                                                  |
| **Tests & docs**                      | `tests/**`, `docs/**`, `README.md`, `CONTRIBUTING.md`                                                                                                                      | Vitest unit/component suites, ADRs, checklists, onboarding                           | Safe contribution zone (tests for maintainer-only modules are also welcome)                   |
| **Keystore, session & signing**       | `lib/wallet/keystore.ts`, `session.ts`, `storage.ts`, `wallet.ts`                                                                                                          | Key generation, AES-256-GCM/PBKDF2 encryption, in-memory key, auto-lock, XDR signing | **Maintainer-only** (ADR 0001)                                                                |
| **Transaction builders**              | `lib/stellar/payments.ts` (tx building/submit), `lib/stellar/trustlines.ts`                                                                                                | Unsigned XDR construction and Horizon submission                                     | **Maintainer-only** (unit tests welcome)                                                      |
| **Dependencies, build, deploy & CSP** | `package.json`, `package-lock.json`, `next.config.mjs`, `netlify.toml`, `.github/workflows/**`                                                                             | Pinned dependency graph, Content-Security-Policy headers, CI/CD                      | **Maintainer-only** (propose dependency additions in an issue first)                          |

## Module map and data flow

The diagram below is the real tree (`app/`, `components/`, `lib/`), not an
aspiration. Arrows point from importer to imported module, or from a module to
the external system it reaches. A **thick dashed border** marks code that is
maintainer-only per [docs/wave.md](wave.md); 🔒 marks every place a secret
(the `S…` secret key or the wallet password) may exist.

```mermaid
flowchart TD
  subgraph APP["app/ · Next.js routes, page shells"]
    routes["/ · /send · /receive · /trustlines · /market<br/>/swap · /streams · /contracts · /anchors"]
    setup["/create · /unlock<br/>🔒 React state: secret key + password on /create,<br/>password on /unlock, until finalizeWallet / unlock"]
    status["/status"]
  end

  subgraph CMP["components/"]
    feature["feature components<br/>SendForm · BalanceList · HistoryList · TrustlineManager<br/>OrderbookViewer · SwapQuoteExplorer · StreamViewer<br/>ContractInvokeForm · AnchorFlow · AddressBook · Header"]
    prims["ui/ primitives<br/>Button · Card · Input · Badge · Dialog<br/>blush tokens only"]
    gate["WalletGate"]
    provider["WalletProvider · useWallet<br/>public key, lock state, balances,<br/>signAndSubmit"]
  end

  subgraph WAL["lib/wallet/ · the only home of key material"]
    facade["wallet.ts<br/>create · import · unlock · logout"]
    session["session.ts<br/>🔒 decrypted Keypair in module memory,<br/>only while unlocked"]
    keystore["keystore.ts<br/>PBKDF2-SHA256 + AES-GCM"]
    storage["storage.ts<br/>encrypted blob read/write"]
  end

  subgraph STL["lib/stellar/ · UI-free Stellar logic"]
    builders["payments.ts · trustlines.ts<br/>unsigned tx builders, submit, history"]
    reads["account · reserves · orderbook · paths<br/>asset-search · trustline-limits · streampay"]
    pure["config · validation · rational · retry<br/>federation · friendbot"]
    client["client.ts<br/>Horizon server + timeouts"]
  end

  subgraph LIB["other lib/ · UI-free"]
    soroban["soroban/<br/>args · rpc · recent"]
    sep24["anchors/sep24.ts<br/>SEP-24 interactive flow"]
    anchorAuth["anchors/auth.ts<br/>SEP-10 challenge"]
    misc["errors · env · theme · contacts<br/>history/ · account-summary"]
    bills["bills/<br/>planned, README only"]
  end

  horizon[("Horizon")]
  ls[("localStorage")]
  ext[("Soroban RPC · anchor APIs<br/>federation + stellar.toml · Friendbot")]

  routes --> feature
  routes --> soroban
  routes --> provider
  setup --> provider
  setup -->|public API| facade
  setup -.->|constants + error classes, allowlisted| keystore
  setup -.-> session
  setup -.-> storage
  status --> provider
  status --> client
  status -.->|"GET / health ping, no account data"| horizon
  gate --> provider

  feature --> prims
  feature -->|useWallet| provider
  feature --> builders
  feature --> reads
  feature --> pure
  feature -->|refresh-interval constants| client
  feature --> soroban
  feature --> sep24
  feature --> misc

  provider -->|"lock state, signTransactionXdr"| session
  provider -->|"walletStored, logoutWallet"| facade
  provider --> reads
  provider -->|submitSignedTransaction| builders

  facade --> keystore
  facade --> storage
  facade --> session
  session -->|network passphrase| pure
  storage -->|"🔒 AES-GCM ciphertext only (nyx.keystore.v1)"| ls

  builders --> client
  reads --> client
  client -->|"public keys, queries, signed XDR; never secrets"| horizon
  reads -.->|"asset-search: GET /assets"| horizon
  reads -->|"streampay: read-only simulation"| ext
  pure -->|"federation lookups, Friendbot funding"| ext

  sep24 --> anchorAuth
  anchorAuth -->|"signs challenge via signTransactionXdr"| session
  sep24 -->|"JWT-authenticated SEP-24 calls"| ext
  anchorAuth -->|"challenge + signed challenge XDR"| ext
  soroban -->|read-only simulation| ext
  soroban -->|withTimeout| client

  misc -->|"contacts: addresses, no secrets"| ls
  soroban -->|recent contract calls| ls
  sep24 -->|"pending SEP-24 records, no secrets"| ls
  bills -.->|"planned: compiles to SendParams"| builders

  classDef maint stroke-width:3px,stroke-dasharray:6 3
  class keystore,session,facade,storage,builders,provider,anchorAuth maint
```

**Where secrets exist (verified against the code):**

- **At rest:** only as the AES-GCM ciphertext of the encrypted keystore blob
  (`keystore.ts` derives the key with PBKDF2-SHA256), written to localStorage
  under `nyx.keystore.v1` by `storage.ts`. The blob's `publicKey` is stored in
  the clear; it is not secret.
- **In memory, plaintext:** the decrypted `Keypair` in `session.ts` module
  memory, only while unlocked; it is dropped on lock, on the 5-minute
  inactivity timeout, and on tab close. During setup, plaintext also sits briefly
  in route state: `/create` holds the new or imported secret key (shown once
  for backup) and the password until `finalizeWallet` encrypts it; `/unlock`
  holds only the password until `unlockWithPassword` decrypts. Neither screen
  persists them.
- **Never sent to Horizon:** Horizon (and Soroban RPC, anchors, Friendbot,
  federation servers) only ever receive public keys, queries, and
  **signed** transaction XDR. Signing happens in `session.signTransactionXdr`;
  nothing else reads the key.

**Maintainer-only modules** (thick dashed border). Named explicitly in
docs/wave.md: `keystore.ts`, `session.ts`, and the transaction builders in
`payments.ts` / `trustlines.ts`. Covered by its "anything that touches secret
key material, password derivation, or signing" clause: `wallet.ts` (handles
the plaintext key during create/import/unlock), `storage.ts` (the encrypted
key blob), `WalletProvider`'s `signAndSubmit`, and `lib/anchors/auth.ts`
(SEP-10 signing). Build/deploy configuration and the CSP (`next.config.mjs`,
`netlify.toml`) are maintainer-only too but sit outside this diagram.

Edges from routes to `ui/` primitives and `lib/errors.ts` are left out for
legibility; both are imported almost everywhere.

**Known exception to "UI never talks to Horizon directly":** `/status` sends
an unauthenticated `GET /` health ping to the configured Horizon URL with
`fetch` (wrapped in `client.ts`'s `withTimeout`). It carries no account data.

## Module boundaries

These rules are enforced by
[`tests/module-boundaries.test.ts`](../tests/module-boundaries.test.ts), which
runs with `npm test` and needs no extra dependency. It scans every import,
re-export, dynamic `import()`, and `require()` in `app/`, `components/`,
`lib/`, and `tests/`; import-like text inside comments or strings is ignored.

| Rule id                   | Applies to                          | Forbids                                                                                                                         | Type-only imports |
| ------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `lib-ui-free`             | all of `lib/`                       | `react`, `react-dom`, `next`, `qrcode.react` (and subpaths), anything in `app/` or `components/`, `.css`                        | also forbidden    |
| `stellar-no-wallet`       | `lib/stellar/`                      | anything in `lib/wallet/`: builders return **unsigned** transactions                                                            | allowed           |
| `wallet-internals`        | everything outside `lib/wallet/`    | `lib/wallet/keystore`, `lib/wallet/session`, `lib/wallet/storage`; use `wallet.ts` or `useWallet()`                             | allowed           |
| `components-via-provider` | `components/` except WalletProvider | anything in `lib/wallet/`, including `wallet.ts`; go through `useWallet()`                                                      | allowed           |
| `ui-no-network-sdk`       | `app/`, `components/`               | runtime `@stellar/stellar-sdk`; the `horizon` server instance from `lib/stellar/client`                                         | allowed           |
| `tokens-only-styling`     | `app/`, `components/`               | hex / `rgb()` / `hsl()` color literals, Tailwind default-palette classes (`text-red-500`), any stylesheet but `app/globals.css` | n/a               |

Every rule that covers `lib/` already covers the phase-2/3 directories,
`lib/anchors/` (partly built) and `lib/bills/` (README placeholder); new files
there are checked the day they land.

**Type-only imports.** `import type { X } from "…"`, and braces in which every
specifier is `type X`, are erased at compile time and carry no runtime code.
Rules that guard runtime reach (key material, the Stellar SDK in UI) ignore
them; `lib-ui-free` does not, because `lib/` must not depend on React even for
types. A mixed import (`import { type A, b }`) counts as a value import.

Allowed:

```tsx
// components/SendForm.tsx: Stellar logic from lib/stellar, wallet via the provider
import { buildSendTransaction } from "../lib/stellar/payments";
import { useWallet } from "./WalletProvider";

// components/WalletProvider.tsx: type-only SDK import is erased at build time
import type { Transaction } from "@stellar/stellar-sdk";

// app/create/page.tsx: routes use the wallet.ts facade
import { createWallet, finalizeWallet } from "../../lib/wallet/wallet";

// components/ReceiveCard.tsx: colors for non-CSS contexts come from lib/theme.ts
import { BRAND_ROSE } from "../lib/theme";
```

Forbidden:

```tsx
// components/Header.tsx: components never touch session/keystore internals
import { unlockSession } from "../lib/wallet/session"; // wallet-internals, components-via-provider

// lib/stellar/paths.ts: lib/ stays UI-free, even for types
import type { ReactNode } from "react"; // lib-ui-free

// lib/stellar/payments.ts: builders do not sign
import { signTransactionXdr } from "../wallet/session"; // stellar-no-wallet

// components/SendForm.tsx: no SDK or Horizon in the UI
import { TransactionBuilder } from "@stellar/stellar-sdk"; // ui-no-network-sdk

// components/Badge.tsx: tokens only
<span className="bg-[#ff0000] text-red-500" />; // tokens-only-styling
```

**Allowlist.** Legitimate exceptions live in `ALLOWLIST` in the test, each
with a reason and, where possible, the exact symbols permitted; an entry that
no longer matches anything fails the suite, and so does a new symbol imported
through an allowlisted pair. Today it holds:

- **Seams:** `WalletProvider` → `session.ts` (the one UI-to-session seam) and
  `lib/anchors/auth.ts` → `session.signTransactionXdr` (SEP-10 signing).
- **Tests of the modules themselves:** `tests/keystore.test.ts`,
  `tests/session.test.ts`, `tests/storage.test.ts`.
- **Pre-existing, not refactored:** `/create` imports `MIN_PASSWORD_LENGTH`
  from `keystore.ts`; `/unlock` imports `INACTIVITY_TIMEOUT_MS` from
  `session.ts`, `KeystoreCorruptedError` from `storage.ts`, and
  `WalletPasswordError` from `keystore.ts`. All are non-secret constants or
  error classes; a maintainer can re-export them from `wallet.ts` and drop the
  entries.

To add an entry, explain in the PR why the import cannot go through the
public seam. Changing the rules themselves is maintainer work.

Not covered by the check: named CSS colors (`color: "red"`), non-import
runtime calls such as `/status`'s `fetch`, and `e2e/`.

## Data flow (send, as the representative case)

1. `WalletProvider` mirrors `lib/wallet/` state: whether a keystore blob
   exists, whether the session is unlocked, and the current public key.
   `WalletGate` routes to `/create` (no wallet) or `/unlock` (locked), and
   follows the 5-minute auto-lock live. The `AccountResponse` is loaded via
   `account.ts` → `client.ts` → Horizon.
2. `SendForm` collects input and calls `validation.ts` for immediate
   feedback. It never builds XDR itself. A `name*domain` destination is
   resolved by `federation.ts` (debounced, UI-free): the form shows an
   anti-spoof confirmation panel with the full resolved account and domain,
   locks any federation-required memo, and re-resolves on entering review,
   blocking submission if the answer changed since confirmation.
3. On "Review", `payments.fetchBaseFee()` + `estimateFeeXlm()` produce the
   fee estimate shown to the user.
4. On "Confirm", `payments.buildSendTransaction()` re-validates everything
   (destination, amount vs. spendable, memo bytes), builds an **unsigned**
   transaction bound to the network passphrase from `config.ts`.
5. `session.signTransactionXdr()` signs with the in-memory key — the XDR is
   first re-parsed under the configured network passphrase, and the session
   refuses to sign while locked. The key never leaves `lib/wallet/`.
6. `payments.submitSignedTransaction()` posts to Horizon; success returns
   the tx hash (linked to the explorer), failures are translated by
   `describeSubmitError()` into actionable plain language — e.g. the
   recipient must add a trustline first.
7. The dashboard refreshes (rate-limited to ≥10s between polls) and the
   history list re-fetches the first page.

## Key invariants

- **UI never talks to Horizon directly, and only `lib/wallet/` touches key
  material.** All network access goes through `lib/stellar/`, all crypto and
  secret handling through `lib/wallet/`, so behavior is testable and the
  same logic will serve later phases.
- **Validation is centralized** in `validation.ts` and re-applied inside
  transaction builders — the UI cannot bypass it.
- **Every Horizon call** carries an explicit timeout (`client.ts`), so a
  slow network produces an error state instead of a frozen screen. Reads also
  go through `retry.ts` (bounded backoff on 429/5xx); submissions never retry.
- **Amounts are compared in integer stroop-scale** (`BigInt`), never floats.
- **One network config file.** `NEXT_PUBLIC_STELLAR_NETWORK` selects
  testnet/mainnet; env validation fails fast on unknown values.
- **Design tokens are the only palette.** Components use blush tokens and
  `components/ui/` primitives; colors for non-CSS contexts (the QR SVG)
  come from `lib/theme.ts`.

## Where phases 2 and 3 plug in

- **Bill payments (`lib/bills/`)**: a pure module that consumes the same
  `payments.ts` primitives (amount validation, tx building) and adds
  templates/recurrence on top. UI becomes a `app/bills/` route with its own
  feature component; `WalletProvider` is unchanged.
- **Anchor off-ramping (`lib/anchors/`)**: SEP-24/SEP-6 clients are new
  `lib/` modules talking to anchor HTTP APIs (not Horizon), reusing
  `client.ts`'s timeout policy and `env.ts`'s schema style. Auth flows
  (SEP-10) build a challenge transaction and sign it through
  `lib/wallet/session.ts`, the same in-memory path the send flow uses.
- Neither phase should require touching `validation.ts`, `account.ts`, or
  the `ui/` primitives — that is the signal the seams are right.

## Testing strategy

Unit tests mock the `client.ts` Horizon instance, so `payments.ts` tests
build real XDR against the test network passphrase without ever touching
the network. `validation.ts` and `env.ts` are pure and exhaustively
covered. `keystore.ts` tests assert round-trip, wrong-password and
tamper rejection, and absence of plaintext in the blob; `session.ts` tests
cover lock/clear semantics and the inactivity timer with fake timers.
Manual testnet steps live in `docs/testing-checklist.md`.

## ADR — StreamPay companion is read-only; claiming is maintainer work

_Listed in the [ADR index](adr/README.md). This record predates the ADR
process and stays inline here._

- **Status:** accepted (Wave 12, issue #40)
- **Date:** 2026-12-16

### Context

Nyx and StreamPay are companion projects: a user who receives streamed
payments should be able to inspect a stream and know whether anything is
claimable from their Nyx account, without Nyx becoming a second signing
surface prematurely. A claim is a Soroban contract invocation
(`withdraw` / `withdraw_max` on the streaming-payments contract), which is
a different risk class from the classic payments Nyx signs today: auth
entries, simulation-derived footprints and resource fees, and contract
state that can move between the read and the submission.

### Decision

Ship a **read-only** companion panel at `/streams` (a dedicated route, not
a receive-page section: stream lookup has its own input, error states, and
readiness checklist, and it must never sit next to the receive QR where it
could be mistaken for a signing surface). The panel:

- reads one stream by id through `lib/stellar/streampay.ts`, a UI-free
  module with an injectable transport; the production transport is
  read-only Soroban RPC simulation of the contract's `get_stream` view
  function plus token metadata, and tests run offline against fixtures;
- computes accrued/claimable in `bigint` stroops with the contract's own
  accrual formula, stated as-of a ledger time — never the browser clock,
  never ticking;
- presents recipient / trustline / claimable blockers as a checklist, with
  the asset issuer always shown in full;
- deep-links out to StreamPay for claiming, and labels itself read-only.
  No button implies a claim was submitted.

Configuration is deploy-time and testnet-only:
`NEXT_PUBLIC_STREAMPAY_CONTRACT_ID` selects the contract to read (unset =
panel explains it is not configured; Nyx never guesses a contract id) and
`NEXT_PUBLIC_STREAMPAY_APP_URL` enables the claim deep-link. On mainnet the
panel stays disabled until maintainers decide otherwise.

## ADR — Receive requests are asset-specific with amount lock and expiry

_Listed in the [ADR index](adr/README.md). This record predates the ADR
process and stays inline here._

- **Status:** accepted (issue #41)
- **Date:** 2026-12-20

### Context

A receive request lets a receiver share a single copyable string that
locks the asset, an optional exact amount, an optional memo, and an
expiry. Payers can use it to know exactly what to send, and the receiver
can match incoming payments against it.

### Decision

- The contract lives in `lib/stellar/receive-request.ts`, a UI-free module
  with `encodeRequest` / `decodeRequest` / `isExpired` /
  `remainingSeconds` / `classifyMatchingPayment`.
- Encoding is a Nyx-specific pipe-separated payload (`nyx|r|...`).
- Amounts are compared in BigInt stroops, never floats.
- Matching classifies payments as exact / partial / over / wrong-asset /
  wrong-memo / unknown-payment.
- Expiry uses the wall clock; `isExpired` is true once the clock reaches
  `expiresAt`.
- UI lives at `/receive-request` (`components/ReceiveRequestCard.tsx`),
  including a read-only payment watcher that never signs or submits.

### How a maintainer would build claiming (not built here)

Claim construction, signing, and submission are **explicitly assigned to
maintainers**; contributors must not implement them without a maintainer
decision superseding this ADR. The intended shape, when that day comes:

1. **Builder (pure, `lib/stellar/`)**: a `buildClaimTransaction()` beside
   the viewer logic that takes the stream id, an amount (or max), the
   recipient account + sequence, and the configured contract id, and
   returns an unsigned transaction invoking `withdraw(stream_id, amount)`
   or `withdraw_max(stream_id)`. It re-validates recipient, trustline, and
   claimable at build time — the readiness checklist is advisory, never
   the enforcement point.
2. **Simulation**: simulate the invocation against Soroban RPC to obtain
   the footprint, auth entries, and resource fee, then assemble the final
   transaction with those. Simulation-for-submission is part of the claim
   path and is maintainer-only; the read-only viewer's view-function
   simulation must not be repurposed into it silently.
3. **Auth entries**: the recipient's authorization is required by the
   contract; auth entries produced by simulation are signed with the same
   in-memory key path as transaction signing. No other party's auth may
   be requested or stored.
4. **Signing boundary**: unchanged from ADR 0001 — key material stays in
   `lib/wallet/`, the UI never builds XDR, and `session.signTransactionXdr`
   re-parses against the configured network passphrase and refuses while
   locked. `lib/stellar/payments.ts` and session/signing code are not to
   be modified by claim work without maintainer review.
5. **Submission**: through the existing submit path, with failures mapped
   to plain language (see failure modes), and the dashboard refreshed
   afterwards under the usual polling rule.

### Failure modes the claim path must handle

- **State moved between read and submit**: the stream was paused,
  cancelled, topped up, or partly claimed after the panel read it. The
  claimable figure is a snapshot; the contract is the arbiter, and a
  rejected or reduced claim must be explained, not retried blindly.
- **Missing trustline**: the recipient cannot receive the asset; block at
  readiness and again at build time, linking to `/trustlines`.
- **Same-code, different-issuer asset**: a trustline for another issuer's
  asset of the same code never satisfies the check; issuers are compared
  and displayed in full.
- **Simulation/auth failure**: footprint or auth-entry errors surface as
  recoverable, plain-language states — never raw XDR or RPC payloads
  (everything goes through `lib/errors.ts`).
- **Clock skew**: claimable is stated as-of ledger time; a browser clock
  ahead of the ledger must not inflate the figure the user acts on. If the
  latest-ledger lookup fails, the lookup errors out — browser time is
  never substituted and labelled as ledger time.
- **Paused streams**: the current contract exposes no public getter for
  the pause freeze point, so the viewer reports pause state as unknown
  (distinct from known not-paused), warns beside the claimable figure
  that it may read high if the stream is paused, and labels the phase
  "Active (pause state unknown)". If the contract exposes the freeze
  point, the transport should populate it and the warning disappears.

### Consequences

Nyx gains stream visibility with zero new signing surface. The cost is a
deep-link hop to claim, and a viewer whose paused-stream accrual is only
as exact as the contract's public getters allow. Both are preferable to a
half-reviewed claim path in a self-custody wallet.

## Read-only market data: orderbook (#48) and swap quotes (#49)

- `lib/stellar/orderbook.ts` fetches Horizon's aggregated orderbook for a
  held/trusted pair. Prices remain exact rationals (`price_r`), amounts
  BigInt stroops; spread and spread-%-of-mid are rational math, rendered
  rounded half-up at 7 decimals. Level cap: 200 requested, 50 rendered
  per side, truncation counted and labelled. Empty and one-sided books
  are explicit states. The `/market` UI polls visibility-aware (paused
  hidden/locked), labels freshness/staleness, shows full issuers, keeps
  the pair in the URL, and carries indicative-only copy (testnet wash /
  self-trade levels are not trustworthy liquidity). No offers are placed
  or cancelled.
- `lib/stellar/paths.ts` quotes via Horizon strict-send/strict-receive
  path-finding. Effective rate is an exact rational; quotes expire after
  15s and requote; input changes invalidate stale quotes visibly; rapid
  changes can never display a quote for stale inputs (request token).
  No-path, untrusted-intermediate-only, and destination-without-trustline
  are distinct states; unaffordable strict-receive quotes still show,
  marked. Liquidity-pool-share hops are excluded and counted (they are
  not code+issuer assets a Nyx user can trust); muxed accounts do not
  appear as path assets. There is no execution button.

## ADR — Path-payment signing is maintainer work; quotes ship read-only

- **Status:** proposed (Wave 12, issue #49)
- **Date:** 2026-12-18

### Context

Converting between assets is the most requested wallet capability after
payments, but constructing/signing path payments touches the same risk
class as other transaction builders, which are maintainer-reviewed.
Issue #49 ships the read-only half (trustworthy quotes) plus this design
for the signing half, so a maintainer can implement it without
re-deriving semantics.

### Decision

Ship quotes only (`/swap`, `lib/stellar/paths.ts`). Slippage and
deadline are presented as design parameters with plain-language
explanation. No button implies execution. Building, signing, and
submitting path payments, offer management, and changes to
`lib/stellar/payments.ts` / `trustlines.ts` builder internals remain
maintainer-only.

### How a maintainer would build it (not built here)

1. **Quote**: obtain a fresh quote from `fetchPathQuotes` (strict-send or
   strict-receive). A quote older than its 15s expiry must be requoted,
   never executed against.
2. **Bounds from quote + slippage** (exact stroop math, already in
   `paths.ts` and fixture-tested): strict-send sets
   `destination-min = floor(quoted destination × (10000 − bps) / 10000)`
   (`destinationMinStroops`); strict-receive sets
   `source-max = ceil(quoted source × (10000 + bps) / 10000)`
   (`sourceMaxStroops`). Rounding always tightens the bound.
3. **Trustline prerequisites**: destination asset trustline must exist
   (checked at quote time and again at build time; same code, different
   issuer never satisfies it). Intermediate hop assets need no trustline
   for the _user_ (the path payment operation handles hops), but
   untrusted/illiquid hops must be warned about, per the quote states.
4. **Construction**: `pathPaymentStrictSend` / `pathPaymentStrictReceive`
   with the quoted path (code+issuer per hop), source/destination
   amounts, and the bound from step 2; memo rules as in the send flow.
   Re-validate amount vs available (reserves-aware, #52), destination,
   and trustline at build time — the quote UI is advisory.
5. **Deadline**: bound the transaction with time bounds derived from the
   quote expiry (a maintainer-chosen window, e.g. quote expiry + 60s),
   so a stale quote cannot execute late at a moved price.
6. **Signing boundary**: unchanged — key material stays in
   `lib/wallet/`, `session.signTransactionXdr` re-parses against the
   network passphrase and refuses while locked.
7. **Submission**: existing submit path, failures mapped to plain
   language; never auto-retry a signed path payment (double-spend risk
   class, same as payments).

### Failure modes

- **Price moved beyond slippage**: network rejects
  (`op_under_dest_min` / `op_over_source_max` class) — explain that the
  quote expired/moved and offer a requote; never silently widen bounds.
- **No path at execution**: liquidity vanished between quote and submit;
  requote, do not fall back to a different route silently.
- **Missing destination trustline**: block at build time, link to
  `/trustlines`.
- **Insufficient available source** (reserves/liabilities changed):
  re-check with #52 available math at build time.
- **Illiquid/untrusted hops**: warn before signing; the effective rate
  is only as good as the thinnest hop.

### Consequences

Users get trustworthy, expiring quotes and an honest explanation of
slippage today; the signing surface does not grow until a maintainer
implements the steps above.

## ADR — Fee estimator with BigInt stroop display (issue #39)

- **Status:** accepted (Wave 13, issue #39)
- **Date:** 2026-12-18

### Context

Stellar fees are tiny until congestion makes the base fee surge; Nyx users
currently get no context for what a payment will cost or why it might stall.
A read-only estimator using Horizon fee stats gives honest expectations and
prepares a clean interface for maintainers to wire into building later.

### Decision

Ship a **UI-free** fee module at `lib/stellar/fees.ts` that fetches Horizon
`fee_stats`, parses percentiles (p10–p99, mode, last ledger base fee) as
BigInt stroops, and derives three labelled tiers (economy/standard/priority).
The module handles stale data, fetch failure, and absurd values by falling
back to a clearly-labelled base-fee display. The send review area shows the
selected tier's fee in stroops and XLM (exact 7-decimal formatting, no floats),
along with ledger capacity/congestion context and a data-freshness timestamp.

### Interface for maintainers

The estimator exposes a single public function `getFeeTiers()` that returns:

- **tiers**: An array of three `FeeTier` objects, each with:
  - `label`: "economy" \| "standard" \| "priority"
  - `stroops`: `bigint` — the fee in stroops (1 XLM = 10_000_000 stroops)
  - `xlm`: `string` — exact 7-decimal formatting with no floats
  - `percentile`: `number` — the percentile this tier derives from (10, 50, or 99)

- **fresh**: `boolean` — true if the data is fresher than the stale threshold (5 minutes)
- **stale**: `boolean` — true if the data is older than the stale threshold
- **freshness**: `string` — human-readable age, e.g. "42s ago" or "stale"
- **error**: `string | null` — error message when the fetch failed entirely

**Tier derivation logic** (deterministic from fee stats):

- `economy` = max(p10, effectiveBase) — lowest reasonable fee
- `standard` = max(p50, p25, effectiveBase) — typical fee
- `priority` = max(p99, mode, effectiveBase) — high congestion fee

Where `effectiveBase` is the last-ledger base fee if reasonable, or a
conservative sentinel (1000 stroops) when the fetched values are zero
or non-numeric.

- When p50 ≫ base fee (surge), the tiers are visibly different.
- When p50 ≈ base fee (flat network), the tiers collapse gracefully — they
  remain distinct labels but show similar values.

### Failure behaviour

- **Fetch failure** (network timeout, Horizon down): all three tiers fall back to
  a sentinel of 1000 stroops (labelled "base fee (estimated)"), `fresh: false`,
  `stale: false`, `freshness: "fetch failed"`, and `error` set to the Horizon
  error message. The UI should display this as a clearly-labelled base fee.
- **Stale data** (older than 5 minutes): tiers are still derived but
  `stale: true` is flagged so the UI can show a warning banner beside the
  fee display.
- **Absurd values** (zero, overflow, non-numeric in percentiles): those tiers
  collapse to the base fee sentinel with a clear label; other tiers may still
  use valid percentile values.

### How a maintainer would pass the chosen fee into transaction building

1. On the review screen, the UI shows the three tiers and the user selects
   one (e.g. via radio buttons or a dropdown with labels "Economy", "Standard",
   "Priority").
2. The maintainer passes the chosen tier's `stroops` value to
   `payments.buildSendTransaction()` via the `baseFee` parameter.
3. The builder uses `baseFee ?? BASE_FEE` as the transaction fee, so if the
   maintainer passes `undefined`, the protocol base fee is used as fallback.
4. `estimateFeeXlm(operations, baseFeeStroops)` can be used to display the
   estimated XLM cost for the selected tier.

### Failure modes handled by the estimator (not the builder)

- If `getFeeTiers()` returns `error` set, the UI shows the fallback base-fee
  display and does not attempt to build the transaction with an invalid fee.
- If `stale` is true, the UI shows a warning that the fee data may be outdated.
- The builder itself still validates the fee against the network (rejected
  with `tx_insufficient_fee` if the fee was too low at submission time).

## Balance breakdown and minimum-balance math (#52)

`lib/stellar/reserves.ts` is the single source of truth:

```
minimum balance = (2 + subentries − sponsored + sponsoring) × base reserve
available XLM   = total − minimum balance − selling liabilities
available asset = balance − selling liabilities
```

- Subentries are Horizon's authoritative `subentry_count` (trustlines
  including pool-share trustlines, offers, extra signers, data entries);
  composition is derived best-effort for display, offers as the
  remainder. Claimable balances are not claimant subentries.
- Buying liabilities never reduce available (they are amounts set to be
  _received_); subtracting them would double-count.
- Base reserve and base fee are read from the latest Horizon ledger
  (`base_reserve_in_stroops`); on failure the breakdown uses 0.5 XLM and
  is labelled **estimated** everywhere it renders — never silent.
- Reconciliation holds to the stroop before clamping:
  `availableRaw + minimum balance + selling liabilities = total`.
  Negative available clamps to zero with an explicit shortfall.
- Sponsorship (`num_sponsoring` / `num_sponsored`) is included in the
  formula and shown in the breakdown when present.
- Protocol sources: Stellar documentation, "Minimum Balance" and
  "Liabilities" (developers.stellar.org); Horizon account/ledger
  resources for `subentry_count`, `num_sponsoring`, `num_sponsored`,
  `selling_liabilities`, `buying_liabilities`, and
  `base_reserve_in_stroops`.

## Account lifecycle states and Horizon error mapping (#35)

`lib/stellar/lifecycle.ts` is the pure model; components render it and
hold no lifecycle logic of their own. `deriveAccountLifecycle()` takes
the account/reserve data already loaded by `WalletProvider` (balances,
`ReserveInfo`/breakdown, `notFunded`) and returns one state with
headline, description, next action, and exact stroop-derived figures:

- **unfunded** — Horizon has no record and the account was never seen
  funded. Dashboard and Receive explain the starting minimum
  (2 × base reserve), that the address/QR are public and safe to share,
  that the first payment must be account-creating XLM (an issued asset
  cannot arrive first), and offer Friendbot on testnet only. A
  just-funded account that Horizon has not caught up with looks
  identical, so the copy says to refresh before funding again.
- **funded-below-reserve** — XLM total under the minimum balance;
  shortfall is exact, nothing is sendable, top-up or sub-entry removal
  is the action.
- **trustline-blocked** — intent-scoped: adding a trustline without a
  spare base reserve of available XLM (or one already trusted), or
  removing one with a non-zero balance / open-offer liabilities.
  Merely being unable to afford another trustline does not make a
  healthy account "blocked" — that is `canAddTrustline: false` with an
  exact shortfall on a `funded-ok` account.
- **merged-closed** — the account was observed funded in this unlocked
  view and Horizon now reports it missing (the dashboard coordinates
  `previouslyFunded` across Balance/History; Receive/Trustlines track
  their own view; all reset on lock). A 404 cannot prove a merge —
  Horizon lag and the wrong network are indistinguishable — so copy
  states the ambiguity, tells the user to refresh first, and warns
  that funding the address again creates a fresh account without the
  old trustlines. History rows already loaded from Horizon stay
  visible, labelled stale; no rows are ever fabricated, and an
  unfunded account triggers no history fetch at all.
- **funded-ok** — meets its minimum balance, including
  exactly-at-reserve (available 0, explicitly not an error).

Reserve copy is never hard-coded in components: figures come from the
`reserves.ts` breakdown, or from the labelled estimated fallback
(`ESTIMATED_BASE_RESERVE_STROOPS`) when no breakdown exists yet
(unfunded) — always rendered with "(estimated)". Estimated figures
warn in the trustline flow but do not hard-disable submission; the
network is the arbiter if the estimate is stale.

`describeLifecycleError()` is the display mapping for Horizon
failures: it extracts only `result_codes` (never the payload, which
can carry signed XDR), explains transaction/operation codes in
actionable plain language with live reserve figures (destination
unfunded, insufficient reserve for a trustline, removal blocked,
merge blockers, already-exists, …), and only then appends the code as
a support reference — raw codes are never shown unexplained, including
unknown future codes. Known plain messages from existing builders are
rewritten with current reserve figures so stale hard-coded amounts
never reach the screen. Non-lifecycle errors return `null` and callers
fall back to `friendlyErrorMessage()` (`lib/errors.ts`). Send,
Trustlines, and History surfaces all route through this mapping;
submission/retry behaviour itself is unchanged.
