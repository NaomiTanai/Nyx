# Nyx

A soft, clean Stellar wallet. Nyx starts as a simple wallet — create or
import a key, see balances, send and receive XLM and custom assets, manage
trustlines, and review your transaction history — and is structured so bill
payments and fiat off-ramping (via Stellar anchors) can plug in later without
a rewrite.

Currently targets **Stellar testnet**; switching to mainnet is a one-line
config change.

<!-- screenshot: dashboard -->
<!-- screenshot: send flow -->

## How keys work

Nyx is self-custody and needs no browser extension. On **Create wallet** it
generates a keypair in your browser and shows the secret key exactly once for
backup; **Import wallet** accepts an existing secret key. Either way the key
is encrypted with your password — AES-256-GCM with a PBKDF2-SHA256-derived
key, 600,000 iterations, and a random salt and IV — and only the encrypted
blob is stored, in localStorage. The decrypted key lives in memory while
unlocked and is destroyed after 5 minutes of inactivity, when the tab closes,
when you press **Lock**, and entirely when you **Log out** (which deletes the
stored wallet). Transactions are signed locally, only after you confirm the
review screen. Read more in [docs/security.md](docs/security.md) and the [plain-language security FAQ](docs/security-faq.md).

> Nyx has not yet had a professional security review. Treat it as
> experimental and use testnet only until one has happened.

## Quick start (verified clean-checkout walkthrough)

**Prerequisites:** Node.js `>= 22.12.0` (matching `engines.node` in
[`package.json`](package.json)) and npm `>= 10`.

```bash
node -v                      # confirm >= v22.12.0
npm ci                       # installs exact pinned dependencies and Husky hooks
cp .env.example .env.local   # defaults to NEXT_PUBLIC_STELLAR_NETWORK=testnet
npm run dev                  # starts Next.js dev server at http://localhost:3000
```

Open [http://localhost:3000](http://localhost:3000). With no wallet stored
yet you'll land on **/create**: generate a keypair (or import a secret key),
save the one-time secret key backup, and set an unlock password.

### Getting test funds

1. Create your wallet as above (testnet is the default network).
2. Copy your public key from Nyx's **Receive** page.
3. Fund it with [Friendbot](https://friendbot.stellar.org/?addr=YOUR_KEY) —
   the dashboard also shows an in-app **Fund this account with Friendbot**
   button when it detects an unfunded testnet account.

### Switching networks

Set `NEXT_PUBLIC_STELLAR_NETWORK=mainnet` (env var at deploy time, or in
`.env.local`). All Horizon URLs, passphrases, and explorer links live in one
file: [`lib/stellar/config.ts`](lib/stellar/config.ts), validated at startup
by [`lib/env.ts`](lib/env.ts).

## Running the checks

```bash
npm run lint          # ESLint (eslint-config-next)
npm run typecheck     # strict TypeScript, no emit
npm test              # Vitest unit & component tests (no network calls)
npm run format:check  # Prettier formatting check
npm run build         # production Next.js build
```

Pre-commit hooks (Husky + lint-staged) run ESLint and Prettier on staged
files. CI runs lint, typecheck, tests, `npm audit`, and build on every push
and PR.

## Troubleshooting

| Symptom                                                                                               | Cause                                                                                              | Fix                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `EnvValidationError: Missing environment variable NEXT_PUBLIC_STELLAR_NETWORK` or `Unknown ... value` | `.env.local` missing or set to an unsupported value (only `testnet` and `mainnet` are valid)       | Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_STELLAR_NETWORK=testnet`, then restart `npm run dev`                                 |
| Friendbot button fails or rate-limits                                                                 | Public Stellar testnet Friendbot throttles repeated funding requests or is temporarily unavailable | Wait ~60 seconds and click **Try Friendbot again**, or fund via `https://friendbot.stellar.org/?addr=<YOUR_PUBLIC_KEY>` and click **Refresh** |
| `EADDRINUSE: address already in use :::3000` or stale dev chunks                                      | Another process holds port 3000, or `.next` cache is out of date after switching branches          | Run `PORT=3001 npm run dev`, or clear cache with `rm -rf .next && npm run dev`                                                                |
| `npm ci` or Vitest fails on Node version / `crypto` APIs                                              | Node version older than `22.12.0`                                                                  | Switch to Node `>= 22.12.0` (e.g. `nvm use 22`) and re-run `npm ci`                                                                           |

Before a PR or a release, read the [release runbook](docs/release.md), the
[testing checklist and regression matrix](docs/testing-checklist.md), and the
[changelog process](CHANGELOG.md#changelog-process).

## Deploying

Nyx is configured for **Netlify** (see [`netlify.toml`](netlify.toml)): the
Next.js runtime on Node 22, publish directory `.next`, and
`NEXT_PUBLIC_STELLAR_NETWORK=testnet`. There are no secrets to configure — the
app is fully client-side against public Horizon endpoints and the only
required variable is public and inlined at build time.

- Push to `main` to deploy the public testnet instance; open a PR to get a
  **Netlify Deploy Preview** (check the preview URL in the PR checks, confirm
  UI changes there, and include it in your PR description for UI work).
- On a fork, set the same variables in Netlify (Site configuration →
  Environment variables). They are **build-time**: changing
  `NEXT_PUBLIC_STELLAR_NETWORK` needs a rebuild, not a restart.
- After the first deploy, open `/status` on the published URL and confirm the
  security headers on the document's response (see
  [docs/release.md](docs/release.md)).

**Live testnet deployment:** _add the published URL here once the first deploy
lands._

Other hosts that support Next.js 16 work too. A **static export**
(`output: "export"`) does not, as shipped: `next.config.mjs` `headers()` does
not run for a static export, so the Content-Security-Policy would silently
disappear. If you go static, move those headers to host-level configuration
(for Netlify, a `[[headers]]` block) and verify them on the deployed document.

## Documentation

| Doc                                            | What's inside                               |
| ---------------------------------------------- | ------------------------------------------- |
| [Architecture](docs/architecture.md)           | Layers, data flow, where phases 2–3 plug in |
| [Security](docs/security.md)                   | Key handling, threat model, out of scope    |
| [Security FAQ](docs/security-faq.md)           | Plain-language answers about wallet safety  |
| [Recovery](docs/recovery.md)                   | Lost password/device/storage: what works    |
| [Testing checklist](docs/testing-checklist.md) | Manual testnet walkthrough                  |
| [Roadmap](docs/roadmap.md)                     | Bill payments and anchor off-ramping        |
| [Contributor backlog](docs/backlog.md)         | Scoped issues ready to pick up              |
| [Wave guide](docs/wave.md)                     | Contributing through a Drips Stellar Wave   |
| [Release checklist](docs/release.md)           | Deploy, verify, tag, roll back              |
| [Maintainers](MAINTAINERS.md)                  | Ownership and response windows              |
| [Contributing](CONTRIBUTING.md)                | Setup, conventions, PR checklist            |
| [Changelog](CHANGELOG.md)                      | Release notes (Keep a Changelog)            |
| Doc                                            | What's inside                                    |
| ---------------------------------------------- | ------------------------------------------------ |
| [Architecture](docs/architecture.md)           | Layers, data flow, where phases 2–3 plug in      |
| [Security](docs/security.md)                   | Key handling, threat model, out of scope         |
| [Testing checklist](docs/testing-checklist.md) | Manual testnet walkthrough and regression matrix |
| [Roadmap](docs/roadmap.md)                     | Bill payments and anchor off-ramping             |
| [Contributor backlog](docs/backlog.md)         | Scoped issues ready to pick up                   |
| [Wave guide](docs/wave.md)                     | Contributing through a Drips Stellar Wave        |
| [Release runbook](docs/release.md)             | Pre-release, preview, deploy, rollback, monitor  |
| [Maintainers](MAINTAINERS.md)                  | Ownership and response windows                   |
| [Contributing](CONTRIBUTING.md)                | Setup, conventions, PR checklist                 |
| [Changelog](CHANGELOG.md)                      | Release notes and changelog process              |

## License

MIT — see [LICENSE](LICENSE).
