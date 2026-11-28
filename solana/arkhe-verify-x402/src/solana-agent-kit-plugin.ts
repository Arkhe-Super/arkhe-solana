// Solana Agent Kit compatible plugin exposing Arkhe Verify (x402 + offline) and
// Arkhe Guard Solana (mandated x402 spending + Arkhe WASM MMR verification).
import {
  verifyCheckpointSignature,
  type Checkpoint,
} from "../../arkhe-guard-solana/agent/src/evidence-log.ts";
import {
  verifyInclusionWithArkheWasm,
  type ProofStep,
} from "../../arkhe-guard-solana/agent/src/mmr.ts";
import {
  guardedX402Fetch,
  type X402GuardOptions,
} from "../../arkhe-guard-solana/agent/src/x402.ts";
import {
  paidVerifyViaArkheGuard,
  type PaidVerifyClientOptions,
} from "./mcp-server.ts";
import { defaultProvenanceBinaryPath, verifyOfflineViaMcpBinary } from "./upstream.ts";

export interface SolanaAgentKitAction {
  name: string;
  similes: string[];
  description: string;
  examples: Array<Array<{ input: Record<string, unknown>; output: Record<string, unknown>; explanation: string }>>;
  handler: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export interface SolanaAgentKitPlugin {
  name: string;
  version: string;
  actions: SolanaAgentKitAction[];
}

export interface ArkheSolanaPluginConfig {
  paidVerify?: PaidVerifyClientOptions;
  x402Guard?: X402GuardOptions;
  provenanceBin?: string;
}

/**
 * Creates a Solana Agent Kit plugin bundling Arkhe's three verifiable agent primitives:
 * 1. `ARKHE_VERIFY_RECEIPT_X402` — pays x402 USDC fee inside an Arkhe Guard mandate and returns `arkhe-verdict/v1`.
 * 2. `ARKHE_VERIFY_RECEIPT_OFFLINE` — recomputes `arkhe-receipt/v1` locally with zero network/fee.
 * 3. `ARKHE_GUARD_X402_FETCH` — calls any x402 API bounded by an owner-signed Solana mandate.
 * 4. `ARKHE_VERIFY_CHECKPOINT_OFFLINE` — checks an anchored Solana MMR checkpoint using compiled Arkhe WASM.
 */
export function createArkheVerifySolanaPlugin(
  config: ArkheSolanaPluginConfig,
): SolanaAgentKitPlugin {
  return {
    name: "arkhe-solana-ai",
    version: "0.1.0",
    actions: [
      {
        name: "ARKHE_VERIFY_RECEIPT_X402",
        similes: ["verify arkhe receipt paid", "x402 receipt verification", "check provenance receipt"],
        description:
          "Verify an arkhe-receipt/v1 via an Arkhe Verify x402 USDC gateway using an owner-signed Solana mandate. PASS does not authorize effects (I1/I2).",
        examples: [
          [
            {
              input: {
                receipt: { schema: "arkhe-receipt/v1" },
                trust: { schema: "arkhe-trust/v1" },
                expect_purpose: "gate0-lab",
              },
              output: { status: "verified_paid", overall: "PASS" },
              explanation: "Pays verification fee within mandate and returns independent arkhe-verdict/v1.",
            },
          ],
        ],
        handler: async (input) => {
          if (!config.paidVerify) {
            throw new Error("paidVerify option is not configured on arkhe-solana-ai plugin");
          }
          const { idempotencyKey, ...verifyReq } = input;
          const res = await paidVerifyViaArkheGuard(verifyReq, {
            ...config.paidVerify,
            idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : undefined,
          });
          return res as unknown as Record<string, unknown>;
        },
      },
      {
        name: "ARKHE_VERIFY_RECEIPT_OFFLINE",
        similes: ["verify receipt offline", "recompute arkhe receipt locally"],
        description:
          "Independently recompute an arkhe-receipt/v1 offline with packaging/core arkhe-provenance-mcp (zero network, zero fee, I1/I9).",
        examples: [
          [
            {
              input: { receipt: {}, trust: {}, expect_purpose: "gate0-lab" },
              output: { schema: "arkhe-verdict/v1", overall: "PASS" },
              explanation: "Recomputes Ed25519 signature and component hashes locally.",
            },
          ],
        ],
        handler: async (input) => {
          const verdict = await verifyOfflineViaMcpBinary(
            input,
            config.provenanceBin ?? defaultProvenanceBinaryPath(),
          );
          return verdict as unknown as Record<string, unknown>;
        },
      },
      {
        name: "ARKHE_GUARD_X402_FETCH",
        similes: ["guarded x402 fetch", "pay x402 within mandate"],
        description:
          "Call an HTTP 402 (x402) API bounded by an owner-signed Arkhe Guard Solana mandate PDA and record evidence in an Arkhe BLAKE3 MMR log.",
        examples: [
          [
            {
              input: { url: "https://api.example/x402", trigger: "Fetch market data" },
              output: { status: "paid_and_fetched", httpStatus: 200 },
              explanation: "Pays within mandate allowlist & budget cap; prompt injections outside mandate fail on-chain.",
            },
          ],
        ],
        handler: async (input) => {
          if (!config.x402Guard) {
            throw new Error("x402Guard option is not configured on arkhe-solana-ai plugin");
          }
          const url = String(input.url ?? "");
          const trigger = String(input.trigger ?? "");
          const res = await guardedX402Fetch(url, trigger, config.x402Guard);
          return res as unknown as Record<string, unknown>;
        },
      },
      {
        name: "ARKHE_VERIFY_CHECKPOINT_OFFLINE",
        similes: ["verify mmr checkpoint", "verify solana anchor offline"],
        description:
          "Verify an anchored Solana arkhe-mmr-checkpoint@1 Ed25519 signature and BLAKE3 MMR leaf inclusion proof offline using compiled Arkhe WASM.",
        examples: [
          [
            {
              input: {
                checkpoint: {},
                signatureHex: "...",
                trustedLogPubkeyHex: "...",
                leafHex: "...",
                proof: [],
              },
              output: { signatureValid: true, inclusionValid: true, verified: true },
              explanation: "Independently verifies checkpoint signature and leaf inclusion offline.",
            },
          ],
        ],
        handler: async (input) => {
          const checkpoint = input.checkpoint as Checkpoint;
          const signatureHex = String(input.signatureHex ?? "");
          const trustedLogPubkey = Buffer.from(String(input.trustedLogPubkeyHex ?? ""), "hex");
          const leaf = Uint8Array.from(Buffer.from(String(input.leafHex ?? ""), "hex"));
          const proof = input.proof as ProofStep[];
          const signatureValid = verifyCheckpointSignature(checkpoint, signatureHex, trustedLogPubkey);
          const inclusionValid = verifyInclusionWithArkheWasm(
            leaf,
            checkpoint.leaf_count,
            proof,
            checkpoint.root_hex,
          );
          return {
            signatureValid,
            inclusionValid,
            verified: signatureValid && inclusionValid,
          };
        },
      },
    ],
  };
}
