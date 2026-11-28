// Pluggable Solana x402 settlement verifiers:
// 1. `createSolanaRpcSettlementVerifier`: verifies confirmed SPL (USDC) or SOL transfers via Solana JSON-RPC `getTransaction`.
// 2. `createLocalVaultSettlementVerifier`: verifies settlements executed by Entrega 1 (`LocalSolanaVault`) for deterministic e2e testing.
import { pubkeyFromBase58 } from "../../arkhe-guard-solana/agent/src/base58.ts";
import { createSolanaRpcClient, type RpcCallFn } from "../../arkhe-guard-solana/agent/src/rpc-vault-executor.ts";
import { assertNotMainnetGenesis, DEVNET_RPC } from "../../arkhe-guard-solana/agent/src/solana-tx.ts";
import { type LocalSolanaVault } from "../../arkhe-guard-solana/agent/src/vault-simulator.ts";
import { type X402PaymentProofHeader } from "../../arkhe-guard-solana/agent/src/x402.ts";

export interface SettlementCheckInput {
  proof: X402PaymentProofHeader;
  expectedNetwork: string;
  expectedAsset: string; // "SOL" or Base58 SPL mint
  expectedPayTo: string; // Base58 recipient or ATA
  expectedMinAmount: bigint;
  expectedMemoHash: string;
}

export interface SettlementCheckResult {
  settled: boolean;
  reason?: string;
  observedAmount?: bigint;
  slot?: number;
}

export type SettlementVerifier = (input: SettlementCheckInput) => Promise<SettlementCheckResult>;

/**
 * Verifies a real Solana transaction via `getTransaction` JSON-RPC (Devnet / Localnet).
 * Checks `meta.err === null`, refuses Mainnet genesis hash by default, and confirms either:
 * - SPL token balance delta >= `expectedMinAmount` on `expectedPayTo` for `expectedAsset` mint, OR
 * - Native SOL lamports delta >= `expectedMinAmount` on `expectedPayTo`.
 */
export function createSolanaRpcSettlementVerifier(opts: {
  rpcEndpoint?: string;
  rpcCall?: RpcCallFn;
} = {}): SettlementVerifier {
  const rpcCall = opts.rpcCall ?? createSolanaRpcClient(opts.rpcEndpoint ?? DEVNET_RPC);
  let genesisChecked = false;

  return async (input) => {
    if (!genesisChecked) {
      const genesis = (await rpcCall("getGenesisHash", [])) as string;
      assertNotMainnetGenesis(genesis);
      genesisChecked = true;
    }
    if (input.proof.network !== input.expectedNetwork) {
      return { settled: false, reason: "network_mismatch" };
    }
    if (input.proof.paymentMemoHash !== input.expectedMemoHash) {
      return { settled: false, reason: "memo_hash_mismatch" };
    }

    const tx = (await rpcCall("getTransaction", [
      input.proof.txSignature,
      { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 },
    ])) as {
      slot?: number;
      meta?: {
        err: unknown;
        preBalances?: number[];
        postBalances?: number[];
        preTokenBalances?: Array<{
          accountIndex: number;
          mint: string;
          uiTokenAmount: { amount: string };
        }>;
        postTokenBalances?: Array<{
          accountIndex: number;
          mint: string;
          uiTokenAmount: { amount: string };
        }>;
      };
      transaction?: {
        message?: {
          accountKeys?: Array<string | { pubkey: string }>;
        };
      };
    } | null;

    if (!tx || !tx.meta) return { settled: false, reason: "transaction_not_found" };
    if (tx.meta.err !== null) return { settled: false, reason: "transaction_failed_onchain" };

    const keys = (tx.transaction?.message?.accountKeys ?? []).map((k) =>
      typeof k === "string" ? k : k.pubkey,
    );
    const destIdx = keys.indexOf(input.expectedPayTo);
    if (destIdx < 0) return { settled: false, reason: "pay_to_account_missing" };

    if (input.expectedAsset === "SOL") {
      const pre = BigInt(tx.meta.preBalances?.[destIdx] ?? 0);
      const post = BigInt(tx.meta.postBalances?.[destIdx] ?? 0);
      const delta = post - pre;
      if (delta < input.expectedMinAmount) {
        return { settled: false, reason: "insufficient_sol_transfer", observedAmount: delta };
      }
      return { settled: true, observedAmount: delta, slot: tx.slot };
    }

    const preTok = BigInt(
      tx.meta.preTokenBalances?.find(
        (b) => b.accountIndex === destIdx && b.mint === input.expectedAsset,
      )?.uiTokenAmount.amount ?? "0",
    );
    const postTok = BigInt(
      tx.meta.postTokenBalances?.find(
        (b) => b.accountIndex === destIdx && b.mint === input.expectedAsset,
      )?.uiTokenAmount.amount ?? "0",
    );
    const delta = postTok - preTok;
    if (delta < input.expectedMinAmount) {
      return { settled: false, reason: "insufficient_spl_transfer", observedAmount: delta };
    }
    return { settled: true, observedAmount: delta, slot: tx.slot };
  };
}

/** Verifies settlements recorded by Entrega 1's `LocalSolanaVault` (for deterministic e2e tests & demos). */
export function createLocalVaultSettlementVerifier(vault: LocalSolanaVault): SettlementVerifier {
  return async (input) => {
    if (input.proof.network !== input.expectedNetwork) {
      return { settled: false, reason: "network_mismatch" };
    }
    if (input.proof.paymentMemoHash !== input.expectedMemoHash) {
      return { settled: false, reason: "memo_hash_mismatch" };
    }
    const ev = vault.getExecution(input.proof.txSignature);
    if (!ev) return { settled: false, reason: "tx_not_found_in_vault" };
    const expectedReceiverHex = pubkeyFromBase58(input.expectedPayTo).toString("hex");
    if (ev.receiverHex !== expectedReceiverHex) {
      return { settled: false, reason: "receiver_mismatch" };
    }
    if (ev.paymentMemoHashHex !== input.expectedMemoHash) {
      return { settled: false, reason: "onchain_memo_hash_mismatch" };
    }
    if (input.expectedAsset === "SOL") {
      if (ev.asset.kind !== "sol") return { settled: false, reason: "asset_mismatch" };
    } else {
      const expectedMintHex = pubkeyFromBase58(input.expectedAsset).toString("hex");
      if (ev.asset.kind !== "spl" || ev.asset.mintHex !== expectedMintHex) {
        return { settled: false, reason: "mint_mismatch" };
      }
    }
    if (ev.amount < input.expectedMinAmount) {
      return { settled: false, reason: "insufficient_amount", observedAmount: ev.amount };
    }
    return { settled: true, observedAmount: ev.amount };
  };
}
