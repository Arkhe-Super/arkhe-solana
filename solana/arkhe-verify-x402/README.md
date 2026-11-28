# Arkhe Verify × x402 / MCP (`solana/arkhe-verify-x402`)

Exposes the real `packaging/core` portable receipt verifier (`arkhe-provenance-mcp`) behind an **HTTP x402 v2 (Solana USDC / SOL)** payment gateway, an **MCP stdio server**, a **`pay.sh` catalog descriptor**, and a **Solana Agent Kit plugin** — while preserving all nine Arkhe Verify invariants (I1–I9).

## Architecture

```mermaid
flowchart LR
    AGENT["AI Agent / pay.sh / Solana Agent Kit"] -->|"POST /v1/verify"| GW["Arkhe Verify x402 Gateway"]
    GW -->|"HTTP 402 PAYMENT-REQUIRED (USDC)"| GUARD["Arkhe Guard Solana Mandate Vault (Entrega 1)"]
    GUARD -->|"Solana SOL/USDC settlement"| SETTLE["Settlement Verifier (Solana RPC getTransaction or Vault)"]
    GW -->|"Valid payment + replay/idempotency check"| CORE["Real packaging/core arkhe-provenance-mcp"]
    CORE -->|"arkhe-verdict/v1 (PASS | FAIL | INCONCLUSIVE)"| GW
    AGENT -.->|"Independent offline recomputation (zero fee)"| OFFLINE["arkhe-provenance-mcp mcp"]
```

## Components

- `src/gateway.ts`: HTTP x402 v2 wrapper over `arkhe-provenance-mcp serve` (`GET /health`, `GET /.well-known/x402.json`, `POST /v1/verify`), enforcing single-use Solana `txSignature` consumption, `Idempotency-Key` caching + 409 conflict detection, and per-unit metering (`arkhe-x402-meter/v1`, counting 1 unit on `PASS`, `FAIL`, and `INCONCLUSIVE`).
- `src/settlement.ts`: Pluggable settlement verification — `createSolanaRpcSettlementVerifier` (real Solana JSON-RPC `getTransaction` balance-delta check for SOL or SPL USDC, blocking Mainnet genesis hash by default) and `createLocalVaultSettlementVerifier` (connects directly to Entrega 1's `LocalSolanaVault`).
- `src/upstream.ts`: Spawns or connects to the real compiled `packaging/core` `arkhe-provenance-mcp` binary without modifying any verdict field.
- `src/mcp-server.ts`: Standard MCP JSON-RPC 2.0 stdio server exposing `arkhe_verify_receipt_paid` and `arkhe_verify_receipt_offline`.
- `src/solana-agent-kit-plugin.ts`: Solana Agent Kit plugin (`createArkheVerifySolanaPlugin`) bundling `ARKHE_VERIFY_RECEIPT_X402`, `ARKHE_VERIFY_RECEIPT_OFFLINE`, `ARKHE_GUARD_X402_FETCH`, and `ARKHE_VERIFY_CHECKPOINT_OFFLINE`.
- `pay-sh-listing.json`: Machine-readable catalog manifest for `pay.sh` / `solana.ai`.

## Run Tests & Combined Demo (Entrega 1 + Entrega 2 + Entrega 3)

```powershell
cd solana\arkhe-verify-x402
node --test tests/verify-x402.test.ts
node src/demo-e2e.ts

# Live Solana Devnet (Entrega 1 Vault -> Entrega 2 x402 Gateway -> Entrega 3 solana:checkpoint-pda/v1 anchor PASS):
node src/run-devnet-full.ts 7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB https://api.devnet.solana.com <OWNER_KEYPAIR_JSON>
```

### Live Devnet Proof (verified 2026-11-23)

- **Entrega 1 → Entrega 2 paid `agent-action` verification (0.005 SOL)**: `2mxpAKQT63oXcHCyMc74Pgtcd4z3XF1zoHckYmQpJBoAEke11WrA4CAdUx5bKm4bd6vgVre1jwNASNEtcBHRPVzy` → `overall: PASS`, `llm_output: PASS`
- **Entrega 3 `AnchorCheckpoint` PDA on Devnet**: `4X6WxM5qwqC1wJT9HC7v1jLxmvvanE7zMLmkkiBaijmVwqiMWSZiYAem8Ra5Z6PEJvz3ymBpZ2zv1PXW4bsLxffJ` (`root: 8fc1af9a7edc54eb9d3bb793f26046ced3e0de4ac458b8e6d01ba034318bb56f`)
- **Entrega 3 paid `anchor` receipt (`solana:checkpoint-pda/v1`) verified against Devnet PDA (0.005 SOL)**: `yj7dLsEiZHiGfBL3jcF9KtWGiooAbR7mVDVcni9XJXLRTa3DwYak2CQdYvBXeC4d8qQRJHKkPzasRARzdvsGxUV` → `anchor: PASS`, `binding: PASS`, `overall: PASS` (flipped inclusion hash offline → `anchor: FAIL`, `overall: FAIL`)

## Preserved Arkhe Invariants (I1–I9)

- **I1 / I2**: Payment settles the verification fee only; a `PASS` verdict never authorizes an external effect and never asserts external factual truth.
- **I3**: Every verdict component is computed by `packaging/core/arkhe-provenance-mcp`, never copied from caller input.
- **I8**: `FAIL` and `INCONCLUSIVE` still consume 1 verification unit and are never promoted to `PASS`.
- **I9**: The verifier never receives signing seeds; any third party can re-run `arkhe_verify_receipt_offline` locally with zero network and obtain the identical verdict.
