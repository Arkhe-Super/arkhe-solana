# Arkhe Guard Solana (`arkhe-guard-vault` + x402 Interceptor)

**An AI agent on Solana can only pay x402 invoices (SOL or SPL/Token-2022 USDC) inside an owner-signed Ed25519 mandate enforced on-chain by a PDA vault, and every decision leaves an Arkhe BLAKE3 MMR trail verifiable offline.**

This package is an independent workspace under `solana/arkhe-guard-solana/` (own `Cargo.toml` and `Cargo.lock`, zero-dependency Node 24 TypeScript client) that preserves the root monorepo's frozen locks and architecture gates.

## Architecture

```mermaid
flowchart LR
    U[Untrusted x402 API / Prompt] --> INT[x402 Guarded Fetch Interceptor]
    INT -->|HTTP 402 PAYMENT-REQUIRED| MEMO[payment_memo_hash = SHA256 AKG:X402:CHALLENGE:v1]
    MEMO --> PRE[Local Mandate Precheck]
    PRE --> TX["Solana Tx: ix[0] Ed25519SigVerify + ix[1] ExecuteSol/ExecuteSpl"]
    TX --> VAULT[arkhe-guard-vault PDA Program]
    VAULT -->|checks owner_key, agent, asset/mint, allowlist, caps, window, revoked| PAY[CPI System / SPL TransferChecked]
    INT --> LOG[Append-Only Arkhe BLAKE3 MMR Log]
    LOG -->|arkhe-mmr-checkpoint@1| CKP[Vault CheckpointState PDA monotonic]
    CKP --> WASM[Offline Verification via arkhe-verify-wasm]
```

### Security Boundaries

| Layer | Enforcer | What a prompt-injected agent can do |
| --- | --- | --- |
| **PDA Vault authority** | Solana runtime (`vault_pda` / `vault_sol_pda`) | Cannot move SOL or USDC directly; only `arkhe-guard-vault` can sign CPIs via `invoke_signed`. |
| **Owner-signed Ed25519 mandate** | `arkhe-guard-vault` + native `Ed25519SigVerify` precompile introspection (`Sysvar::Instructions`) | Cannot widen receiver allowlist, asset/mint, per-call cap, total budget, or time window; changing 1 byte breaks `mandate_id` and fails Ed25519 verification. |
| **Inline-only Ed25519 introspection** | `ed25519.rs` (`*_instruction_index == 0xFFFF`, `num_signatures == 1`, `accounts == []`) | Cannot spoof offsets across other instructions. |
| **Owner kill switch** | `RevokeMandate` (`owner` signer only) | Cannot un-revoke or spend after revocation. |
| **Monotonic MMR checkpoints** | `AnchorCheckpoint` (`CheckpointState` PDA) | Cannot rewind `leaf_count` or `issued_at`; third parties verify inclusion offline using `verification/crates/arkhe-verify-wasm`. |

## On-Chain Account Model (PDAs)

| Account | Seeds | Purpose |
| --- | --- | --- |
| `VaultConfig` (`AKGVLT01`) | `["vault", owner]` | Stores `owner`, `owner_key` (Ed25519 pubkey signing mandates), `vault_bump`, `sol_bump`. Also acts as SPL/Token-2022 authority for vault token accounts (e.g. USDC ATA). |
| `vault_sol` | `["vault_sol", vault_pda]` | System-owned SOL custody PDA spent only by `ExecuteSol` via `invoke_signed`. |
| `MandateState` (`AKGMND01`) | `["mandate", vault_pda, mandate_id]` | Tracks `spent`, `call_count`, and `revoked` per `mandate_id = SHA256("AKG:SOLANA:MANDATE:v1\0" || borsh(SolanaMandate))`. |
| `LogKeyState` (`AKGLKY01`) | `["log_key", vault_pda, sha256(log_id)]` | Registered Ed25519 key authorized to sign checkpoints for `log_id`. |
| `CheckpointState` (`AKGCKP01`) | `["checkpoint", vault_pda, sha256(log_id)]` | Latest anchored `arkhe-mmr-checkpoint@1` (strictly increasing `leaf_count` and `issued_at`). |

## Signed Preimages (Cross-Language Frozen Vectors)

- **Mandate**: `"AKG:SOLANA:MANDATE:v1\0" || borsh(SolanaMandate)` (`mandate_id = SHA256(payload)`)
- **Checkpoint**: `"AKG:MMR:CHECKPOINT:v1\0" || JCS(Checkpoint)` (`arkhe-mmr-checkpoint@1`, MMR profile `bcd07a275061ef385fccdd184030c2358fdd0937477cb0ef30cf8148342f2450`)
- **x402 Challenge Commitment**: `"AKG:X402:CHALLENGE:v1\0" || JCS(normalized_challenge)` (logged on-chain as `payment_memo_hash`, never interpreted as authority)

Shared vectors in `fixtures/mandate-vector.json` and `fixtures/checkpoint-vector.json` are verified by both Rust (`cargo test`) and TypeScript (`node --test`), with MMR proofs verified by the real compiled Rust WASM verifier (`verification/crates/arkhe-verify-wasm/pkg`).

## Build, Test, and Demo

### 1. Rust Solana Program (offline after initial fetch)

```powershell
cargo test --offline --locked --manifest-path solana/arkhe-guard-solana/Cargo.toml
cargo clippy --offline --locked --all-targets --manifest-path solana/arkhe-guard-solana/Cargo.toml -- -D warnings
```

### 2. TypeScript x402 Interceptor & Cross-Language Tests (Node 24, zero npm dependencies)

```powershell
cd solana\arkhe-guard-solana\agent
node --test tests/*.test.ts
node src/demo-x402.ts
```

### 3. SBF Build, Local Agave Validator E2E, and Devnet Deploy (WSL / Linux)

```powershell
# Compile arkhe_guard_vault.so (189 KB SBF binary) via WSL Ubuntu Agave toolchain
wsl -d Ubuntu -- bash /mnt/d/arkhe/solana/arkhe-guard-solana/scripts/build-sbf.sh

# Spin up a live Agave solana-test-validator, deploy arkhe_guard_vault.so, and execute
# InitVault -> ExecuteSol -> prompt-injection on-chain refusal -> SetLogKey -> AnchorCheckpoint
# -> offline Arkhe WASM check -> RevokeMandate kill switch:
wsl -d Ubuntu -- bash /mnt/d/arkhe/solana/arkhe-guard-solana/scripts/test-sbf-localnet.sh

# Deploy to public Solana Devnet (requires ~1.0–1.5 Devnet SOL on ~/.config/solana/id.json):
wsl -d Ubuntu -- bash /mnt/d/arkhe/solana/arkhe-guard-solana/scripts/deploy-devnet.sh
```

`RpcVaultExecutor` (exported from `agent/src/solana-tx.ts` and `agent/src/rpc-vault-executor.ts`)
derives all five PDAs in pure Node 24 (`agent/src/pda.ts`), verifies the cluster genesis hash
(blocking Solana Mainnet by default), signs `[Ed25519SigVerify, GuardInstruction]` transactions,
and plugs directly into `guardedX402Fetch` and Entrega 2 (`solana/arkhe-verify-x402`).

## Live on Solana Devnet (verified 2026-11-23)

| Item | Verified Devnet Evidence |
| --- | --- |
| **Cluster** | `https://api.devnet.solana.com` (genesis `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`) |
| **Program ID** | `7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB` (SHA-256 of `arkhe_guard_vault.so`: `8dea215f5394635062df9f5eb0d387048c7ea0f7ade775c5b38c90720e53fb74`) |
| **Program Deploy Tx** | `5Ueo2Z7rAThMEZMzsKndKdg2XGDFfnbBAP24e2EBAxfmfeVGPdPbhDGRafaQH6htfe5JAEHtYGgQrSbPo8knyzSh` |
| **Vault PDA / SOL PDA** | `2FMdbjfhSdpsUTVurjiTaGz4JfdRpPWC5RuMD2D72egX` / `CeCCRtYD4AWCr3x9WQayLW5iADgb7cwQrhKEW45CUUWp` |
| **InitVault Tx** | `25UDpd5o8pb4eBZt62z4ZvGcWdVnVnaTDMKwDTU4TYykaHKyBjMW6cZDf8LhWNXXYXRUZc21ExLZvWjuGHG5PxDC` |
| **Legitimate `ExecuteSol` Tx** | `3Wh5vqiVs1CaknEHSK4KA5rJzJi15U7zRMnojtJ7r7HW4TkGsN5sya8d65GihUqa2LSPHJNr6M6RKHJwjFutWZpq` (`5_000_000` lamports) |
| **Prompt Injection (on-chain)** | Refused by program: `custom program error: 0xa010` (`ReceiverNotAllowed`, 39,540 CUs) |
| **`SetLogKey` Tx** | `5UN5voexPgtPmiQacrrLKEyKi813dZbsCH34X7pnuWNmyf2rzqaf1wF9PMZZpixXHGJem9atoW9k4JpwR7PmPQBX` |
| **`AnchorCheckpoint` Tx** | `29Yz7aFTQqpTXfrSALCT6Si43yaVNHd2feHkq8zeXeRYY7GoZy8FA579pDyKJ3uvhqQQbJvtRSBuxmbdDNRevNhs` (verified offline in `arkhe-verify-wasm`: `verified: true`) |
| **`RevokeMandate` Tx** | `jHHb8zWQERYG1guRnkFAnt36N5c4bmnq5udnJq1pbDMuwWgAoR6zy94882nfeG9ur3on7ywf21dHzBKNZ74XBx7` (`isRevoked: true`; post-revocation payment refused on-chain with `0xa00d`, 39,508 CUs) |

## Explicit Scope & Limits (Arkhe Invariants)

- **Not audited / not Mainnet-qualified**: `solana-tx.ts` explicitly rejects the Solana Mainnet genesis hash (`5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d`) by default.
- **Devnet & local verification**: verified via native Rust unit/state-machine tests, strict Clippy, cross-language golden vectors, live localhost HTTP 402 server tests, real Arkhe Rust WASM MMR verification, Agave `solana-test-validator`, and live Solana Devnet execution above.
- **Verification is not authority**: checking an MMR checkpoint offline proves inclusion under a trusted `log_id` root; it does not prove that the owner's mandate was wise or that off-chain API data was truthful.
- **Budget is debited before CPI**: matching fail-closed accounting, a failing downstream transfer is not automatically refunded to the mandate budget.
