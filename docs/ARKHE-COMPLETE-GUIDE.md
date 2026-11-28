# Arkhe on Solana — Complete Conceptual & Technical Guide

**Live App:** https://arkhe.computer  
**Network:** Solana Devnet (`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`)  
**Arkhe Guard Program ID:** `7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB`

---

## Part 1 — Plain-English Guide (No Web3 Knowledge Required)

### What problem does Arkhe solve?
1. **Proving a file is genuine and unchanged:** Anyone can fake a screenshot or claim they created a document first. Arkhe generates a unique mathematical fingerprint of your file **directly inside your browser** (the file is never uploaded) and lets you save a permanent public timestamp.
2. **Keeping AI assistants from draining funds:** Autonomous AI agents are vulnerable to prompt injection from web pages, emails, or external API responses. Instead of giving an AI agent your main wallet, Arkhe places a limited budget inside an **AI Safety Vault** with owner-signed rules (approved recipients, per-action limit, total cap, expiration time, and 1-click emergency freeze).
3. **Verifying AI outputs independently:** An AI agent claiming its own output is valid is not proof. In Arkhe, every AI action remains `INCONCLUSIVE` until an independent checker verifies and signs off on the exact output bytes.

### Using Arkhe without a crypto wallet
You do **not** need a wallet or real money to explore Arkhe:
- **Protect a File (`/register`):** Hash any file locally and download a free portable JSON certificate.
- **Verify (`/verify`):** Check live public proofs or simulate 1-character tampering on AI reports.
- **AI Safety Vault (`/guard`):** Inspect the live protected vault balance and design an AI allowance rule.
- **Splits & Pay (`/x402`):** Calculate collaborator revenue splits (with CSV export) and test the live pay-per-check quote flow.
- **Docs (`/docs`):** Read the interactive guide and API reference.

---

## Part 2 — Technical Architecture & Cryptographic Specification

Arkhe integrates four verified layers on Solana Devnet:

### 1. Arkhe Guard PDA Vault (`solana/arkhe-guard-solana`)
A native Rust `solana-program` (zero Anchor bloat) compiled to SBF and deployed live on Devnet:
- **Program ID:** `7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB`
- **VaultConfig PDA (`AKGVLT01`):** `2FMdbjfhSdpsUTVurjiTaGz4JfdRpPWC5RuMD2D72egX`
- **Vault SOL Escrow PDA:** `CeCCRtYD4AWCr3x9WQayLW5iADgb7cwQrhKEW45CUUWp`
- **Owner-Signed Spending Mandate Preimage:**
  `AKG:SOLANA:MANDATE:v1\0 || borsh(SolanaMandate)`
  Verified atomically on-chain using Solana's native `Ed25519SigVerify` precompile inspected via `Sysvar::Instructions`.
- **On-Chain Enforcement:**
  - Receiver allowlist (`0xa010` `ReceiverNotAllowed` blocks prompt-injected redirects)
  - Per-call cap, cumulative spend counter, and `[not_before_unix, expires_at_unix)` validity window
  - Owner kill switch `RevokeMandate` (`0xa00d` `MandateRevoked`)
  - Monotonic `arkhe-mmr-checkpoint@1` checkpoints stored in `CheckpointState` PDAs (`AKGCKP01`)

### 2. Local-First File Provenance (`arkhe-proof/v1`)
- Browser-side `BLAKE3` and `SHA-256` computation (`src/lib/devnet.ts`).
- Compact JSON proof anchored via SPL Memo (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) and verified via `/api/verify`.

### 3. Portable Cryptographic Verification (`arkhe-receipt/v1` + `solana:checkpoint-pda/v1`)
Implements Arkhe Verify Invariants **I1–I9** (`api/_lib/arkhe-verify.js`):
- **I1:** Verdict certifies cryptographic recomputation only — never external truth or legal copyright.
- **I2:** `PASS` never authorizes external effects; payment settles the verification fee only.
- **I3–I5:** Closed field sets per receipt `kind`; `receipt.id = SHA256("ARKHE-RECEIPT-V1\n" || canonical(body))`.
- **I6–I7:** Every `agent-action` carries `axiom: "llm_output_unverified"` until discharged by a separate `invariant` signer role matching `expect_invariant` and exact `output_sha256`.
- **I8:** `INCONCLUSIVE` and `NOT_PERFORMED` never equal `PASS`.
- **I9:** Verifier never accepts private keys or seeds; fail-closed rejection of Solana Mainnet genesis (`5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d`).

### 4. HTTP x402 v2 Metered Verification (`api/x402-verify.js` & `/.well-known/x402.json`)
- Unpaid `POST /api/x402-verify` returns HTTP `402 Payment Required` + Base64 `PAYMENT-REQUIRED` header carrying a stateless HMAC-signed challenge (`0.005 SOL` on Devnet).
- Retrying with `PAYMENT-SIGNATURE` triggers real Solana RPC `getTransaction` settlement verification (`meta.err === null` and `postBalance - preBalance >= 5000000` lamports to `payTo`), returning the 19-component `arkhe-verdict/v1` + `PAYMENT-RESPONSE` header.

---

## Part 3 — Live HTTP API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/status` | Live Devnet genesis, slot, executable SBF program status, Vault SOL balance |
| `GET/POST` | `/api/verify` | Verifies confirmed Devnet Memo (`arkhe-proof/v1`) & Arkhe Guard transactions |
| `GET` | `/api/vault` | Live Borsh reader for `VaultConfig`, `vault_sol`, `MandateState`, `LogKeyState`, `CheckpointState` |
| `POST` | `/api/receipt-verify` | Stateless 19-component `arkhe-receipt/v1` verifier (+ optional live Devnet PDA cross-check) |
| `GET` | `/.well-known/x402.json` | Machine-readable x402 v2 & `pay.sh` catalog descriptor |
| `POST` | `/api/x402-verify` | HTTP 402 metered receipt verification settled on Solana Devnet |
| `POST` | `/api/rpc` | Allowlisted Solana Devnet JSON-RPC proxy |

---

## Part 4 — Confirmed Solana Devnet Evidence

| Operation | Confirmed Devnet Signature |
|---|---|
| Deploy `arkhe-guard-vault` SBF | `5Ueo2Z7rAThMEZMzsKndKdg2XGDFfnbBAP24e2EBAxfmfeVGPdPbhDGRafaQH6htfe5JAEHtYGgQrSbPo8knyzSh` |
| `InitVault` PDA | `25UDpd5o8pb4eBZt62z4ZvGcWdVnVnaTDMKwDTU4TYykaHKyBjMW6cZDf8LhWNXXYXRUZc21ExLZvWjuGHG5PxDC` |
| `ExecuteSol` via Ed25519 Mandate | `3Wh5vqiVs1CaknEHSK4KA5rJzJi15U7zRMnojtJ7r7HW4TkGsN5sya8d65GihUqa2LSPHJNr6M6RKHJwjFutWZpq` |
| `AnchorCheckpoint` MMR PDA | `4X6WxM5qwqC1wJT9HC7v1jLxmvvanE7zMLmkkiBaijmVwqiMWSZiYAem8Ra5Z6PEJvz3ymBpZ2zv1PXW4bsLxffJ` |
| x402 Paid `agent-action` Verify | `2mxpAKQT63oXcHCyMc74Pgtcd4z3XF1zoHckYmQpJBoAEke11WrA4CAdUx5bKm4bd6vgVre1jwNASNEtcBHRPVzy` |
| x402 Paid `solana:checkpoint-pda/v1` | `yj7dLsEiZHiGfBL3jcF9KtWGiooAbR7mVDVcni9XJXLRTa3DwYak2CQdYvBXeC4d8qQRJHKkPzasRARzdvsGxUV` |
| `RevokeMandate` Kill Switch | `jHHb8zWQERYG1guRnkFAnt36N5c4bmnq5udnJq1pbDMuwWgAoR6zy94882nfeG9ur3on7ywf21dHzBKNZ74XBx7` |
