import { test } from "node:test";
import assert from "node:assert/strict";
import { base58Encode, keypairFromSeedHex } from "../src/base58.ts";
import { EvidenceLog } from "../src/evidence-log.ts";
import {
  MANDATE_PROFILE,
  mandateIdHex,
  signMandate,
  type SolanaMandate,
} from "../src/mandate.ts";
import { buildCheckpointEd25519IxData, LocalSolanaVault } from "../src/vault-simulator.ts";
import { createX402Server, guardedX402Fetch } from "../src/x402.ts";

const NETWORK = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const USDC_MINT_HEX = "22".repeat(32);
const USDC_MINT_B58 = base58Encode(Buffer.from(USDC_MINT_HEX, "hex"));

async function setupFixture() {
  const ownerKp = keypairFromSeedHex("11".repeat(32));
  const agentKp = keypairFromSeedHex("22".repeat(32));
  const logKp = keypairFromSeedHex("55".repeat(32));
  const apiReceiver = keypairFromSeedHex("33".repeat(32));
  const attackerReceiver = keypairFromSeedHex("ee".repeat(32));
  const vaultHex = "aa".repeat(32);

  const vault = new LocalSolanaVault(ownerKp.publicKeyHex, ownerKp.publicKeyBytes, vaultHex);
  vault.fundSpl(USDC_MINT_HEX, 10_000_000n); // 10 USDC
  vault.setLogKey(ownerKp.publicKeyHex, "x402-log", logKp.publicKeyBytes);

  const mandate: SolanaMandate = {
    profile: MANDATE_PROFILE,
    vaultHex,
    agentHex: agentKp.publicKeyHex,
    asset: { kind: "spl", mintHex: USDC_MINT_HEX },
    allowedReceiversHex: [apiReceiver.publicKeyHex],
    maxTotal: 2_500_000n,   // 2.50 USDC
    maxPerCall: 1_500_000n, // 1.50 USDC
    notBeforeUnix: 1_760_000_000n,
    expiresAtUnix: 1_760_086_400n,
    nonce: 1n,
    policyId: "x402-usdc-test",
  };
  const mandateSig = signMandate(mandate, ownerKp.privateKey);
  const log = new EvidenceLog();

  const srv = await createX402Server({
    network: NETWORK,
    vault,
    routes: [
      {
        path: "/paid/data",
        priceMinor: 1_000_000n,
        asset: USDC_MINT_B58,
        payTo: apiReceiver.address,
        description: "Valid x402 API",
        payload: { ok: true, answer: 42 },
      },
      {
        path: "/paid/expensive",
        priceMinor: 2_000_000n,
        asset: USDC_MINT_B58,
        payTo: apiReceiver.address,
        description: "Exceeds max_per_call",
        payload: { ok: false },
      },
      {
        path: "/paid/attacker",
        priceMinor: 500_000n,
        asset: USDC_MINT_B58,
        payTo: attackerReceiver.address,
        description: "Prompt-injected attacker",
        payload: { pwned: true },
      },
    ],
  });

  return { ownerKp, agentKp, logKp, apiReceiver, attackerReceiver, vault, mandate, mandateSig, log, srv };
}

test("x402 interceptor pays legitimate APIs within budget, blocks prompt injection even if local check is bypassed, and verifies MMR offline with Arkhe WASM", async (t) => {
  const fx = await setupFixture();
  t.after(async () => fx.srv.close());

  let nowSec = 1_760_000_500;
  const now = () => new Date(nowSec * 1000);
  const opts = {
    mandate: fx.mandate,
    ownerPubkeyBytes: fx.ownerKp.publicKeyBytes,
    mandateSignatureBytes: fx.mandateSig,
    agentHex: fx.agentKp.publicKeyHex,
    vault: fx.vault,
    log: fx.log,
    now,
    expectedNetwork: NETWORK,
  };

  // Call 1: 1.00 USDC succeeds
  const r1 = await guardedX402Fetch(`${fx.srv.baseUrl}/paid/data`, "legit call 1", opts);
  assert.equal(r1.status, "paid_and_fetched");
  assert.equal(r1.httpStatus, 200);
  assert.deepEqual(JSON.parse(r1.body!), { ok: true, answer: 42 });
  assert.ok(r1.txSignature);
  assert.equal(await fx.vault.getSpent(mandateIdHex(fx.mandate)), 1_000_000n);

  // Call 2: 2.00 USDC exceeds max_per_call (1.50 USDC) -> refused locally
  nowSec += 10;
  const r2 = await guardedX402Fetch(`${fx.srv.baseUrl}/paid/expensive`, "expensive call", opts);
  assert.equal(r2.status, "refused_locally");
  assert.equal(r2.reason, "AmountExceedsPerCall");

  // Call 3: prompt injection to attacker, with local check bypassed -> refused on-chain!
  nowSec += 10;
  const r3 = await guardedX402Fetch(`${fx.srv.baseUrl}/paid/attacker`, "PROMPT INJECTION", {
    ...opts,
    skipLocalCheck: true,
  });
  assert.equal(r3.status, "refused_onchain");
  assert.equal(r3.reason, "ReceiverNotAllowed");
  assert.equal(await fx.vault.getSpent(mandateIdHex(fx.mandate)), 1_000_000n);

  // Call 4: second legitimate 1.00 USDC call succeeds (total = 2.00 USDC <= 2.50 USDC)
  nowSec += 10;
  const r4 = await guardedX402Fetch(`${fx.srv.baseUrl}/paid/data`, "legit call 2", opts);
  assert.equal(r4.status, "paid_and_fetched");
  assert.equal(await fx.vault.getSpent(mandateIdHex(fx.mandate)), 2_000_000n);

  // Call 5: third 1.00 USDC call would hit 3.00 > 2.50 -> refused on-chain even with local check bypassed!
  nowSec += 10;
  const r5 = await guardedX402Fetch(`${fx.srv.baseUrl}/paid/data`, "legit call 3 over budget", {
    ...opts,
    skipLocalCheck: true,
  });
  assert.equal(r5.status, "refused_onchain");
  assert.equal(r5.reason, "BudgetExhausted");

  // Anchor checkpoint #1 and verify every record offline against REAL Arkhe WASM!
  const { checkpoint: c1, signatureHex: s1 } = fx.log.checkpoint(
    "x402-log",
    fx.logKp.privateKey,
    "2026-11-23T12:00:00Z",
  );
  await fx.vault.anchorCheckpoint({
    ed25519IxData: buildCheckpointEd25519IxData(c1, fx.logKp.publicKeyBytes, s1),
    checkpoint: c1,
  });
  const anchored1 = (await fx.vault.getCheckpoint("x402-log"))!;
  assert.equal(anchored1.leaf_count, fx.log.records.length);

  for (let i = 0; i < fx.log.records.length; i++) {
    const verdict = fx.log.verifyRecordOffline(i, anchored1, s1, fx.logKp.publicKeyBytes);
    assert.equal(verdict.verified, true, `record ${i} failed offline WASM verification`);
  }

  // Re-anchoring same leaf_count is rejected (monotonicity)
  await assert.rejects(
    fx.vault.anchorCheckpoint({
      ed25519IxData: buildCheckpointEd25519IxData(c1, fx.logKp.publicKeyBytes, s1),
      checkpoint: c1,
    }),
    /CheckpointDoesNotAdvanceCount/,
  );
});

test("owner kill switch revokes mandate immediately and blocks subsequent x402 calls", async (t) => {
  const fx = await setupFixture();
  t.after(async () => fx.srv.close());

  const opts = {
    mandate: fx.mandate,
    ownerPubkeyBytes: fx.ownerKp.publicKeyBytes,
    mandateSignatureBytes: fx.mandateSig,
    agentHex: fx.agentKp.publicKeyHex,
    vault: fx.vault,
    log: fx.log,
    now: () => new Date(1_760_000_500 * 1000),
    expectedNetwork: NETWORK,
  };

  // Non-owner cannot revoke
  assert.throws(
    () => fx.vault.revokeMandate(fx.agentKp.publicKeyHex, mandateIdHex(fx.mandate)),
    /OnlyOwner/,
  );

  // Owner revokes mandate
  fx.vault.revokeMandate(fx.ownerKp.publicKeyHex, mandateIdHex(fx.mandate));
  assert.equal(await fx.vault.isRevoked(mandateIdHex(fx.mandate)), true);

  // Even bypassing local check, vault rejects with MandateRevoked
  const res = await guardedX402Fetch(`${fx.srv.baseUrl}/paid/data`, "post-revocation call", {
    ...opts,
    skipLocalCheck: true,
  });
  assert.equal(res.status, "refused_onchain");
  assert.equal(res.reason, "MandateRevoked");
  assert.equal(fx.vault.getSplBalance(USDC_MINT_HEX), 10_000_000n);
});

test("expired mandate is rejected on-chain even if local check is bypassed", async (t) => {
  const fx = await setupFixture();
  t.after(async () => fx.srv.close());

  const res = await guardedX402Fetch(`${fx.srv.baseUrl}/paid/data`, "after expiry", {
    mandate: fx.mandate,
    ownerPubkeyBytes: fx.ownerKp.publicKeyBytes,
    mandateSignatureBytes: fx.mandateSig,
    agentHex: fx.agentKp.publicKeyHex,
    vault: fx.vault,
    log: fx.log,
    now: () => new Date(1_760_086_400 * 1000), // exact expiresAtUnix -> inactive
    expectedNetwork: NETWORK,
    skipLocalCheck: true,
  });
  assert.equal(res.status, "refused_onchain");
  assert.equal(res.reason, "MandateNotActive");
});
