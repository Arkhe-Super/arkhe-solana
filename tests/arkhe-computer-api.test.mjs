import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign as ed25519Sign } from "node:crypto";
import test from "node:test";
import {
  anchorEntryBytes,
  canonicalJson,
  computeReceiptId,
  createX402Challenge,
  SOLANA_CHECKPOINT_PDA_TRANSPORT,
  SOLANA_CHECKPOINT_PROFILE,
  SOLANA_MMR_PROFILE_DIGEST_HEX,
  solanaPdaCheckpointPreimage,
  verifyArkheReceipt,
  verifyX402ChallengeMac,
} from "../api/_lib/arkhe-verify.js";
import {
  ARKHE_GUARD_PROGRAM_ID,
  DEFAULT_VAULT_OWNER,
  DEFAULT_VAULT_PDA,
  DEFAULT_VAULT_SOL_PDA,
  deriveVaultPda,
  deriveVaultSolPda,
} from "../api/_lib/solana.js";
import receiptVerifyHandler from "../api/receipt-verify.js";
import rpcHandler from "../api/rpc.js";
import verifyHandler from "../api/verify.js";
import x402CatalogHandler from "../api/x402-catalog.js";
import x402VerifyHandler from "../api/x402-verify.js";

function mockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    headers,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}

function makeEd25519Pair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const pubHex = spki.subarray(spki.length - 32).toString("hex");
  return { pubHex, privateKey };
}

function signReceipt(body, keyPair) {
  const preimage = Buffer.concat([
    Buffer.from("ARKHE-RECEIPT-V1\n", "utf8"),
    Buffer.from(canonicalJson(body), "utf8"),
  ]);
  const sig = ed25519Sign(null, preimage, keyPair.privateKey).toString("hex");
  return {
    schema: "arkhe-receipt/v1",
    id: computeReceiptId(body),
    body,
    signer: keyPair.pubHex,
    signature: sig,
  };
}

test("PDA derivation matches live Devnet Vault and Vault SOL PDAs", () => {
  const vault = deriveVaultPda(DEFAULT_VAULT_OWNER, ARKHE_GUARD_PROGRAM_ID);
  assert.equal(vault.address, DEFAULT_VAULT_PDA);
  const vaultSol = deriveVaultSolPda(vault.pubkeyBytes, ARKHE_GUARD_PROGRAM_ID);
  assert.equal(vaultSol.address, DEFAULT_VAULT_SOL_PDA);
});

test("arkhe-receipt/v1 verifies agent-action INCONCLUSIVE without invariant and PASS with invariant (I6/I7)", () => {
  const flow = makeEd25519Pair();
  const storage = makeEd25519Pair();
  const anchor = makeEd25519Pair();
  const inv = makeEd25519Pair();
  const trust = {
    schema: "arkhe-trust/v1",
    purpose: "test-lab",
    keys: {
      flow: flow.pubHex,
      storage: storage.pubHex,
      anchor: anchor.pubHex,
      invariant: inv.pubHex,
    },
  };
  const plan = "11".repeat(32);
  const output = "22".repeat(32);
  const model = "33".repeat(32);
  const action = signReceipt(
    {
      agent_id: "claude.computer-use",
      axiom: "llm_output_unverified",
      issuer: "flow",
      kind: "agent-action",
      model_sha256: model,
      output_sha256: output,
      plan_sha256: plan,
    },
    flow,
  );

  // Without invariant: INCONCLUSIVE (I6)
  const v1 = verifyArkheReceipt({
    receipt: action,
    trust,
    expect_purpose: "test-lab",
    plan_sha256: plan,
    output_sha256: output,
    model_sha256: model,
    artifact_sha256: output,
  });
  assert.equal(v1.overall, "INCONCLUSIVE");
  assert.equal(v1.components.llm_output, "INCONCLUSIVE");

  // With separate invariant signer: PASS (I7)
  const invReceipt = signReceipt(
    {
      action_id: action.id,
      held: true,
      invariant_id: "invariant.valor-present",
      invariant_version: "1.0.0",
      issuer: "invariant",
      kind: "invariant",
      output_sha256: output,
    },
    inv,
  );
  const v2 = verifyArkheReceipt({
    receipt: action,
    trust,
    expect_purpose: "test-lab",
    plan_sha256: plan,
    output_sha256: output,
    model_sha256: model,
    artifact_sha256: output,
    invariant: invReceipt,
    expect_invariant: "invariant.valor-present",
    expect_invariant_version: "1.0.0",
  });
  assert.equal(v2.overall, "PASS");
  assert.equal(v2.components.llm_output, "PASS");

  // 1-byte tamper on output_sha256: signature PASS, output FAIL, llm_output FAIL
  const v3 = verifyArkheReceipt({
    receipt: action,
    trust,
    expect_purpose: "test-lab",
    plan_sha256: plan,
    output_sha256: "23" + "22".repeat(31),
    model_sha256: model,
    artifact_sha256: output,
    invariant: invReceipt,
    expect_invariant: "invariant.valor-present",
  });
  assert.equal(v3.overall, "FAIL");
  assert.equal(v3.components.signature, "PASS");
  assert.equal(v3.components.output, "FAIL");
  assert.equal(v3.components.llm_output, "FAIL");
});

test("solana:checkpoint-pda/v1 verifies PASS on valid RFC 6962 + Ed25519 checkpoint and FAIL on tamper", () => {
  const flow = makeEd25519Pair();
  const storage = makeEd25519Pair();
  const anchor = makeEd25519Pair();
  const logKey = makeEd25519Pair();
  const trust = {
    schema: "arkhe-trust/v1",
    purpose: "solana-test",
    keys: {
      flow: flow.pubHex,
      storage: storage.pubHex,
      anchor: anchor.pubHex,
    },
  };
  const commitId = "aa".repeat(32);
  const logId = "arkhe-unit-log";
  const ref = `solana-devnet:${ARKHE_GUARD_PROGRAM_ID}:${logId}`;
  const leaf0 = Buffer.from("arkhe-anchor-entry/v1\n" + "00".repeat(32) + "\nprev", "utf8");
  const leaf1 = anchorEntryBytes(commitId, ref);
  const h0 = createHash("sha256").update(Buffer.from([0x00])).update(leaf0).digest();
  const h1 = createHash("sha256").update(Buffer.from([0x00])).update(leaf1).digest();
  const rootHex = createHash("sha256")
    .update(Buffer.from([0x01]))
    .update(h0)
    .update(h1)
    .digest("hex");

  const sc = {
    profile: SOLANA_CHECKPOINT_PROFILE,
    log_id: logId,
    mmr_profile_digest: SOLANA_MMR_PROFILE_DIGEST_HEX,
    root_hex: rootHex,
    leaf_count: 2,
    issued_at: "2026-11-28T16:00:00Z",
  };
  const ckpSig = ed25519Sign(
    null,
    solanaPdaCheckpointPreimage(sc),
    logKey.privateKey,
  ).toString("hex");

  const anchorReceipt = signReceipt(
    {
      commit_id: commitId,
      issuer: "anchor",
      kind: "anchor",
      observed: "confirmed",
      reference: ref,
      transport: SOLANA_CHECKPOINT_PDA_TRANSPORT,
    },
    anchor,
  );

  const req = {
    receipt: anchorReceipt,
    trust,
    expect_purpose: "solana-test",
    commit_id: commitId,
    anchor_checkpoint: {
      schema: "arkhe-anchor-checkpoint/v1",
      transport: SOLANA_CHECKPOINT_PDA_TRANSPORT,
      origin: `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG:${ARKHE_GUARD_PROGRAM_ID}:${DEFAULT_VAULT_PDA}:${logId}`,
      tree_size: 2,
      root_sha256: rootHex,
      log_public_key_hex: logKey.pubHex,
      checkpoint_signature: ckpSig,
      solana_checkpoint: sc,
    },
    anchor_inclusion: {
      schema: "arkhe-anchor-inclusion/v1",
      leaf_index: 1,
      tree_size: 2,
      hashes: [h0.toString("hex")],
    },
  };

  const passVerdict = verifyArkheReceipt(req);
  assert.equal(passVerdict.overall, "PASS");
  assert.equal(passVerdict.components.anchor, "PASS");

  // Tamper inclusion hash -> FAIL
  const tampered = structuredClone(req);
  tampered.anchor_inclusion.hashes[0] = "ff".repeat(32);
  const failVerdict = verifyArkheReceipt(tampered);
  assert.equal(failVerdict.overall, "FAIL");
  assert.equal(failVerdict.components.anchor, "FAIL");
});

test("Serverless API handlers enforce validation, x402 HTTP 402, and RPC allowlist", async () => {
  // 1. /api/verify rejects invalid signature with 400
  const r1 = mockRes();
  await verifyHandler({ method: "GET", query: { signature: "not-valid" } }, r1);
  assert.equal(r1.statusCode, 400);

  // 2. /api/rpc blocks non-allowlisted method
  const r2 = mockRes();
  await rpcHandler({ method: "POST", body: { method: "requestAirdrop", params: [] } }, r2);
  assert.equal(r2.statusCode, 400);

  // 3. /api/x402-catalog returns valid listing
  const r3 = mockRes();
  await x402CatalogHandler({ method: "GET", headers: { host: "arkhe.computer" } }, r3);
  assert.equal(r3.statusCode, 200);
  assert.equal(r3.body.x402Version, 2);

  // 4. /api/x402-verify returns HTTP 402 + signed PAYMENT-REQUIRED header
  const r4 = mockRes();
  await x402VerifyHandler({ method: "POST", headers: {}, body: {} }, r4);
  assert.equal(r4.statusCode, 402);
  assert.ok(r4.headers["payment-required"]);
  const decoded = JSON.parse(
    Buffer.from(r4.headers["payment-required"], "base64").toString("utf8"),
  );
  const acc = decoded.accepts[0];
  assert.equal(
    verifyX402ChallengeMac({
      nonce: acc.extra.nonce,
      expiresAt: acc.extra.expiresAt,
      mac: acc.extra.mac,
      network: acc.network,
      asset: acc.asset,
      amount: acc.amount,
      payTo: acc.payTo,
    }),
    true,
  );

  // 5. /api/receipt-verify rejects missing body fields with 400
  const r5 = mockRes();
  await receiptVerifyHandler({ method: "POST", body: {} }, r5);
  assert.equal(r5.statusCode, 400);

  // 6. Challenge MAC rejects tampered nonce
  const ch = createX402Challenge({
    network: "solana:devnet",
    asset: "SOL",
    amount: "5000000",
    payTo: DEFAULT_VAULT_OWNER,
    resource: "/api/x402-verify",
  });
  assert.equal(
    verifyX402ChallengeMac({
      nonce: "tampered",
      expiresAt: ch.accepts[0].extra.expiresAt,
      mac: ch.accepts[0].extra.mac,
      network: "solana:devnet",
      asset: "SOL",
      amount: "5000000",
      payTo: DEFAULT_VAULT_OWNER,
    }),
    false,
  );
});
