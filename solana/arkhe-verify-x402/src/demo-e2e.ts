// Combined Entrega 1 + Entrega 2 end-to-end demo:
// An agent bounded by Arkhe Guard Solana (owner-signed USDC mandate) pays the
// Arkhe Verify x402 Gateway (`POST /v1/verify`), backed by the REAL `packaging/core`
// `arkhe-provenance-mcp` binary, verifies real `fixtures/gate0` receipts, anchors
// the audit log checkpoint, and re-verifies everything offline!
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { base58Encode, keypairFromSeedHex } from "../../arkhe-guard-solana/agent/src/base58.ts";
import { EvidenceLog } from "../../arkhe-guard-solana/agent/src/evidence-log.ts";
import {
  MANDATE_PROFILE,
  signMandate,
  type SolanaMandate,
} from "../../arkhe-guard-solana/agent/src/mandate.ts";
import {
  buildCheckpointEd25519IxData,
  LocalSolanaVault,
} from "../../arkhe-guard-solana/agent/src/vault-simulator.ts";
import { startX402VerifyGateway } from "./gateway.ts";
import { paidVerifyViaArkheGuard } from "./mcp-server.ts";
import { createLocalVaultSettlementVerifier } from "./settlement.ts";
import { startProvenanceUpstream, verifyOfflineViaMcpBinary } from "./upstream.ts";

const NETWORK = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const USDC_MINT_HEX = "22".repeat(32);
const USDC_MINT_B58 = base58Encode(Buffer.from(USDC_MINT_HEX, "hex"));

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const gate0Dir = resolve(here, "../../../packaging/core/fixtures/gate0");

  const ownerKp = keypairFromSeedHex("11".repeat(32));
  const agentKp = keypairFromSeedHex("22".repeat(32));
  const logKp = keypairFromSeedHex("55".repeat(32));
  const gatewayReceiverKp = keypairFromSeedHex("44".repeat(32));
  const vaultHex = "aa".repeat(32);

  const vault = new LocalSolanaVault(ownerKp.publicKeyHex, ownerKp.publicKeyBytes, vaultHex);
  vault.fundSpl(USDC_MINT_HEX, 1_000_000n); // 1.00 USDC
  vault.setLogKey(ownerKp.publicKeyHex, "arkhe-verify-x402-demo", logKp.publicKeyBytes);

  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const mandate: SolanaMandate = {
    profile: MANDATE_PROFILE,
    vaultHex,
    agentHex: agentKp.publicKeyHex,
    asset: { kind: "spl", mintHex: USDC_MINT_HEX },
    allowedReceiversHex: [gatewayReceiverKp.publicKeyHex],
    maxTotal: 100_000n,   // 0.10 USDC total
    maxPerCall: 25_000n,  // 0.025 USDC per call
    notBeforeUnix: nowSec - 60n,
    expiresAtUnix: nowSec + 3600n,
    nonce: 1n,
    policyId: "x402-arkhe-verify-v1",
  };
  const mandateSig = signMandate(mandate, ownerKp.privateKey);
  const log = new EvidenceLog();

  const upstream = await startProvenanceUpstream();
  const gateway = await startX402VerifyGateway({
    upstreamBaseUrl: upstream.baseUrl,
    network: NETWORK,
    asset: USDC_MINT_B58,
    priceMinor: 10_000n, // 0.01 USDC per verification
    payTo: gatewayReceiverKp.address,
    verifySettlement: createLocalVaultSettlementVerifier(vault),
  });

  try {
    console.log("=== Entrega 1 (Arkhe Guard) × Entrega 2 (Arkhe Verify x402) ===");
    console.log("Real upstream binary:", upstream.binaryPath);
    console.log("x402 Gateway:", gateway.baseUrl, "| Price: 0.01 USDC\n");

    const trust = JSON.parse(readFileSync(resolve(gate0Dir, "trust.json"), "utf8"));
    const action = JSON.parse(readFileSync(resolve(gate0Dir, "action.json"), "utf8"));
    const verdictReceipt = JSON.parse(readFileSync(resolve(gate0Dir, "verdict.json"), "utf8"));
    const planSha = sha256File(resolve(gate0Dir, "plan.json"));
    const outputSha = sha256File(resolve(gate0Dir, "artifact.bin"));
    const modelSha = sha256File(resolve(gate0Dir, "model.json"));

    const clientOpts = {
      gatewayBaseUrl: gateway.baseUrl,
      mandate,
      ownerPubkeyBytes: ownerKp.publicKeyBytes,
      mandateSignatureBytes: mandateSig,
      agentHex: agentKp.publicKeyHex,
      vault,
      log,
      expectedNetwork: NETWORK,
    };

    // 1. Agent-action WITHOUT invariant -> paid 0.01 USDC, real verifier returns INCONCLUSIVE (I6/I7/I8!)
    const res1 = await paidVerifyViaArkheGuard(
      {
        receipt: action,
        trust,
        expect_purpose: "gate0-lab",
        plan_sha256: planSha,
        output_sha256: outputSha,
        model_sha256: modelSha,
        artifact_sha256: outputSha,
      },
      { ...clientOpts, idempotencyKey: "demo-call-1" },
    );
    console.log(
      "[1] agent-action WITHOUT invariant (0.01 USDC):",
      res1.status,
      "| overall:",
      res1.verdict?.overall,
      "| llm_output:",
      res1.verdict?.components.llm_output,
    );

    // 2. Same agent-action WITH signed invariant + expect_invariant -> paid 0.01 USDC, returns PASS!
    const verifyWithInvariant = {
      receipt: action,
      trust,
      expect_purpose: "gate0-lab",
      plan_sha256: planSha,
      output_sha256: outputSha,
      model_sha256: modelSha,
      artifact_sha256: outputSha,
      invariant: verdictReceipt,
      expect_invariant: "invariant.valor-present",
    };
    const res2 = await paidVerifyViaArkheGuard(verifyWithInvariant, {
      ...clientOpts,
      idempotencyKey: "demo-call-2",
    });
    console.log(
      "[2] agent-action WITH invariant (0.01 USDC):",
      res2.status,
      "| overall:",
      res2.verdict?.overall,
      "| llm_output:",
      res2.verdict?.components.llm_output,
    );

    // 3. Independent offline re-verification via local binary (zero network, zero fee, I1/I9)
    const offlineVerdict = await verifyOfflineViaMcpBinary(verifyWithInvariant);
    console.log(
      "[3] Independent offline recomputation matches paid verdict:",
      JSON.stringify(offlineVerdict) === JSON.stringify(res2.verdict),
    );

    // 4. Anchor audit log MMR checkpoint and verify offline in Arkhe WASM
    const { checkpoint, signatureHex } = log.checkpoint(
      "arkhe-verify-x402-demo",
      logKp.privateKey,
      new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    );
    await vault.anchorCheckpoint({
      ed25519IxData: buildCheckpointEd25519IxData(checkpoint, logKp.publicKeyBytes, signatureHex),
      checkpoint,
    });
    const anchored = (await vault.getCheckpoint("arkhe-verify-x402-demo"))!;
    const wasmCheck = log.verifyRecordOffline(1, anchored, signatureHex, logKp.publicKeyBytes);
    console.log("[4] Anchored MMR checkpoint verified offline in Arkhe WASM:", wasmCheck);
    console.log("Gateway metered units:", gateway.meterLog.length, "| Vault spent:", Number(await vault.getSpent(mandate.policyId)) || Number(1_000_000n - vault.getSplBalance(USDC_MINT_HEX)) / 1e6, "USDC");
  } finally {
    await gateway.close();
    await upstream.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
