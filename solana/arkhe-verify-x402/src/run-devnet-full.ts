// Combined LIVE Solana Devnet verification across ALL THREE deliverables:
//   Entrega 1: Live `arkhe-guard-vault` PDA program on Solana Devnet (`RpcVaultExecutor`)
//   Entrega 2: `Arkhe Verify x402 Gateway` verifying REAL Devnet SOL transfers via `getTransaction`
//   Entrega 3: `solana:checkpoint-pda/v1` anchor receipt verified as `anchor: PASS` against a
//              REAL `CheckpointState` PDA read back from Solana Devnet!
//
// Usage:
//   node src/run-devnet-full.ts <PROGRAM_ID> <RPC_URL> <OWNER_KEYPAIR_JSON>
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ed25519Sign,
  keypairFromSeedHex,
  pubkeyFromBase58,
  SYSTEM_PROGRAM_ID_B58,
} from "../../arkhe-guard-solana/agent/src/base58.ts";
import { jcs } from "../../arkhe-guard-solana/agent/src/canonical.ts";
import {
  CHECKPOINT_PROFILE,
  EvidenceLog,
  MMR_PROFILE_DIGEST_HEX,
  signCheckpoint,
  type Checkpoint,
} from "../../arkhe-guard-solana/agent/src/evidence-log.ts";
import {
  MANDATE_PROFILE,
  signMandate,
  type SolanaMandate,
} from "../../arkhe-guard-solana/agent/src/mandate.ts";
import {
  buildSingleIxTransaction,
  createSolanaRpcClient,
  RpcVaultExecutor,
} from "../../arkhe-guard-solana/agent/src/rpc-vault-executor.ts";
import { DEVNET_GENESIS_HASH, DEVNET_RPC } from "../../arkhe-guard-solana/agent/src/solana-tx.ts";
import { buildCheckpointEd25519IxData } from "../../arkhe-guard-solana/agent/src/vault-simulator.ts";
import { startX402VerifyGateway } from "./gateway.ts";
import { paidVerifyViaArkheGuard } from "./mcp-server.ts";
import { createSolanaRpcSettlementVerifier } from "./settlement.ts";
import { startProvenanceUpstream, verifyOfflineViaMcpBinary } from "./upstream.ts";

function sha256(buf: Uint8Array | string): Buffer {
  return createHash("sha256").update(buf).digest();
}

function sha256FileHex(path: string): string {
  return sha256(readFileSync(path)).toString("hex");
}

function rfc6962LeafHash(data: Buffer): Buffer {
  return sha256(Buffer.concat([Buffer.from([0x00]), data]));
}

function rfc6962NodeHash(left: Buffer, right: Buffer): Buffer {
  return sha256(Buffer.concat([Buffer.from([0x01]), left, right]));
}

/** Builds a 2-leaf RFC 6962 tree and returns root + inclusion proof for index 1. */
function rfc6962TwoLeafProof(leaf0: Buffer, leaf1: Buffer): { rootHex: string; hashes: string[] } {
  const h0 = rfc6962LeafHash(leaf0);
  const h1 = rfc6962LeafHash(leaf1);
  const root = rfc6962NodeHash(h0, h1);
  return { rootHex: root.toString("hex"), hashes: [h0.toString("hex")] };
}

function signArkheReceiptV1(body: Record<string, unknown>, seedHex: string) {
  const kp = keypairFromSeedHex(seedHex);
  const preimage = Buffer.concat([
    Buffer.from("ARKHE-RECEIPT-V1\n", "utf8"),
    Buffer.from(jcs(body), "utf8"),
  ]);
  const id = sha256(preimage).toString("hex");
  const sig = ed25519Sign(preimage, kp.privateKey).toString("hex");
  return {
    schema: "arkhe-receipt/v1",
    id,
    body,
    signer: kp.publicKeyHex,
    signature: sig,
  };
}

async function transferSol(
  rpcCall: ReturnType<typeof createSolanaRpcClient>,
  from: ReturnType<typeof keypairFromSeedHex>,
  toAddress: string,
  lamports: bigint,
): Promise<string> {
  const bh = (await rpcCall("getLatestBlockhash", [{ commitment: "confirmed" }])) as {
    value: { blockhash: string };
  };
  const data = Buffer.alloc(12);
  data.writeUInt32LE(2, 0);
  data.writeBigUInt64LE(lamports, 4);
  const tx = buildSingleIxTransaction(from, bh.value.blockhash, {
    programId: SYSTEM_PROGRAM_ID_B58,
    accounts: [
      { pubkey: from.address, isSigner: true, isWritable: true },
      { pubkey: toAddress, isSigner: false, isWritable: true },
    ],
    data,
  });
  const sig = (await rpcCall("sendTransaction", [
    tx.wireBytes.toString("base64"),
    { encoding: "base64", preflightCommitment: "confirmed" },
  ])) as string;
  for (let i = 0; i < 45; i++) {
    const st = (await rpcCall("getSignatureStatuses", [[sig], { searchTransactionHistory: true }])) as {
      value: Array<{ err: unknown; confirmationStatus?: string } | null>;
    };
    const item = st.value[0];
    if (item?.err) throw new Error(`transferSol failed: ${JSON.stringify(item.err)}`);
    if (item?.confirmationStatus === "confirmed" || item?.confirmationStatus === "finalized") {
      return sig;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error(`transferSol confirmation timeout: ${sig}`);
}

async function main() {
  const programId = process.env.PROGRAM_ID ?? process.argv[2];
  const rpcUrl = process.env.RPC_URL ?? process.argv[3] ?? DEVNET_RPC;
  const keypairFile = process.env.OWNER_KEYPAIR_FILE ?? process.argv[4];
  if (!programId || !keypairFile) {
    throw new Error("Usage: node src/run-devnet-full.ts <PROGRAM_ID> <RPC_URL> <OWNER_KEYPAIR_JSON>");
  }
  pubkeyFromBase58(programId);

  const ownerArr = JSON.parse(readFileSync(keypairFile, "utf8")) as number[];
  const ownerKp = keypairFromSeedHex(Buffer.from(ownerArr.slice(0, 32)).toString("hex"));
  const agentKp = keypairFromSeedHex(randomBytes(32).toString("hex"));
  const logKp = keypairFromSeedHex(randomBytes(32).toString("hex"));
  const gatewayPayToKp = keypairFromSeedHex(randomBytes(32).toString("hex"));

  const rpcCall = createSolanaRpcClient(rpcUrl);
  const executor = new RpcVaultExecutor({
    programId,
    ownerAddress: ownerKp.address,
    agentKeypair: agentKp,
    rpcCall,
  });
  const genesis = await executor.assertSafeCluster();
  const network = `solana:${genesis}`;
  if (genesis !== DEVNET_GENESIS_HASH && rpcUrl === DEVNET_RPC) {
    throw new Error(`unexpected Devnet genesis: ${genesis}`);
  }

  console.log("=== LIVE SOLANA DEVNET: Entrega 1 + Entrega 2 + Entrega 3 ===");
  console.log("Cluster:", rpcUrl, "| Network:", network);
  console.log("Program ID:", programId);
  console.log("Vault PDA:", executor.vaultPda.address);
  console.log("Gateway payTo:", gatewayPayToKp.address);

  // Fund ephemeral agent (for tx fees + MandateState rent) and top up vault_sol PDA
  const fundAgentSig = await transferSol(rpcCall, ownerKp, agentKp.address, 25_000_000n);
  console.log("[0a] Funded ephemeral agent (0.025 SOL):", fundAgentSig);
  const fundVaultSig = await transferSol(rpcCall, ownerKp, executor.vaultSolPda.address, 25_000_000n);
  console.log("[0b] Funded vault_sol PDA (0.025 SOL):", fundVaultSig);

  // Start real rebuilt packaging/core `arkhe-provenance-mcp` + Entrega 2 x402 Gateway with REAL Solana RPC settlement verifier!
  const upstream = await startProvenanceUpstream();
  const gateway = await startX402VerifyGateway({
    upstreamBaseUrl: upstream.baseUrl,
    network,
    asset: "SOL",
    priceMinor: 5_000_000n, // 0.005 SOL per verification
    payTo: gatewayPayToKp.address,
    verifySettlement: createSolanaRpcSettlementVerifier({ rpcCall }),
  });

  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const gate0Dir = resolve(here, "../../../packaging/core/fixtures/gate0");
    const trust = JSON.parse(readFileSync(resolve(gate0Dir, "trust.json"), "utf8"));
    const commit = JSON.parse(readFileSync(resolve(gate0Dir, "commit.json"), "utf8"));
    const action = JSON.parse(readFileSync(resolve(gate0Dir, "action.json"), "utf8"));
    const verdictReceipt = JSON.parse(readFileSync(resolve(gate0Dir, "verdict.json"), "utf8"));

    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const mandate: SolanaMandate = {
      profile: MANDATE_PROFILE,
      vaultHex: executor.vaultHex,
      agentHex: agentKp.publicKeyHex,
      asset: { kind: "sol" },
      allowedReceiversHex: [gatewayPayToKp.publicKeyHex],
      maxTotal: 15_000_000n,  // 0.015 SOL total (enough for 3 paid verifications)
      maxPerCall: 5_000_000n, // 0.005 SOL per call
      notBeforeUnix: nowSec - 60n,
      expiresAtUnix: nowSec + 3600n,
      nonce: nowSec,
      policyId: "devnet-x402-verify-e2e",
    };
    const mandateSig = signMandate(mandate, ownerKp.privateKey);
    const log = new EvidenceLog();

    const paidOpts = {
      gatewayBaseUrl: gateway.baseUrl,
      mandate,
      ownerPubkeyBytes: ownerKp.publicKeyBytes,
      mandateSignatureBytes: mandateSig,
      agentHex: agentKp.publicKeyHex,
      vault: executor,
      log,
      expectedNetwork: network,
    };

    // ---- LIVE TEST A: Entrega 1 (Devnet Vault) pays Entrega 2 (x402 Gateway + Solana RPC getTransaction) ----
    const actionReq = {
      receipt: action,
      trust,
      expect_purpose: "gate0-lab",
      plan_sha256: sha256FileHex(resolve(gate0Dir, "plan.json")),
      output_sha256: sha256FileHex(resolve(gate0Dir, "artifact.bin")),
      model_sha256: sha256FileHex(resolve(gate0Dir, "model.json")),
      artifact_sha256: sha256FileHex(resolve(gate0Dir, "artifact.bin")),
      invariant: verdictReceipt,
      expect_invariant: "invariant.valor-present",
    };
    const resA = await paidVerifyViaArkheGuard(actionReq, {
      ...paidOpts,
      idempotencyKey: `devnet-action-${Number(nowSec)}`,
    });
    if (resA.status !== "verified_paid" || resA.verdict?.overall !== "PASS") {
      throw new Error(`LIVE TEST A FAILED: ${JSON.stringify(resA)}`);
    }
    console.log(
      "[1] LIVE Entrega 1 -> Entrega 2 paid on Solana Devnet:",
      resA.payment?.txSignature,
      "| overall:",
      resA.verdict.overall,
      "| llm_output:",
      resA.verdict.components.llm_output,
    );

    // ---- LIVE TEST B: Entrega 3 (Anchor commit.id into REAL Devnet CheckpointState PDA -> anchor: PASS!) ----
    const logId = `arkhe-anchor-${Number(nowSec)}`;
    const setKeySig = await executor.setLogKey(ownerKp, logId, logKp.publicKeyBytes);
    console.log("[2] SetLogKey on Solana Devnet:", setKeySig);

    const anchorRef = `solana-devnet:${programId}:${logId}`;
    const leaf0 = Buffer.from(`arkhe-anchor-entry/v1\n${"11".repeat(32)}\nprev-entry`, "utf8");
    const leaf1 = Buffer.from(`arkhe-anchor-entry/v1\n${commit.id}\n${anchorRef}`, "utf8");
    const { rootHex, hashes } = rfc6962TwoLeafProof(leaf0, leaf1);

    const solanaCheckpoint: Checkpoint = {
      profile: CHECKPOINT_PROFILE,
      log_id: logId,
      mmr_profile_digest: MMR_PROFILE_DIGEST_HEX,
      root_hex: rootHex,
      leaf_count: 2,
      issued_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    };
    const ckpSigHex = signCheckpoint(solanaCheckpoint, logKp.privateKey).toString("hex");
    const anchorTxSig = await executor.anchorCheckpoint({
      ed25519IxData: buildCheckpointEd25519IxData(solanaCheckpoint, logKp.publicKeyBytes, ckpSigHex),
      checkpoint: solanaCheckpoint,
    });
    console.log("[3] AnchorCheckpoint confirmed on Solana Devnet:", anchorTxSig);

    // Read the anchored CheckpointState PDA BACK from public Solana Devnet!
    const onChainCheckpoint = await executor.getCheckpoint(logId);
    if (!onChainCheckpoint || onChainCheckpoint.root_hex !== rootHex) {
      throw new Error("on-chain CheckpointState PDA readback mismatch");
    }
    console.log("[4] Read CheckpointState PDA back from Solana Devnet | root:", onChainCheckpoint.root_hex);

    // Sign a real arkhe-receipt/v1 `anchor` receipt (Gate 0 anchor key: 0x03 * 32)
    const anchorReceipt = signArkheReceiptV1(
      {
        commit_id: commit.id,
        issuer: "anchor",
        kind: "anchor",
        observed: "confirmed",
        reference: anchorRef,
        transport: "solana:checkpoint-pda/v1",
      },
      "03".repeat(32),
    );

    const anchorVerifyReq = {
      receipt: anchorReceipt,
      trust,
      expect_purpose: "gate0-lab",
      commit_id: commit.id,
      anchor_checkpoint: {
        schema: "arkhe-anchor-checkpoint/v1",
        transport: "solana:checkpoint-pda/v1",
        origin: `solana:${genesis}:${programId}:${executor.vaultPda.address}:${logId}`,
        tree_size: onChainCheckpoint.leaf_count,
        root_sha256: onChainCheckpoint.root_hex,
        log_public_key_hex: logKp.publicKeyHex,
        checkpoint_signature: ckpSigHex,
        solana_checkpoint: onChainCheckpoint,
      },
      anchor_inclusion: {
        schema: "arkhe-anchor-inclusion/v1",
        leaf_index: 1,
        tree_size: 2,
        hashes,
      },
    };

    // Pay for verification via Entrega 1 -> Entrega 2 on Devnet and verify `anchor: PASS`!
    const resB = await paidVerifyViaArkheGuard(anchorVerifyReq, {
      ...paidOpts,
      idempotencyKey: `devnet-anchor-${Number(nowSec)}`,
    });
    if (
      resB.status !== "verified_paid" ||
      resB.verdict?.overall !== "PASS" ||
      resB.verdict?.components.anchor !== "PASS"
    ) {
      throw new Error(`LIVE TEST B FAILED: ${JSON.stringify(resB)}`);
    }
    console.log(
      "[5] LIVE Entrega 3 anchor receipt verified via x402 on Devnet:",
      resB.payment?.txSignature,
      "| anchor:",
      resB.verdict.components.anchor,
      "| binding:",
      resB.verdict.components.binding,
      "| overall:",
      resB.verdict.overall,
    );

    // Negative check (offline, zero fee): 1-byte tamper on Solana checkpoint root -> anchor: FAIL!
    const tamperedReq = structuredClone(anchorVerifyReq);
    tamperedReq.anchor_inclusion.hashes[0] = "ff".repeat(32);
    const tamperedVerdict = await verifyOfflineViaMcpBinary(tamperedReq);
    if (tamperedVerdict.overall !== "FAIL" || tamperedVerdict.components.anchor !== "FAIL") {
      throw new Error(`NEGATIVE CHECK FAILED: ${JSON.stringify(tamperedVerdict)}`);
    }
    console.log(
      "[6] Offline tamper contrast (flipped inclusion hash): anchor:",
      tamperedVerdict.components.anchor,
      "| overall:",
      tamperedVerdict.overall,
    );
    console.log("Gateway metered units:", gateway.meterLog.length, "| All paid via live Solana Devnet!");
  } finally {
    await gateway.close();
    await upstream.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
