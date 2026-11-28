import { test } from "node:test";
import assert from "node:assert/strict";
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
import {
  DEVNET_GENESIS_HASH,
  MAINNET_GENESIS_HASH,
} from "../../arkhe-guard-solana/agent/src/solana-tx.ts";
import { startX402VerifyGateway } from "../src/gateway.ts";
import { handleMcpJsonRpc, paidVerifyViaArkheGuard } from "../src/mcp-server.ts";
import {
  createLocalVaultSettlementVerifier,
  createSolanaRpcSettlementVerifier,
} from "../src/settlement.ts";
import { createArkheVerifySolanaPlugin } from "../src/solana-agent-kit-plugin.ts";
import { startProvenanceUpstream } from "../src/upstream.ts";

const here = dirname(fileURLToPath(import.meta.url));
const gate0Dir = resolve(here, "../../../packaging/core/fixtures/gate0");
const NETWORK = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const USDC_MINT_HEX = "22".repeat(32);
const USDC_MINT_B58 = base58Encode(Buffer.from(USDC_MINT_HEX, "hex"));

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function loadGate0Fixtures() {
  const trust = JSON.parse(readFileSync(resolve(gate0Dir, "trust.json"), "utf8"));
  const admission = JSON.parse(readFileSync(resolve(gate0Dir, "admission.json"), "utf8"));
  const action = JSON.parse(readFileSync(resolve(gate0Dir, "action.json"), "utf8"));
  const verdictReceipt = JSON.parse(readFileSync(resolve(gate0Dir, "verdict.json"), "utf8"));
  return {
    trust,
    admission,
    action,
    verdictReceipt,
    subjectSha: sha256File(resolve(gate0Dir, "subject.bin")),
    policySha: sha256File(resolve(gate0Dir, "policy.json")),
    planSha: sha256File(resolve(gate0Dir, "plan.json")),
    outputSha: sha256File(resolve(gate0Dir, "artifact.bin")),
    modelSha: sha256File(resolve(gate0Dir, "model.json")),
  };
}

test("x402 gateway wraps real packaging/core arkhe-provenance-mcp binary: PASS, 1-byte tamper FAIL, INCONCLUSIVE vs PASS invariant discharge, idempotency, and replay refusal", async (t) => {
  const fx = loadGate0Fixtures();
  const ownerKp = keypairFromSeedHex("11".repeat(32));
  const agentKp = keypairFromSeedHex("22".repeat(32));
  const logKp = keypairFromSeedHex("55".repeat(32));
  const gatewayPayTo = keypairFromSeedHex("44".repeat(32));
  const vaultHex = "aa".repeat(32);

  const vault = new LocalSolanaVault(ownerKp.publicKeyHex, ownerKp.publicKeyBytes, vaultHex);
  vault.fundSpl(USDC_MINT_HEX, 1_000_000n);
  vault.setLogKey(ownerKp.publicKeyHex, "verify-x402-test", logKp.publicKeyBytes);

  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const mandate: SolanaMandate = {
    profile: MANDATE_PROFILE,
    vaultHex,
    agentHex: agentKp.publicKeyHex,
    asset: { kind: "spl", mintHex: USDC_MINT_HEX },
    allowedReceiversHex: [gatewayPayTo.publicKeyHex],
    maxTotal: 100_000n,
    maxPerCall: 25_000n,
    notBeforeUnix: nowSec - 60n,
    expiresAtUnix: nowSec + 3600n,
    nonce: 1n,
    policyId: "x402-verify-suite",
  };
  const mandateSig = signMandate(mandate, ownerKp.privateKey);
  const log = new EvidenceLog();

  const upstream = await startProvenanceUpstream();
  t.after(async () => upstream.stop());

  const gateway = await startX402VerifyGateway({
    upstreamBaseUrl: upstream.baseUrl,
    network: NETWORK,
    asset: USDC_MINT_B58,
    priceMinor: 10_000n,
    payTo: gatewayPayTo.address,
    verifySettlement: createLocalVaultSettlementVerifier(vault),
  });
  t.after(async () => gateway.close());

  // Check health and pay.sh well-known catalog
  const health = (await (await fetch(`${gateway.baseUrl}/health`)).json()) as { status: string };
  assert.equal(health.status, "ok");
  const catalog = (await (await fetch(`${gateway.baseUrl}/.well-known/x402.json`)).json()) as {
    x402Version: number;
  };
  assert.equal(catalog.x402Version, 2);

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

  // 1. Valid admission receipt -> PASS
  const admissionReq = {
    receipt: fx.admission,
    trust: fx.trust,
    expect_purpose: "gate0-lab",
    subject_sha256: fx.subjectSha,
    policy_sha256: fx.policySha,
  };
  const rPass = await paidVerifyViaArkheGuard(admissionReq, {
    ...clientOpts,
    idempotencyKey: "k-admission-1",
  });
  assert.equal(rPass.status, "verified_paid");
  assert.equal(rPass.verdict?.overall, "PASS");
  assert.equal(rPass.verdict?.components.signature, "PASS");
  assert.equal(rPass.verdict?.components.subject, "PASS");

  // 2. Idempotent retry with same key and same body -> returns 200 without charging again!
  const retryRes = await fetch(`${gateway.baseUrl}/v1/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "k-admission-1" },
    body: JSON.stringify(admissionReq),
  });
  assert.equal(retryRes.status, 200);
  assert.equal(retryRes.headers.get("x-arkhe-idempotent-replay"), "true");
  assert.equal(gateway.meterLog.length, 1);

  // 3. Same Idempotency-Key with DIFFERENT body -> 409 conflict!
  const conflictRes = await fetch(`${gateway.baseUrl}/v1/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "k-admission-1" },
    body: JSON.stringify({ ...admissionReq, subject_sha256: "00".repeat(32) }),
  });
  assert.equal(conflictRes.status, 409);
  assert.equal(gateway.meterLog.length, 1);

  // 4. Tampered subject digest (1-byte flip contrast) -> signature PASS, subject FAIL, overall FAIL, still metered (I8)
  const rFail = await paidVerifyViaArkheGuard(
    { ...admissionReq, subject_sha256: "ff".repeat(32) },
    { ...clientOpts, idempotencyKey: "k-admission-tamper" },
  );
  assert.equal(rFail.status, "verified_paid");
  assert.equal(rFail.verdict?.overall, "FAIL");
  assert.equal(rFail.verdict?.components.signature, "PASS");
  assert.equal(rFail.verdict?.components.subject, "FAIL");
  assert.equal(gateway.meterLog.length, 2);

  // 5. agent-action WITHOUT invariant -> INCONCLUSIVE (llm_output: INCONCLUSIVE, I6/I7/I8)
  const actionBase = {
    receipt: fx.action,
    trust: fx.trust,
    expect_purpose: "gate0-lab",
    plan_sha256: fx.planSha,
    output_sha256: fx.outputSha,
    model_sha256: fx.modelSha,
    artifact_sha256: fx.outputSha,
  };
  const rInc = await paidVerifyViaArkheGuard(actionBase, { ...clientOpts, idempotencyKey: "k-inc" });
  assert.equal(rInc.verdict?.overall, "INCONCLUSIVE");
  assert.equal(rInc.verdict?.components.llm_output, "INCONCLUSIVE");

  // 6. agent-action WITH invariant + expect_invariant -> PASS (llm_output: PASS)
  const actionWithInv = {
    ...actionBase,
    invariant: fx.verdictReceipt,
    expect_invariant: "invariant.valor-present",
  };
  const rInvPass = await paidVerifyViaArkheGuard(actionWithInv, {
    ...clientOpts,
    idempotencyKey: "k-inv-pass",
  });
  assert.equal(rInvPass.verdict?.overall, "PASS");
  assert.equal(rInvPass.verdict?.components.llm_output, "PASS");
  assert.equal(gateway.meterLog.length, 4);

  // 7. Replaying a consumed Solana txSignature directly against the gateway is rejected with 402
  const reusedProof = Buffer.from(
    JSON.stringify({
      x402Version: 2,
      scheme: "exact",
      network: NETWORK,
      txSignature: rPass.payment!.txSignature,
      vault: base58Encode(Buffer.from(vaultHex, "hex")),
      mandateId: "00".repeat(32),
      paymentMemoHash: rPass.payment!.paymentMemoHash,
      payer: agentKp.address,
      payTo: gatewayPayTo.address,
      asset: USDC_MINT_B58,
      amount: "10000",
    }),
    "utf8",
  ).toString("base64");
  const replayRes = await fetch(`${gateway.baseUrl}/v1/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", "payment-signature": reusedProof },
    body: JSON.stringify(admissionReq),
  });
  assert.equal(replayRes.status, 402);

  // 8. MCP JSON-RPC + Solana Agent Kit plugin tools work end-to-end
  const mcpList = await handleMcpJsonRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal((mcpList!.result as { tools: unknown[] }).tools.length, 2);

  const mcpOffline = await handleMcpJsonRpc({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "arkhe_verify_receipt_offline", arguments: actionWithInv },
  });
  const mcpOfflineVerdict = JSON.parse(
    (mcpOffline!.result as { content: Array<{ text: string }> }).content[0].text,
  );
  assert.equal(mcpOfflineVerdict.overall, "PASS");
  assert.equal(mcpOfflineVerdict.components.llm_output, "PASS");

  const plugin = createArkheVerifySolanaPlugin({ paidVerify: clientOpts });
  assert.equal(plugin.actions.length, 4);
  const pluginPaid = await plugin.actions
    .find((a) => a.name === "ARKHE_VERIFY_RECEIPT_X402")!
    .handler({ ...admissionReq, idempotencyKey: "k-plugin-1" });
  assert.equal(pluginPaid.status, "verified_paid");

  // Anchor MMR log checkpoint and verify offline through plugin's WASM action
  const { checkpoint, signatureHex } = log.checkpoint(
    "verify-x402-test",
    logKp.privateKey,
    "2026-11-23T12:30:00Z",
  );
  await vault.anchorCheckpoint({
    ed25519IxData: buildCheckpointEd25519IxData(checkpoint, logKp.publicKeyBytes, signatureHex),
    checkpoint,
  });
  const { leafHex, proof } = log.inclusion(0);
  const pluginWasm = await plugin.actions
    .find((a) => a.name === "ARKHE_VERIFY_CHECKPOINT_OFFLINE")!
    .handler({
      checkpoint,
      signatureHex,
      trustedLogPubkeyHex: logKp.publicKeyHex,
      leafHex,
      proof,
    });
  assert.equal(pluginWasm.verified, true);
});

test("Solana RPC settlement verifier confirms SPL USDC delta and blocks Mainnet genesis", async () => {
  const payTo = keypairFromSeedHex("44".repeat(32)).address;
  const payer = keypairFromSeedHex("22".repeat(32)).address;

  const mainnetVerifier = createSolanaRpcSettlementVerifier({
    rpcCall: async (method) => {
      if (method === "getGenesisHash") return MAINNET_GENESIS_HASH;
      throw new Error("should not reach");
    },
  });
  await assert.rejects(
    mainnetVerifier({
      proof: {
        x402Version: 2,
        scheme: "exact",
        network: NETWORK,
        txSignature: "5".repeat(88),
        vault: payer,
        mandateId: "00".repeat(32),
        paymentMemoHash: "ab".repeat(32),
        payer,
        payTo,
        asset: USDC_MINT_B58,
        amount: "10000",
      },
      expectedNetwork: NETWORK,
      expectedAsset: USDC_MINT_B58,
      expectedPayTo: payTo,
      expectedMinAmount: 10_000n,
      expectedMemoHash: "ab".repeat(32),
    }),
    /mainnet genesis hash blocked/,
  );

  const devnetVerifier = createSolanaRpcSettlementVerifier({
    rpcCall: async (method) => {
      if (method === "getGenesisHash") return DEVNET_GENESIS_HASH;
      if (method === "getTransaction") {
        return {
          slot: 123456,
          meta: {
            err: null,
            preTokenBalances: [
              { accountIndex: 1, mint: USDC_MINT_B58, uiTokenAmount: { amount: "50000" } },
            ],
            postTokenBalances: [
              { accountIndex: 1, mint: USDC_MINT_B58, uiTokenAmount: { amount: "60000" } },
            ],
          },
          transaction: { message: { accountKeys: [{ pubkey: payer }, { pubkey: payTo }] } },
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  });

  const ok = await devnetVerifier({
    proof: {
      x402Version: 2,
      scheme: "exact",
      network: NETWORK,
      txSignature: "5".repeat(88),
      vault: payer,
      mandateId: "00".repeat(32),
      paymentMemoHash: "ab".repeat(32),
      payer,
      payTo,
      asset: USDC_MINT_B58,
      amount: "10000",
    },
    expectedNetwork: NETWORK,
    expectedAsset: USDC_MINT_B58,
    expectedPayTo: payTo,
    expectedMinAmount: 10_000n,
    expectedMemoHash: "ab".repeat(32),
  });
  assert.equal(ok.settled, true);
  assert.equal(ok.observedAmount, 10_000n);
  assert.equal(ok.slot, 123456);
});
