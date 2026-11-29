import assert from "node:assert/strict";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign as ed25519Sign,
} from "node:crypto";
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
  __resetMemoryReplayStoreForTests,
  consumePaymentSignature,
} from "../api/_lib/replay-store.js";
import {
  ARKHE_GUARD_PROGRAM_ID,
  base58Encode,
  DEFAULT_VAULT_OWNER,
  DEFAULT_VAULT_PDA,
  DEFAULT_VAULT_SOL_PDA,
  deriveVaultPda,
  deriveVaultSolPda,
  evaluateSolanaPayment,
  getRuntimeSolanaConfig,
  MAINNET_GENESIS_HASH,
  MAINNET_USDC_MINT,
} from "../api/_lib/solana.js";
import receiptVerifyHandler from "../api/receipt-verify.js";
import rpcHandler from "../api/rpc.js";
import verifyHandler from "../api/verify.js";
import x402CatalogHandler from "../api/x402-catalog.js";
import x402VerifyHandler, {
  createX402VerifyHandler,
} from "../api/x402-verify.js";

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

function makeFakeSig() {
  return base58Encode(randomBytes(64));
}

function makeGate0AdmissionBundle() {
  const flow = makeEd25519Pair();
  const storage = makeEd25519Pair();
  const anchor = makeEd25519Pair();
  const trust = {
    schema: "arkhe-trust/v1",
    purpose: "mainnet-test",
    keys: {
      flow: flow.pubHex,
      storage: storage.pubHex,
      anchor: anchor.pubHex,
    },
  };
  const subject = "11".repeat(32);
  const policy = "22".repeat(32);
  const receipt = signReceipt(
    {
      issuer: "flow",
      kind: "admission",
      operation: "record",
      policy_sha256: policy,
      subject_sha256: subject,
      tenant: "acme",
    },
    flow,
  );
  return {
    receipt,
    trust,
    expect_purpose: "mainnet-test",
    subject_sha256: subject,
    policy_sha256: policy,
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
  const leaf0 = Buffer.from(
    "arkhe-anchor-entry/v1\n" + "00".repeat(32) + "\nprev",
    "utf8",
  );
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

  const tampered = structuredClone(req);
  tampered.anchor_inclusion.hashes[0] = "ff".repeat(32);
  const failVerdict = verifyArkheReceipt(tampered);
  assert.equal(failVerdict.overall, "FAIL");
  assert.equal(failVerdict.components.anchor, "FAIL");
});

test("Serverless API handlers enforce validation, x402 HTTP 402, and RPC allowlist", async () => {
  const r1 = mockRes();
  await verifyHandler({ method: "GET", query: { signature: "not-valid" } }, r1);
  assert.equal(r1.statusCode, 400);

  const r2 = mockRes();
  await rpcHandler({ method: "POST", body: { method: "requestAirdrop", params: [] } }, r2);
  assert.equal(r2.statusCode, 400);

  const r3 = mockRes();
  await x402CatalogHandler({ method: "GET", headers: { host: "arkhe.computer" } }, r3);
  assert.equal(r3.statusCode, 200);
  assert.equal(r3.body.x402Version, 2);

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

  const r5 = mockRes();
  await receiptVerifyHandler({ method: "POST", body: {} }, r5);
  assert.equal(r5.statusCode, 400);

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

test("USDC SPL settlement evaluator validates postTokenBalances - preTokenBalances, new ATA, wrong mint, and freshness", () => {
  const nowSec = 1_800_000_000;
  const payer = DEFAULT_VAULT_OWNER;
  const payTo = DEFAULT_VAULT_PDA;
  const payToAta = DEFAULT_VAULT_SOL_PDA;

  // 1. Existing ATA receiving +50,000 ($0.05 USDC) -> PASS
  const txExistingAta = {
    slot: 300_000_001,
    blockTime: nowSec - 15,
    transaction: { message: { accountKeys: [payer, payTo, payToAta] } },
    meta: {
      err: null,
      preTokenBalances: [
        {
          accountIndex: 2,
          mint: MAINNET_USDC_MINT,
          owner: payTo,
          uiTokenAmount: { amount: "100000", decimals: 6 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 2,
          mint: MAINNET_USDC_MINT,
          owner: payTo,
          uiTokenAmount: { amount: "150000", decimals: 6 },
        },
      ],
    },
  };
  const ok1 = evaluateSolanaPayment(txExistingAta, {
    asset: "USDC",
    mint: MAINNET_USDC_MINT,
    payTo,
    minAmountMinor: 50_000n,
    nowUnixSec: nowSec,
  });
  assert.equal(ok1.ok, true);
  assert.equal(ok1.receivedMinor, "50000");
  assert.equal(ok1.tokenAccount, payToAta);

  // 2. Newly created ATA (absent from preTokenBalances) receiving +50,000 -> PASS
  const txNewAta = structuredClone(txExistingAta);
  txNewAta.meta.preTokenBalances = [];
  txNewAta.meta.postTokenBalances[0].uiTokenAmount.amount = "50000";
  const ok2 = evaluateSolanaPayment(txNewAta, {
    asset: "USDC",
    mint: MAINNET_USDC_MINT,
    payTo,
    minAmountMinor: 50_000n,
    nowUnixSec: nowSec,
  });
  assert.equal(ok2.ok, true);
  assert.equal(ok2.receivedMinor, "50000");

  // 3. Wrong SPL mint -> FAIL
  const txWrongMint = structuredClone(txNewAta);
  txWrongMint.meta.postTokenBalances[0].mint = DEFAULT_VAULT_OWNER;
  const badMint = evaluateSolanaPayment(txWrongMint, {
    asset: "USDC",
    mint: MAINNET_USDC_MINT,
    payTo,
    minAmountMinor: 50_000n,
    nowUnixSec: nowSec,
  });
  assert.equal(badMint.ok, false);

  // 4. Stale transaction (> 900s old) -> FAIL
  const txStale = structuredClone(txNewAta);
  txStale.blockTime = nowSec - 1200;
  const badAge = evaluateSolanaPayment(txStale, {
    asset: "USDC",
    mint: MAINNET_USDC_MINT,
    payTo,
    minAmountMinor: 50_000n,
    maxTxAgeSec: 900,
    nowUnixSec: nowSec,
  });
  assert.equal(badAge.ok, false);
});

test("Mainnet mode fails closed without dedicated RPC or Upstash Redis, and blocks x402 tx replay atomically", async () => {
  __resetMemoryReplayStoreForTests();

  // 1. Public Mainnet RPC + missing Redis -> fails closed (503)
  const badMainnetEnv = {
    ARKHE_SOLANA_CLUSTER: "mainnet-beta",
    SOLANA_RPC_URL: "https://api.mainnet-beta.solana.com",
    ARKHE_X402_PAY_TO: DEFAULT_VAULT_OWNER,
    ARKHE_X402_CHALLENGE_SECRET: "a".repeat(32),
  };
  const cfgErr = getRuntimeSolanaConfig(badMainnetEnv);
  assert.equal(cfgErr.isMainnet, true);
  assert.ok(cfgErr.mainnetErrors.some((m) => m.includes("api.mainnet-beta.solana.com")));

  const failHandler = createX402VerifyHandler({ env: badMainnetEnv });
  const rFail = mockRes();
  await failHandler({ method: "POST", headers: {}, body: {} }, rFail);
  assert.equal(rFail.statusCode, 503);

  // 2. Fully configured Mainnet USDC + Helius dedicated RPC + Upstash Redis SET NX EX
  const redisKeys = new Set();
  const fakeUpstashFetch = async (_url, opts) => {
    const cmd = JSON.parse(opts.body);
    assert.equal(cmd[0], "SET");
    assert.equal(cmd[3], "NX");
    const key = cmd[1];
    if (redisKeys.has(key)) {
      return { ok: true, status: 200, json: async () => ({ result: null }) };
    }
    redisKeys.add(key);
    return { ok: true, status: 200, json: async () => ({ result: "OK" }) };
  };

  const mainnetEnv = {
    ARKHE_SOLANA_CLUSTER: "mainnet-beta",
    SOLANA_RPC_URL: "https://mainnet.helius-rpc.com/?api-key=test-key",
    ARKHE_X402_ASSET: "USDC",
    ARKHE_X402_PRICE_MINOR: "50000",
    ARKHE_X402_PAY_TO: DEFAULT_VAULT_OWNER,
    ARKHE_X402_CHALLENGE_SECRET: "super-secret-mainnet-hmac-key-2026",
    UPSTASH_REDIS_REST_URL: "https://fake.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: "fake-token",
  };
  const nowSec = 1_800_000_000;
  const sig = makeFakeSig();
  const fakeRpc = async (method) => {
    if (method === "getGenesisHash") return MAINNET_GENESIS_HASH;
    if (method === "getTransaction") {
      return {
        slot: 310_000_000,
        blockTime: nowSec - 10,
        transaction: {
          message: { accountKeys: [DEFAULT_VAULT_PDA, DEFAULT_VAULT_OWNER, DEFAULT_VAULT_SOL_PDA] },
        },
        meta: {
          err: null,
          preTokenBalances: [],
          postTokenBalances: [
            {
              accountIndex: 2,
              mint: MAINNET_USDC_MINT,
              owner: DEFAULT_VAULT_OWNER,
              uiTokenAmount: { amount: "50000", decimals: 6 },
            },
          ],
        },
      };
    }
    throw new Error(`unexpected RPC method: ${method}`);
  };

  const mainnetHandler = createX402VerifyHandler({
    env: mainnetEnv,
    rpcCall: fakeRpc,
    consumeReplay: (txSig, meta, opts) =>
      consumePaymentSignature(txSig, meta, {
        ...opts,
        env: mainnetEnv,
        fetchImpl: fakeUpstashFetch,
      }),
    nowUnixSecFn: () => nowSec,
  });

  // Step A: Unpaid request returns 402 with Mainnet USDC mint & 50000 ($0.05)
  const r402 = mockRes();
  await mainnetHandler({ method: "POST", headers: {}, body: {} }, r402);
  assert.equal(r402.statusCode, 402);
  const challenge = JSON.parse(
    Buffer.from(r402.headers["payment-required"], "base64").toString("utf8"),
  );
  assert.equal(challenge.accepts[0].asset, MAINNET_USDC_MINT);
  assert.equal(challenge.accepts[0].amount, "50000");

  // Step B: First paid retry settles via USDC ATA delta and returns 200 PASS
  const receiptReq = makeGate0AdmissionBundle();
  const paymentSigHeader = Buffer.from(
    JSON.stringify({
      x402Version: 2,
      network: challenge.accepts[0].network,
      payload: { txSignature: sig },
      accepted: challenge.accepts[0],
    }),
    "utf8",
  ).toString("base64");

  const rOk = mockRes();
  await mainnetHandler(
    {
      method: "POST",
      headers: { "payment-signature": paymentSigHeader },
      body: receiptReq,
    },
    rOk,
  );
  assert.equal(rOk.statusCode, 200);
  assert.equal(rOk.body.verdict.overall, "PASS");
  assert.equal(rOk.body.payment.asset, "USDC");
  assert.equal(rOk.body.payment.mint, MAINNET_USDC_MINT);
  assert.equal(rOk.body.payment.receivedMinor, "50000");
  assert.equal(rOk.body.payment.antiReplayBackend, "upstash-redis");

  // Step C: Replaying the EXACT same txSignature is blocked atomically with HTTP 409!
  const rReplay = mockRes();
  await mainnetHandler(
    {
      method: "POST",
      headers: { "payment-signature": paymentSigHeader },
      body: receiptReq,
    },
    rReplay,
  );
  assert.equal(rReplay.statusCode, 409);
  assert.equal(rReplay.body.replayBlocked, true);
});
