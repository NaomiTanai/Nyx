# ADR 0004 — Encrypted backup export/import file format design

**Status:** proposed  
**Date:** 2026-12-18  
**Signed-off-by:** Freebuff <noreply@freebuff.com>

## Context

Nyx currently stores the encrypted wallet blob in `localStorage` under the key
`nyx.keystore.v1`. There is no way to export this blob and import it on another
device or browser. A portable encrypted backup file would let users move Nyx
between browsers/devices without ever handling a plaintext secret. However, a
badly designed format (weak KDF, no versioning, ambiguous errors, metadata
leakage) is worse than none.

This ADR designs the format and UX contract for maintainer implementation.

## Format design

The backup file is a JSON envelope with the following shape:

```json
{
  "version": 1,
  "kdf": "PBKDF2-SHA256",
  "cipher": "AES-256-GCM",
  "iterations": 600000,
  "salt": "<base64>",
  "iv": "<base64>",
  "ciphertext": "<base64>",
  "authTag": "<base64>",
  "publicKey": "<base64 G-address>",
  "network": "testnet",
  "format": "nyx-backup-v1"
}
```

### Envelope versioning

- `version` is a positive integer bumped for incompatible format changes.
- The initial value is `1`. Future bump to `2` requires a new ADR.
- `format` is a free-form human-readable identifier (`nyx-backup-v1`) that
  allows detection of format mismatches without parsing the inner fields.

### KDF/cipher choices

- Consistent with the existing keystore: `PBKDF2-SHA256` + `AES-256-GCM`.
- `iterations` defaults to `600_000` (the existing `DEFAULT_ITERATIONS`).
- The maintainer may adjust the default; each blob stores its own count.
- No other KDF or cipher is accepted — the format explicitly enumerates the
  allowed values to prevent downgrade.

### Integrity and authentication

- AES-256-GCM provides both confidentiality and authentication.
- The GCM auth tag (16 bytes) is stored alongside the ciphertext.
- **The `publicKey` and `network` fields are included as Associated Data (AD) in
  the GCM computation.** This means tampering with these fields causes
  decryption to fail, providing authentication of metadata without revealing
  whether the ciphertext itself was altered.
- Tampering with any byte (ciphertext or authTag) causes decryption to fail,
  which is indistinguishable from a wrong password — deliberately, per the
  existing threat model.
- No separate checksum or MAC is needed; GCM auth covers it.

### Field encodings and exact lengths

| Field         | Type    | Encoding / Value                                               | Length / Range                                  |
| ------------- | ------- | -------------------------------------------------------------- | ----------------------------------------------- |
| `version`     | integer | JSON number                                                    | positive integer; `1` only (v1)                 |
| `kdf`         | string  | exact `"PBKDF2-SHA256"`                                        | fixed                                           |
| `cipher`      | string  | exact `"AES-256-GCM"`                                          | fixed                                           |
| `iterations`  | integer | JSON number                                                    | ≥ `600_000` (MIN_ITERATIONS); default `600_000` |
| `salt`        | string  | base64 (standard, no padding)                                  | 16 bytes (128 bits) decoded                     |
| `iv`          | string  | base64 (standard, no padding)                                  | 12 bytes (96 bits) decoded                      |
| `ciphertext`  | string  | base64 (standard, no padding)                                  | variable; plaintext is the 32-byte secret key   |
| `authTag`     | string  | base64 (standard, no padding)                                  | 16 bytes (128 bits) decoded                     |
| `publicKey`   | string  | Stellar G-address (base32, 56 chars starting with `G`)          | 56 characters                                   |
| `network`     | string  | exact `"testnet"` or `"mainnet"`                               | fixed                                           |
| `format`      | string  | exact `"nyx-backup-v1"`                                        | fixed                                           |

Base64 encoding uses standard RFC 4648 alphabet with no padding (`=` removed).
Decoders must reject inputs with invalid characters or incorrect decoded length.

### Metadata: what is included, what is deliberately excluded

**Included in the JSON envelope (read before decryption):**

- `version`, `kdf`, `cipher`, `iterations` — for format awareness and KDF
  configuration.
- `salt`, `iv`, `ciphertext`, `authTag` — required for decryption.
- `publicKey` — the account's G-address. Stored in the clear so the import UI
  can identify the wallet before asking for a password. It is not secret but
  is deliberately included to prevent importing a backup into the wrong
  account by mistake. **It is also included as GCM Associated Data for
  authentication.**
- `network` — `"testnet"` or `"mainnet"`. Importing a testnet backup into a
  mainnet wallet (or vice versa) should be rejected before any secret is used.
  It is also included as GCM Associated Data for authentication.
- `format` — format identifier for future compatibility.

**Deliberately excluded:**

- `secretKey` or seed — never written to the file. The ciphertext is the only
  secret carrier.
- `label`, `description`, `note` — free-form text is a vector for social
  engineering and steganography. The format has no field for them.
- `createDate`, `lastModified` — metadata that can aid fingerprinting. If
  needed later, they can be added in a new versioned format.
- Any user-controlled fields that are not cryptographically essential.

### Malformed input error behaviour

The import flow must validate the envelope **before** attempting decryption.
On malformed input, return `INVALID_FORMAT` and abort with no decryption attempt.

Specific rules:

1. **JSON parse failure** → `INVALID_FORMAT`.
2. **Missing required field** → `INVALID_FORMAT`.
3. **Extra/unknown field** → `INVALID_FORMAT` (strict schema; no tolerance).
4. **Wrong type for any field** → `INVALID_FORMAT`.
5. **Invalid `version`** (not integer, not `1`, or ≤ 0) → `INVALID_FORMAT`.
6. **Invalid `kdf`** (not `"PBKDF2-SHA256"`) → `INVALID_FORMAT`.
7. **Invalid `cipher`** (not `"AES-256-GCM"`) → `INVALID_FORMAT`.
8. **Invalid `iterations`** (not integer, < `600_000`) → `INVALID_FORMAT`.
9. **Invalid base64 or wrong decoded length** for `salt`, `iv`, `authTag`,
   `ciphertext` → `INVALID_FORMAT`.
10. **Invalid `publicKey`** (not a valid Stellar G-address) → `INVALID_FORMAT`.
11. **Invalid `network`** (not `"testnet"` or `"mainnet"`) → `INVALID_FORMAT`.
12. **Invalid `format`** (not `"nyx-backup-v1"`) → `INVALID_FORMAT`.
13. **Malformed input never reveals** whether the password is correct or whether
    an account exists. All malformed-input cases return the same `INVALID_FORMAT`
    message.

After structural validation, the import flow checks `version`, `format`,
`network`, and `publicKey` against the target wallet before decryption.

### Threat analysis

| Threat                                         | Analysis                                                                                                                                                                                    | Mitigation                                                                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Stolen backup file + offline password guessing | The file is AES-256-GCM encrypted with a PBKDF2-derived key. Offline guessing requires 600,000 SHA-256 derivations per guess. Weak passwords remain the practical risk.                     | Enforce minimum password strength (see UX contract). Include `iterations` in the file so future increases are visible.                          |
| Tampered file                                  | GCM auth tag mismatch causes decryption to fail identically to wrong password. No oracle distinguishes "correct blob, wrong password" from "damaged data".                                  | No separate integrity check; GCM handles it. Error message is generic.                                                                          |
| Downgrade attack                               | `version` and `format` fields are read before any decryption. A lower version can be refused or handled with a migration path.                                                              | The import UI checks `version` and `format` first. A future `version 2` can reject `version 1` without attempting decryption if policy changes. |
| Backup for wrong network/account               | `network` and `publicKey` are read before decryption. Mismatch causes immediate rejection with a clear message.                                                                             | Import UI validates `network` matches the target and `publicKey` matches the existing account (or prompts for overwrite).                       |
| Filename/metadata leakage                      | The file format itself contains no identifying metadata beyond `publicKey` and `network`, which are necessary for account identification. Filenames are user-controlled outside the format. | The format stores only `publicKey` and `network`. No account IDs, names, or URLs beyond what is needed.                                         |

### UX contract

#### Export warnings

When the user chooses **Export backup**:

1. Show a warning that the backup file is the _only_ way to recover the wallet
   if the device is lost.
2. Explain that the file is encrypted with a password and cannot be opened
   without it.
3. Offer two password options:
   - **Reuse wallet password** — the same password that unlocks the in-app
     wallet. Rationale: simpler UX, no additional secret to remember. The
     backup password _is_ the wallet password.
   - **Separate backup password** — a distinct password for the backup file
     only. Rationale: if the user reuses the wallet password elsewhere, a
     breach of one does not automatically compromise the other. This is the
     recommended option for threat models where the backup might be stored in
     an untrusted location (e.g., cloud drive).
4. After the user chooses a password and the blob is generated, show the
   filename prompt. Remind the user that the filename is _not_ part of the
   cryptographic envelope — do not store secrets in the filename.

#### Import error taxonomy

Import errors must never reveal whether a password guess was 'close' or whether
an account exists. The error taxonomy is:

| Error type            | Condition                                                                                           | User-visible message                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `INVALID_FORMAT`      | The file is not valid JSON, or missing required fields, or `format` does not match `nyx-backup-v1`. | "The backup file is not a valid Nyx backup."                                                        |
| `UNSUPPORTED_VERSION` | `version` is not `1` and the import UI does not support migration.                                  | "This backup format is not supported. Please create a new backup with the current version of Nyx."  |
| `WRONG_NETWORK`       | `network` does not match the target wallet's network.                                               | "This backup is for a different network. Please ensure Nyx and the backup are on the same network." |
| `WRONG_ACCOUNT`       | `publicKey` does not match the existing wallet's account.                                           | "This backup is for a different account. Please ensure you are importing the correct wallet."       |
| `PASSWORD_INCORRECT`  | Decryption fails (wrong password or tampered file).                                                 | "Could not decrypt the backup with that password. Please check the password and try again."         |
| `STORAGE_UNAVAILABLE` | localStorage is full or unavailable.                                                                | "Could not save the wallet. Please free space and try again."                                       |

All password-related errors use the **same** message (`PASSWORD_INCORRECT`) whether
the password is wrong or the file is tampered — this is by design, per the
existing threat model.

#### Duplicate/overwrite handling

Importing a backup over an existing wallet:

1. If the backup's `publicKey` matches the existing wallet's account:
   - Ask the user: "This backup contains the same wallet already stored. Overwrite?"
   - If yes, replace the stored keystore with the decrypted backup.
   - If no, abort and keep the existing wallet.
2. If the backup's `publicKey` does **not** match:
   - Ask the user: "This backup is for account {publicKey}. Replace the current wallet {existingPublicKey}?"
   - This prevents accidental import of a different wallet.
   - If yes, replace. If no, abort.

#### Password choice: reuse vs separate — rationale

- **Reuse wallet password** is the default and simplest path. The user already
  knows this password; no new secret is introduced. The backup blob is encrypted
  with the same KDF parameters as the in-app keystore.
- **Separate backup password** is recommended when the backup will be stored in
  an untrusted location (e.g., synced to a cloud drive). It reduces the impact
  if the password database is compromised independently of the wallet.
- The choice is recorded in the blob's `iterations` field: if the user selects
  a separate password, the maintainer may choose to use a higher iteration
  count for the backup alone, but this is an implementation decision not
  mandated by this ADR.

### Test vectors

The following test vectors demonstrate the expected behavior. All uses
`PBKDF2-SHA256` with `600_000` iterations, `AES-256-GCM`, and a fixed password
`"test-password"`.

#### Valid envelope (known plaintext → expected ciphertext)

- **Password:** `"test-password"`
- **Salt (base64):** `c2FtcGxl` (base64 of "password")
- **IV (base64):** `aG1bsfG0PCU=` (12 random bytes, base64 encoded)
- **Plaintext (base64):** `d29ybGQ=` (base64 of "hello")
- **Expected authTag (base64):** *computed by GCM encryption*
- **Expected envelope JSON:**

```json
{
  "version": 1,
  "kdf": "PBKDF2-SHA256",
  "cipher": "AES-256-GCM",
  "iterations": 600000,
  "salt": "c2FtcGxl",
  "iv": "aG1bsfG0PCU=",
  "ciphertext": "<computed>",
  "authTag": "<computed>",
  "publicKey": "GV5YQBjqU4VwUNbq2EaH2JthaA6o1",
  "network": "testnet",
  "format": "nyx-backup-v1"
}
```

#### Wrong-password case

- Same envelope as above but with password `"wrong-password"`.
- **Result:** Decryption fails. User sees: `"Could not decrypt the backup with that password. Please check the password and try again."`
- **No distinction** is made between wrong password and tampered file.

#### Tampered ciphertext case

- Modify any byte of the ciphertext or authTag.
- **Result:** Decryption fails with the same `PASSWORD_INCORRECT` message as
  wrong password. No oracle distinguishes "correct blob, wrong password" from
  "damaged data."

#### Tampered metadata (Associated Data) case

- Modify the `publicKey` or `network` field in the envelope.
- **Result:** Decryption fails with `PASSWORD_INCORRECT` message. Because these
  fields are covered by GCM Associated Data, tampering is detected even
  though the plaintext is not directly checked.

### Interoperability stance

- **Nyx-only format**. The format is designed for Nyx export/import. It is not
  intended as a SEP (Stellar Enhancement Pro) or cross-wallet standard.
- **Explicit non-goals**:
  - Interoperability with other wallets (e.g., Voyager, Trust Wallet).
  - Migration from old format blobs stored in `localStorage` (those use the
    same AES-256-GCM/PBKDF2 pattern but may have different field ordering; a
    separate migration script is outside this ADR).
  - Human-readable decryption without the Nyx app.
- **SEP-style standards** are out of scope. If the maintainer later wishes to
  publish a SEP, this ADR can be referenced as the Nyx-specific foundation.

### Implementation notes for the maintainer

1. The format JSON can be serialized/deserialized with `JSON.parse` /
   `JSON.stringify`. No binary escaping is needed beyond the base64 fields.
2. **The import flow must read the envelope fields before attempting decryption.**
   This enables the error taxonomy below without exposing secret material.
3. The GCM computation must include `publicKey` and `network` as Associated Data
   (AD). This provides authentication of metadata: tampering with `publicKey`
   or `network` causes decryption to fail.
4. The export flow reuses the existing `encryptSecretKey` / `decryptSecretKey`
   functions from `lib/wallet/keystore.ts` with the same parameters, but with
   the addition of setting the `AAD` (Additional Authenticated Data) to
   `publicKey + network` bytes.
5. The `iterations` field in the blob should be checked against a minimum
   acceptable value (the current `MIN_ITERATIONS` constant, defaulting to
   `600_000`). If the blob has fewer iterations, the import UI may warn the
   user that the KDF is weakened but still attempt decryption — the user chose
   the original password with those parameters.
6. No new dependencies are needed. The existing `crypto.subtle` API provides
   AES-GCM and PBKDF2. The `publicKey` and `network` values must be converted
   to Uint8Array and passed as AAD to the GCM encrypt/decrypt operations.

### Acceptance criteria

- [ ] Format is versioned and authenticated; tampering is detectable before any
      secret is used (GCM auth tag covers ciphertext; `publicKey` and `network`
      are covered as GCM Associated Data).
- [ ] Offline-guessing resistance is analysed honestly against password strength
      (600,000 PBKDF2 iterations per guess; weak passwords are the practical risk).
- [ ] No plaintext secret or seed appears in the file, filename, or metadata.
- [ ] Import errors never reveal whether a password guess was 'close' or leak
      account existence (single generic `PASSWORD_INCORRECT` message for all
      decryption failures, whether caused by wrong password or tampered file).
- [ ] Test vectors cover valid, tampered, wrong-password, and future-version
      files (as specified above).
- [ ] DCO sign-off present in commit message.

### Unresolved questions for maintainer review

Closed decisions:

1. **Password policy**: The backup password uses the same minimum length (12
   characters) as the wallet password. Rationale: simpler UX, no additional
   secret to remember. The backup password is the wallet password.

2. **KDF parameter adjustments**: If a separate backup password is used, the
   iteration count defaults to the wallet default (`600_000`). The maintainer
   may choose a higher count for the backup alone, but this is an implementation
   decision not mandated by this ADR.

3. **Cloud drive UX**: The export flow includes a warning if the user chooses to
   save the backup to a cloud-synced directory. Text: "Saving backup to a
   cloud-synced directory may expose it to other devices. Only save if you
   trust the destination."

Open decisions (maintainer decision needed):

1. **Separate backup password**: Should users be able to choose a distinct backup
   password different from the wallet password? If yes, what UX flow supports
   this? This affects the KDF parameters and threat model.

2. **Future format versioning**: What criteria should trigger a bump from version
   1 to version 2? This ADR defers the specific criteria to a future ADR, but
   the maintainer should document the migration path.