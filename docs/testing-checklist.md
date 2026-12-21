# Manual testing checklist (testnet)

A walkthrough to run against Stellar testnet before each release. You need a
browser with the Nyx dev server running (`npm run dev`) — no extensions.
Nyx is self-custody: it creates its own keys, encrypts them with a password
you choose, and signs locally.

## 1. Create a wallet and fund it

- [ ] Open the dashboard with no wallet stored → you are redirected to
      **/create**.
- [ ] **Create a new wallet** → the screen shows the public key and the
      secret key exactly once, with the backup warning.
- [ ] The **Continue** button stays disabled until "I've saved my secret
      key" is ticked. Save the key somewhere safe for step 9.
- [ ] Choose a password: short (<12 char) input is rejected; the strength
      meter responds; mismatched confirmation blocks the button.
- [ ] **Create wallet** shows "Encrypting your wallet…" for a second or
      two, then lands on the dashboard with the address in the header.
- [ ] The dashboard shows the unfunded empty state with a
      **Fund this account with Friendbot** button. Click it once: it asks
      Friendbot in-app, waits for the balance, and the balance appears
      (~10,000 XLM) with no manual reload. Double-clicking does not send
      a second request.
- [ ] Click it again on the funded account path (or fund twice): the
      already-funded message shows, different from the rate-limited and
      unreachable messages. Locking mid-wait stops the polling.
- [ ] Check DevTools → Application → localStorage: only `nyx.keystore.v1`
      and `nyx.security-log.v1` (the non-sensitive activity record, see
      §22) exist, and neither JSON contains an `S…` secret key, the
      password, an address, or an amount.

## 2. Lock and unlock

- [ ] Click **Lock** → immediately routed to **/unlock**, which shows the
      stored account's short address.
- [ ] Wrong password → generic "Could not unlock this wallet with that
      password." message; no detail about why.
- [ ] Correct password → back on the dashboard, balances reload.
- [ ] Reload the page (F5) → routed to /unlock again (the key is
      memory-only).
- [ ] Leave the tab idle for 5+ minutes → auto-lock routes to /unlock.

## 3. Send XLM between two accounts

- [ ] Open a second browser profile (or log out and import a second key —
      see step 9) and fund it too.
- [ ] In Nyx: Send → destination = account 2's `G…` address, asset = XLM,
      amount = `25`, memo = `hello nyx` → **Review payment**.
- [ ] Confirm the review screen shows the right destination, amount, memo,
      and a fee of ~0.0000100 XLM. Nothing is signed until you confirm.
- [ ] **Confirm and send** → success screen shows a tx hash and a working
      explorer link.
- [ ] Dashboard activity lists the sent payment in deep neutral with the
      memo; account 2 shows it received in muted green.
- [ ] Available XLM reflects the reserve note (1 XLM base + 0.5 per
      trustline).

## 4. Negative send checks

- [ ] Destination `g…lowercase` or wrong length → inline validation error,
      button blocked.
- [ ] Amount `1.12345678` (8 decimals) or `0` or `-3` → inline error.
- [ ] Amount above spendable balance → error names the spendable amount.
- [ ] Memo of 29+ characters → byte-length error.
- [ ] Lock the wallet (5-minute idle) while the send form is open → routed
      to /unlock; after unlocking, nothing was signed and the form is
      intact.

## 5. Add a trustline and a custom asset

- [ ] Trustlines page → add a code like `TEST` with an issuer you control
      (create a throwaway asset account with Nyx in another profile +
      Friendbot and issue to it, or use a known test asset issuer).
- [ ] Confirm the trustline appears in the list with balance 0 and a
      working **Remove** (zero balance) flow.
- [ ] From the issuer account, send some `TEST` to your main account.
- [ ] Back in Nyx: balance row for `TEST` appears after refresh; Send's
      asset dropdown now offers it, with the issuer shown.
- [ ] Send `TEST` to account 2 **before** it trusts the asset → the network
      rejects; Nyx shows the specific "recipient must add a trustline
      first" message (not a raw XDR error).
- [ ] Account 2 adds the trustline, receive works, history updates.

## 6. Receive

- [ ] Receive page: public key matches the header and the one shown at
      creation; copy button gives "Copied!"; QR scans into a Stellar app as
      the same key.
- [ ] Send to that address from account 2 → arrives, activity shows the
      received row in green.

## 7. History and pagination

- [ ] With >20 payments, **Load more** appends older rows without
      duplicates and eventually stops.
- [ ] Each row links to the right transaction in the explorer.

## 8. Log out and import (backup round-trip)

- [ ] Click **Log out** → confirmation dialog names the account, warns
      the wallet will be deleted from this browser, explains Lock keeps
      the stored wallet, and the danger button stays disabled until the
      acknowledgement is ticked. Cancel, Esc, and clicking the backdrop
      each close it without logging out, and focus returns to **Log out**.
- [ ] Open **Log out**, tick the acknowledgement, then let auto-lock fire
      (or lock from another tab) → after unlocking, the dialog is closed,
      not reopened pre-ticked. Opening **Log out** again starts unticked
      with the danger button disabled.
- [ ] Confirm → routed to /create and localStorage no longer has
      `nyx.keystore.v1`.
- [ ] **Import an existing secret key** with the key saved in step 1 and a
      new password → the same address reappears with its balances intact.
- [ ] Import with a malformed key (wrong prefix/length) → inline error,
      nothing stored.

## 9. Environment guard

- [ ] Set `NEXT_PUBLIC_STELLAR_NETWORK=devnet` in `.env.local`, restart →
      app fails immediately with the "Supported networks: testnet, mainnet"
      message.

## 10. Mainnet switch (config only)

- [ ] Set `NEXT_PUBLIC_STELLAR_NETWORK=mainnet`, rebuild; Horizon URL,
      passphrase, and explorer links all follow (no Friendbot link on
      mainnet). The stored keystore blob is network-independent — the same
      wallet unlocks on either network.

## 11. Content Security Policy

- [ ] With a production build (`npm run build && npm start`), check
      DevTools → Network → document response headers: the
      `Content-Security-Policy` header is present and the app works with it
      (no console CSP violations on any page).

## 12. Property / fuzz validation suite (automated)

`tests/validation.fuzz.test.ts` asserts invariants over ~20k seeded,
generated inputs (no fuzzing dependency; a mulberry32 PRNG drives the
corpora). CI runs the fixed default seed; the seed is printed on every run
and any failure replays exactly with
`NYX_FUZZ_SEED=<n> npm test -- tests/validation.fuzz.test.ts`.
Runtime budget: the fuzz file itself stays under ~2s (measured ~1.2s);
if a new invariant pushes it past that, cut case counts, not coverage.
No test builds or submits a real transaction.

Invariants under test:

- **Amounts** round-trip exactly at 7-decimal precision
  (`stroopsToAmount` ∘ `toStroops` is the identity up to int64-max
  stroops, `922337203685.4775807`); zero is representable but not a valid
  payment amount.
- **Malformed amounts are rejected, never coerced**: negative, plus sign,
  exponent notation, thousand separators, excess precision, Unicode/fullwidth
  digits, and generated junk mutations of valid amounts.
- **Exact arithmetic**: `compareAmounts` is antisymmetric and agrees with
  stroop order; `subtractAmounts` floors at zero; `isAmountWithinBalance`
  never allows more than the spendable balance.
- **Addresses** validate checksum and format: random ed25519 keys pass,
  flipped-checksum, secret (`S…`), muxed (`M…`), and lowercase strkeys fail.
  Validation checks format only — a valid-but-unfunded destination is an
  existence question for Horizon, not the validator.
- **Memos** are limited in UTF-8 bytes (28), not characters, including
  multibyte, null-byte, and RTL-override input.
- **Trustline asset codes** validate iff 1–12 ASCII alphanumerics;
  lowercase is a distinct asset, never normalised.

Known gap pinned by the suite: `isValidAmount` has no upper bound, so
amounts above int64-max stroops pass validation and only fail inside the
SDK operation builder. Proposed for maintainer review.

## 13. StreamPay companion (read-only stream viewer)

Requires a deployment configured with `NEXT_PUBLIC_STREAMPAY_CONTRACT_ID`
(and optionally `NEXT_PUBLIC_STREAMPAY_APP_URL`) on testnet, plus a known
testnet StreamPay stream paying the Nyx account. Record the stream id,
contract id, and ledger time used when this walkthrough is run.

- [ ] Streams tab → panel is labelled **Read-only**; no button implies a
      claim can be submitted from Nyx.
- [ ] Enter the known stream id → sender, recipient, asset code with the
      issuer in full, total, streamed-so-far, already claimed,
      claimable-now, start/end, and phase all render; amounts show exactly
      7 decimal places and an "as of ledger time" line is stated.
- [ ] Wait a minute without touching anything → figures do not tick.
      **Refresh** re-reads and the as-of ledger time advances.
- [ ] Claim-readiness checklist: recipient, trustline, and claimable each
      show pass/blocked accurately for the connected account.
- [ ] Look up a stream paying a **different** recipient → recipient check
      blocks and nothing suggests the connected account can claim it.
- [ ] Stream in an asset with no trustline → trustline check blocks and
      links to the trustlines page; same code from a different issuer
      still blocks, with both issuers shown in full.
- [ ] Malformed id (`abc`, `4.2`, empty) → inline error, no lookup.
      Unknown numeric id → "no stream exists" error, not zeroes.
- [ ] Claim deep-link (when `NEXT_PUBLIC_STREAMPAY_APP_URL` is set) opens
      the stream in StreamPay; Nyx itself signs and submits nothing.
- [ ] With the contract id unset, the panel explains it is not configured;
      on a mainnet build it explains the companion is testnet-only.

## 14. Federated addresses (SEP-0002)

Automated coverage is `tests/federation.test.ts` (mocked fetch/toml
fixtures: success, cache expiry, and every rejection class — wrong-domain
toml, bad checksum, oversized memo, redirect to http, homograph domain,
muxed account, id/hash memo). The resolver was also smoke-tested live
against real domains during development: a name the domain does not know
maps to the "doesn't know the name" message, a domain with no federation
endpoint maps to the "doesn't offer federation lookups" message, and a
homograph domain is rejected before any fetch. A known-account resolution
plus testnet payment still needs the manual run below — it requires a real
federated account whose owner can confirm receipt and memo.

- [ ] Send → destination = a known testnet federated address
      (`name*domain`) → after a short pause the confirmation panel shows
      the full resolved `G…` account, the domain, and any required memo.
- [ ] **Review payment** stays blocked until the confirmation checkbox is
      ticked; editing the destination clears the confirmation.
- [ ] If the federation answer carries a memo, the memo field shows it
      locked with the explanation, and the review screen repeats it as
      required/locked. The payment lands with that memo attached.
- [ ] Destination with a lookalike domain (non-ASCII letter) → rejected
      with the lookalike warning, no lookup sent.
- [ ] Destination `name*example.com:8443` (port) or with credentials →
      invalid-domain error, never treated as a raw address.
- [ ] Unknown name at a real federation domain → "doesn't know the name"
      message; domain without federation → "doesn't offer federation
      lookups" message.
- [ ] Confirm a resolution, wait over a minute on the review screen, then
      confirm → the lookup is re-checked before signing; if the answer
      changed, submission blocks and demands re-confirmation.

## 15. Asset search (issue #51)

Automated coverage is `tests/asset-search.test.ts` (mocked Horizon: ranking,
copycat grouping, confusables, secret rejection, pagination, truncation,
priority-lookup gating/failures/skips, home-domain rejection, outage
fallback, abort). The manual pass below is for the rendered UI, which the
unit suite does not cover. Use DevTools → Network to confirm where requests
go; asset search must only ever call the configured Horizon `/assets`.

- [ ] Search a code with copycats (e.g. a popular code on testnet): every
      result shows the **full** issuer, a copycat warning, trustline count
      (or "unknown"), and home domain labelled **"Self-declared home domain
      (unverified)"** — or "Home domain unknown (none self-declared)".
      Nothing is labelled official/verified anywhere.
- [ ] An issuer you already have a trustline to is labelled **"Already
      trusted"** (never "Pinned by you") and **still shows the copycat
      warning** when other issuers share the code.
- [ ] Case sensitivity: searching `usdc` and `USDC` are different searches;
      case variants in results stay distinct rows and are warned about,
      never merged into the exact-case asset.
- [ ] `CODE:ISSUER` with the exact issuer resolves to that one asset;
      the same code with a different (valid) issuer says not-found and
      names the code/issuer checked; a raw `G…` issuer lists only that
      issuer's assets.
- [ ] Paste a secret-shaped string (`S…`, and `USDC:S…`): immediate warning,
      **no network request** in DevTools, and the secret never appears in
      the page, console, or any URL.
- [ ] Paste a code with a lookalike character (e.g. `USD` + Cyrillic `С`):
      rejected with the lookalike message, not converted to `USDC`, no
      request sent.
- [ ] Selecting a result does not fill the add-trustline form: first a
      confirmation panel naming the exact full issuer appears, **Use this
      asset** stays disabled until the "I confirm the issuer is exactly…"
      checkbox is ticked, and only then are code+issuer filled in. Changing
      the search text clears the selection/confirmation.
- [ ] Rapid typing / editing mid-search: stale results for the previous
      query never flash or linger; "Searching…" shows while in flight.
- [ ] Truncation honesty: search a code with more matches than the cap
      (or throttle Horizon) → a notice says more matches exist and to paste
      `CODE:ISSUER`; the list never silently ends. If a pinned/already-
      trusted issuer could not be checked directly (lookup limit or
      failure), the notice says so and that one may be missing.
- [ ] Horizon outage (DevTools offline / block the Horizon host): visible
      "discovery unavailable" notice with curated-only results (none as
      shipped) — not a silent empty list and not stale results presented
      as current.
- [ ] A result whose declared home domain contains spoofing characters
      (bidi/zero-width/space — needs a crafted fixture or unit test, see
      `tests/asset-search.test.ts`) shows the domain as unknown, never a
      cleaned-up version of it.

## 16. Trustline limits dashboard (issue #53)

- [ ] Headroom = limit − balance − buying liabilities; selling liabilities
      reduce "Available to send", not headroom. Near-limit (≥90%), full,
      over-limit, zero-limit (closed), unlimited, and unauthorised /
      maintain-liabilities-only states read correctly in text (not colour
      alone), with sort/filter behaving and counts matching the rows.
- [ ] Freshness label **ticks**: leave the page open untouched — "Updated
      just now" becomes "Updated 1 minute ago", then keeps counting
      minutes, without any interaction or refetch.
- [ ] Lock, log out, or force a refresh error (block Horizon, then
      refresh): the previous fetch time does not survive — after unlocking
      again the label reflects only the new fetch, and a failed refresh
      never leaves stale data labelled fresh.

## 17. Anchors (SEP-24) and E2E harness

- [ ] Anchors page on testnet shows Stellar's practice test anchor
      labelled testnet-only / no real cash (SRT only), and offers no way
      to add an anchor by typing a domain; on mainnet it shows the honest
      unconfigured state. (Adding an anchor is a maintainer-reviewed code
      change; see docs/security.md, including the deliberate `noopener`
      exception scoped to the testanchor.stellar.org origin.)
- [ ] With the practice test anchor: deposit/withdraw launch,
      leaving-Nyx interstitial, callback tx-id persists across reload,
      and a callback from a different origin/window is ignored.
- [ ] Playwright harness: see docs/e2e-playwright.md — `@playwright/test`
      1.66.0 exact-pinned (maintainer-approved, Chromium only, no CI
      change in this PR); suite passes 3× locally with failure artefacts.

## 18. Orderbook viewer (issue #48, read-only)

Automated: `tests/orderbook.test.ts` (normal/empty/one-sided/large/
repeating-decimal fixtures, exact spread, reciprocal swap). Live Horizon
comparison recorded 2026-12-18 during development (public testnet,
read-only API, not a UI pass): XLM/USDC
(`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) best bid
0.1080000, best ask 0.1188000 — the parser reproduces these rationals
exactly from the recorded fixture shape.

- [ ] Market tab → pick a held/trusted pair → bids/asks match Horizon
      `/order_book` for the same pair; full issuers shown; pair in URL
      survives reload/share.
- [ ] Swap pair direction → prices invert; empty/one-sided pair shows the
      explicit state, not zeroes; stale label appears after 30s hidden.
- [ ] Polling pauses while tab hidden or wallet locked.

## 19. Swap quote explorer (issue #49, read-only)

Automated: `tests/paths.test.ts` (multi-hop, no-path, trustline,
untrusted-only, pool-share exclusion, boundary, slippage bounds). Live
Horizon comparison recorded 2026-12-18 (read-only API): strict-send
10 XLM → USDC (issuer above) returned destination 22.2679888 with an
empty path — note this routes through pool liquidity and need not match
the orderbook mid-price; the UI displays Horizon's amounts verbatim.

- [ ] Swap quotes tab → quote a liquid pair; hop-by-hop path, rate, and
      expiry countdown show; expiry requotes; editing inputs discards the
      old quote visibly; no execution button exists.
- [ ] Destination without trustline, no-path pair, and unaffordable
      strict-receive each show their distinct state.

## 20. Balance breakdown (issue #52)

Automated: `tests/reserves.test.ts` (subentry mixes, liabilities,
exactly-at-minimum, sponsorship, base-reserve change, clamping).

- [ ] Dashboard → available vs total per asset; expand "Why isn't it all
      available?" → components reconcile to the total; estimated label
      appears only when the ledger read fails (block Horizon to check).
- [ ] Send form shows available-to-send context; amount above available
      is blocked naming the available amount.

## 21. Component test suite (issue #86)

`tests/components/` runs on existing tooling only — vitest + jsdom +
ReactDOM `act`, already in devDependencies. **No new devDependency was
added**; Testing Library would need recorded maintainer approval first
(the issue's approval gate). Queries are by role/label/text via
`tests/components/helpers.tsx`, never by CSS class or snapshot, so
blush-token changes cannot break selectors. Wallet/Horizon are mocked at
the component boundary; no real seeds; offline and deterministic (no
sleeps — microtask flushes and explicit promise resolution).

Coverage: SendForm validation/submit-disabled/announced errors/
exactly-once confirm + available context; BalanceList
native/issued/zero/loading/empty/error + breakdown; HistoryList
loading/empty/error/rows/pagination/async-after-unmount; WalletGate
checking/locked/none/unlocked/public-path, auto-lock transition with no
protected flash.

Verified during development: deliberately breaking a validation rule
(memo limit 28 → 2800 bytes) made the SendForm memo test fail; reverted.

Adding a component test: create `tests/components/<name>.test.tsx` with
`// @vitest-environment jsdom` on line 1, mock `WalletProvider` (and any
Horizon module) with `vi.mock` + a mutable state object, render via
`createHarness()`, and assert on roles/labels/text.

## 22. Security activity log, shared device (issue #25)

Automated: `tests/security-log.test.ts` (allowlist/hostile fields,
unknown types, rotation count+byte bounds, corruption, quota/private
mode swallowed, clear, subscriptions) and
`tests/components/security-activity.test.tsx` (locked gate, empty /
corrupted / list states, clear flow). The manual pass below is the
shared-device story those suites cannot tell: one browser profile,
two people in sequence.

- [ ] Person A creates/unlocks a wallet, locks it, unlocks again, and
      downloads the account summary from **Status**. The **Security
      activity** card lists those events in plain language, newest
      first, with device-clock times, and no address, amount, password,
      or secret anywhere in the list or in `nyx.security-log.v1`
      (DevTools → Application → localStorage).
- [ ] Person A locks the wallet and hands the device over. Person B,
      without the password, cannot see the activity: the status page
      routes to /unlock, and nothing on the locked screens shows
      entries, counts, or when the wallet was last used. (Known limit,
      stated in docs/security.md: B could still read the raw
      localStorage value in DevTools — it contains only event types
      and times.)
- [ ] Person A unlocks, clicks **Clear security activity**, and reads
      the confirmation: it says clearing removes this browser's copy
      only, cannot remove screenshots/copies/backups, and new activity
      is recorded again. Cancel keeps the entries; **Confirm clear**
      empties the list and removes `nyx.security-log.v1`.
- [ ] Person A uses the wallet again (lock/unlock) → new entries
      appear; the cleared history does not come back.
- [ ] Person A logs out (backup acknowledgement ticked) → both
      `nyx.keystore.v1` and `nyx.security-log.v1` are gone. Person B
      creates their own wallet on the same profile and opens Status:
      the activity list shows only B's own setup event, none of A's
      usage pattern.
- [ ] Corruption check: with the wallet unlocked, edit
      `nyx.security-log.v1` in DevTools to `{damaged`, reload Status →
      the card says some activity could not be read (not a silent empty
      list), and clearing removes the damaged value.
- [ ] Clock honesty: the card states times come from this device's
      clock and the record is a reminder, not proof — changing the
      device clock and unlocking produces an entry at the new (wrong)
      time rather than anything server-verified.
- [ ] Failed-unlock counting: a wrong-password attempt appears in
      the list after unlocking, and unlock behaviour is identical
      either way — no lockout or delay after repeated failures.

## 23. Issuer metadata via stellar.toml (issue #45)

Automated: `tests/asset-metadata.test.ts` (exact code+issuer matching,
same-code/different-issuer and duplicate-entry rejection, malformed and
oversized TOML, http/cross-host/opaque redirects, http and cross-domain
images, script/bidi/huge fields, TTL cache, stale-on-error, domain
change invalidation — all with mocked fetch and clock). The manual pass
below is the live testnet check those fixtures cannot do.

- [ ] On testnet, hold/trust an asset whose issuer sets a home domain
      publishing a `stellar.toml` with a matching `[[CURRENCIES]]` entry
      (name/desc/image) and `[DOCUMENTATION]` org fields. Dashboard and
      Trustlines rows first render bare (code+issuer), then gain the
      name, description, organisation, and 32×32 logo, labelled
      "Issuer-declared via \<domain\> — unverified". Balances and
      trustline actions are usable before the metadata arrives.
- [ ] An asset whose issuer has no home domain, an unreachable domain, or
      a domain without `/.well-known/stellar.toml` (check the Network
      tab) stays bare with no error, spinner, or layout breakage.
- [ ] Same code, different issuer (e.g. a self-issued copycat of the
      asset above with no home domain): the copycat row shows **no**
      borrowed name/logo, and both rows keep their full issuers visible.
- [ ] Network tab: the only metadata requests are
      `GET https://<home-domain>/.well-known/stellar.toml` (no cookies,
      no `Referer`) and the logo from the same registrable domain;
      reloading within the hour re-reads the issuer account but does not
      refetch the TOML.
- [ ] Stale label: after metadata has loaded, block the home domain in
      DevTools (Network → request blocking), wait out or force cache
      expiry (reload after 1 hour, or temporarily lower
      `ASSET_METADATA_TTL_MS` in a dev build), and reload — the row shows
      the cached metadata labelled "cached copy, refresh failed
      (stale)", not fresh-looking metadata and not an error.

## 24. Account lifecycle states (issue #35)

- [ ] Create a fresh wallet, unlock unfunded — dashboard shows
      "Account not funded yet", minimum starting balance (estimated
      label where applicable), address, Friendbot button; Receive shows
      the same warning above the QR and links to the dashboard faucet.
- [ ] Fund via Friendbot — balance appears after refresh/polling; if
      Horizon lags, Refresh recovers without re-funding.
- [ ] Send XLM down to exactly the minimum balance — dashboard shows
      "exactly at the minimum balance", 0 available, no error.
- [ ] Try adding a trustline with less than one base reserve
      available — Trustlines explains the reserve shortfall and
      blocks/warns; top up and retry succeeds.
- [ ] Hold a non-zero issued balance — its trustline explains why it
      cannot be removed yet; clear to zero, removal succeeds and the
      reserve drops.
- [ ] Send to a never-funded G-address — the error explains the
      destination must first be created with the starting minimum, with
      no raw Horizon code standing alone.
- [ ] Merge/close the account from another client while the dashboard
      is open, then Refresh — dashboard/history show "Account no
      longer found" with lag/wrong-network ambiguity, prior history
      labelled stale, and funding again is warned as creating a fresh
      account.

## 25. Display preferences (issue #147)

- [ ] Dashboard and Status show the Display card. Pick Large text and
      Compact density, reload: both choices stick on dashboard, send,
      receive, trustlines, unlock, and history, with no flash of the
      default size on reload.
- [ ] Large text + Comfortable at 320px wide: no horizontal scroll,
      addresses wrap with copy still reachable, primary actions reachable.
      Repeat with browser zoom at 200% and a long asset code.
- [ ] Compact density: buttons, inputs, and radio rows stay at least
      44px tall; Tab through dashboard and send at the largest setting
      and confirm the focus ring is always visible.
- [ ] Corrupt `nyx.display-preferences.v1` in localStorage (bad JSON,
      then a wrong version): reload falls back to default text and
      comfortable density. Clearing site data resets the same way and
      never changes lock/session state.
- [ ] Lock the wallet with Large text set: unlock screen uses the large
      text and shows no wallet content beyond the stored account hint.

## 26. Dashboard accessibility audit (WCAG 2.2 AA, issue #75 / backlog #14)

Scope: dashboard screen (`app/page.tsx`, `app/layout.tsx`, `app/globals.css`,
`Header`, `BalanceList`, `HistoryList`, `HistoryDetail`, `NetworkBanner`,
`WalletGate`, `Button`, `Badge`). Routes outside the dashboard remain a
separate follow-up audit.

### Audit method

- Static semantic, ARIA, heading, landmark, and keyboard-interaction review
  across all dashboard components.
- Relative luminance contrast calculations (WCAG 2.2 §1.4.3, normal text ≥
  4.5:1) against the blush palette in `tailwind.config.ts`.
- Reflow/target-size inspection at 320px/360px and 200% zoom, plus
  reduced-motion and forced-colors media query verification.
- Note on automated tooling: no automated checker (`axe-core` / `vitest-axe`)
  was added because adding a new dependency requires maintainer approval first.

### Measured contrast ratios (before → after)

| Token / pairing                                                                               | Before               | After     | AA (4.5:1) |
| --------------------------------------------------------------------------------------------- | -------------------- | --------- | ---------- |
| Primary button (`white` on `blush-500` → `blush-600` `#C24B5B`)                               | 3.55:1 (fail)        | 4.60:1    | Pass       |
| Secondary button & blush badge (`blush-600` → `blush-700` `#A63B49` on `blush-100` `#FBE9EC`) | 3.91:1 (fail)        | 5.24:1    | Pass       |
| Inline links/actions on white (`blush-500` → `blush-700` `#A63B49` on `#FFFFFF`)              | 3.55:1 (fail)        | 6.15:1    | Pass       |
| Received amount & success badge (`#3E8E63` → `#2E744F` on `#FFFFFF`)                          | 4.10:1 (fail)        | 5.56:1    | Pass       |
| `dim` (`#7A6568`) on `#FFFFFF` / `blush-50` / `blush-100`                                     | 5.65 / 5.45 / 4.84:1 | unchanged | Pass       |
| `ink` (`#2B1F21`) on `#FFFFFF` / `blush-50` / `blush-100`                                     | >13:1                | unchanged | Pass       |
| `danger` (`#B3261E`) on `#FFFFFF`                                                             | 6.25:1               | unchanged | Pass       |

### Remediations landed

- Added a keyboard-accessible **Skip to main content** link (`app/layout.tsx`)
  targeting `#main-content`.
- Added a screen-reader `<h1>Wallet dashboard</h1>` in `app/page.tsx` so the
  dashboard heading hierarchy is `h1 → h2 → h3`.
- Added distinct `aria-label`s to desktop (`Primary navigation`) and mobile
  (`Mobile navigation`) `<nav>` landmarks and `aria-current="page"` on active
  tabs in `Header.tsx`; named `NetworkBanner` as `role="region"`.
- Added non-color text badges (`Received`, `Sent`, `Failed`, `Self`,
  `Indirect`) to every history row so meaning never relies on colour alone.
- Added `role="status" aria-live="polite"` announcements for dashboard refresh,
  copy actions, and pagination; `role="alert"` for error banners.
- Added `@media (prefers-reduced-motion: reduce)` and
  `@media (forced-colors: active)` rules in `app/globals.css`.

### Known issues / follow-ups

- Full-app accessibility audit beyond the dashboard (`/send`, `/receive`,
  `/trustlines`, `/swap`, `/contracts`, `/anchors`) is tracked separately.
- Automated `axe-core` / Playwright accessibility regression checks should be
  proposed in an issue for maintainer dependency approval.

### Manual verification checklist

- [ ] Press Tab from the top of the page → **Skip to main content** becomes
      visible and moves focus to `<main>` when activated.
- [ ] Tab through Header, NetworkBanner, BalanceList, Refresh, HistoryList
      (Details, Copy receipt, Load more / Retry) → logical order, always-visible
      focus ring, no keyboard traps.
- [ ] Screen reader (VoiceOver / NVDA) announces balances, direction badges,
      copy/refresh outcomes, and error alerts.
- [ ] Resize to 320px / 200% zoom → no horizontal overflow, controls remain
      reachable and ≥44px tall.

## 27. Soroban transaction inspector (issue #69)

Automated coverage is `tests/soroban-inspect.test.ts` (fixture XDRs:
decoding, every risk rule triggering and non-triggering, fee-bump,
nested auth depth bound, exotic ScVal keys, cannot-review states,
component rendering) and `tests/components/soroban-tx-preview.test.tsx`
(live-ledger wiring with mocked fetch: near-expiry/expired against the
fetched ledger, loading and unavailable/wrong-network states that do not
block review, explicit-ledger prop disabling the fetch, pasted XDR never
sent). Manual pass:

- [ ] Contracts page → paste a Soroban invocation envelope XDR → call,
      authorisations, footprint, and fees sections decode; raw XDR
      view/copy works; there is no sign/approve/submit affordance. The
      only network requests in DevTools are the read-only RPC
      `getHealth`/`getLatestLedger`/`getNetwork` checks, and the status
      line names the current ledger expiry was checked against.
- [ ] Block the RPC endpoint → the review still renders and the status
      line says authorisation expiry could not be checked (unknown, not
      safe).
- [ ] Paste garbage / a classic payment envelope → explicit
      "Cannot fully decode" state, no partial preview presented as safe.
- [ ] Auth entry for another account, expired/near-expiry auth, write
      footprint on a held asset contract, and a fee above threshold each
      show a plain-language warning with technical detail.
- [ ] Mixed transaction (invocation + classic operations, e.g. a payment
      or account merge): every non-Soroban operation is decoded and listed
      under "Other operations in this transaction" with a mixed-transaction
      warning; an operation type Nyx cannot decode blocks review entirely.
- [ ] Auth entry with delegate signers: delegates (including nested) are
      listed by address with a danger warning.

## 28. Submitted-transaction status tracking (issue #74)

Automated coverage is `tests/tx-status.test.ts` (mocked Horizon sequences:
404→confirmed, failed result codes, timeout/unknown, prune/cap, lock
stop, history reconciliation). Manual pass on testnet:

- [ ] Send a payment → status shows pending, then confirmed, and the
      history row is highlighted as tracked/confirmed.
- [ ] Reload mid-pending → tracking resumes and resolves; resolved items
      are pruned and storage stays capped (`nyx.tx-status.v1`, no secret).
- [ ] Force a failure (e.g. recipient without trustline) → failed state
      with a plain-language reason, not endless pending.
- [ ] Lock while pending → polling stops; only hash-level status remains.
      Unlock → polling resumes and resolves (poll registry regression:
      entries changes/re-renders must neither kill nor duplicate a poll).
- [ ] Tracked submissions belong to the submitting account: another
      wallet on the same browser sees none of them, and logout erases
      `nyx.tx-status.v1` entirely.
- [ ] A failed tracked transaction shows a failed badge in history, never
      "confirmed".
- [ ] Nothing ever auto-resubmits: a failed/unknown transaction requires a
      fresh, user-confirmed send.

## 29. Guided backup verification (issue #29)

Automated coverage is `tests/backup-verification.test.ts` (flag storage,
create/later checks, component rendering asserting no secret in DOM).
Manual pass:

- [ ] Create a wallet → after the one-time secret display, verification
      requires typing the secret from the offline backup (masked, paste
      disabled by policy so it proves the recorded backup). Wrong entries
      count toward the attempt limit; exhausting it pauses verification
      without locking the user out of the new wallet.
- [ ] Skip → creation completes only after the explicit skip, the header
      shows "Backup unverified — verify", and Status → Backup
      verification offers the later-verify path.
- [ ] Later-verify with the correct backup clears the indicator; the
      input is cleared on lock/navigation and never appears in
      localStorage, the DOM after entry, console, or network.
- [ ] Copy warns against screenshots/photos/cloud notes and states Nyx
      will never ask for the secret key. Fully keyboard/screen-reader
      operable (labels, aria-live errors).
- [ ] Maintainer confirms no new secret-display or secret-handling
      surface was introduced (later-verify derives the public key from the
      re-entered secret in memory only).

## 30. Lock-state invariant matrix (issue #21)

Automated coverage is `tests/lock-invariants.test.ts` over the pure
decision table in `lib/wallet/gate.ts` (mocked fetch counters, no real
timers/network; failure messages name route + invariant),
`tests/wallet-provider.test.ts` rendering the real `WalletProvider` +
`WalletGate` with mocked session/Horizon (nothing sensitive before
unlock, refresh refuses to fetch while locked, logout erases tracked
submissions), and `e2e/lock-invariants.spec.ts` driving the real
provider/gate in a browser (every protected route redirects while
locked with zero Horizon account fetches; back button after lock does
not resurrect the dashboard). The matrix was
verified to catch a deliberately broken gate (locked renders protected
routes) in a scratch check: 17 tests failed, then passed again after
reverting. New routes must extend this table and `ROUTE_MATRIX`.

| Route         | Access    | Locked-state expectation                                                                                                            |
| ------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `/`           | protected | Renders nothing (no balances/history/address/skeletons), redirects to `/unlock` (`/create` if no wallet); no Horizon account fetch. |
| `/send`       | protected | Renders nothing (no form/balances/address), redirects as above; no fetch.                                                           |
| `/receive`    | protected | Renders nothing (no address/QR), redirects as above; no fetch.                                                                      |
| `/streams`    | protected | Renders nothing, redirects as above; no Horizon/RPC account fetch.                                                                  |
| `/trustlines` | protected | Renders nothing (no trustline balances), redirects as above; no fetch.                                                              |
| `/contracts`  | protected | Renders nothing, redirects as above; no simulation/RPC fetch while locked.                                                          |
| `/anchors`    | protected | Renders nothing, redirects as above; no anchor/Horizon fetch while locked.                                                          |
| `/market`     | protected | Renders nothing, redirects as above; no Horizon fetch while locked.                                                                 |
| `/swap`       | protected | Renders nothing, redirects as above; no Horizon fetch while locked.                                                                 |
| `/status`     | protected | Renders nothing, redirects as above; backup verification needs an unlocked session.                                                 |
| `/create`     | public    | Setup flow only; no existing balances/history; wallet replacement warned explicitly.                                                |
| `/unlock`     | public    | Unlock form with short stored address only; no balances/history/fetch before unlock.                                                |

Manual spot-checks: direct URL while locked, lock while on page,
unlock-then-lock in another tab, back/forward and bfcache restore after
lock, reload while locked, corrupted session state, and a slow Horizon
response arriving after lock — none may render or fetch sensitive data.
