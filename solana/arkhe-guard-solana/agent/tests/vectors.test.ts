import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  base58Encode,
  ed25519Verify,
  keypairFromSeedHex,
  parseEd25519Inline,
  SYSTEM_PROGRAM_ID_B58,
  SYSVAR_INSTRUCTIONS_B58,
} from "../src/base58.ts";
import {
  checkpointPayload,
  signCheckpoint,
  verifyCheckpointSignature,
  type Checkpoint,
} from "../src/evidence-log.ts";
import {
  buildMandateEd25519IxData,
  encodeExecuteSolIxData,
  mandateIdHex,
  mandatePayload,
  signMandate,
  type SolanaMandate,
} from "../src/mandate.ts";
import { verifyInclusionWithArkheWasm, type ProofStep } from "../src/mmr.ts";
import {
  assertNotMainnetGenesis,
  buildSignedGuardTransaction,
  DEVNET_GENESIS_HASH,
  MAINNET_GENESIS_HASH,
} from "../src/solana-tx.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = resolve(here, "../../fixtures");

test("shared mandate-vector.json matches TypeScript Borsh, SHA-256, Ed25519 signature, and precompile wire bytes", () => {
  const v = JSON.parse(readFileSync(resolve(fixturesDir, "mandate-vector.json"), "utf8"));
  const ownerKp = keypairFromSeedHex(v.owner_seed_hex);
  assert.equal(ownerKp.publicKeyHex, v.owner_pubkey_hex);

  const mandate: SolanaMandate = {
    profile: v.mandate.profile,
    vaultHex: v.mandate.vault_hex,
    agentHex: v.mandate.agent_hex,
    asset:
      v.mandate.asset.kind === "sol"
        ? { kind: "sol" }
        : { kind: "spl", mintHex: v.mandate.asset.mint_hex },
    allowedReceiversHex: v.mandate.allowed_receivers_hex,
    maxTotal: BigInt(v.mandate.max_total),
    maxPerCall: BigInt(v.mandate.max_per_call),
    notBeforeUnix: BigInt(v.mandate.not_before_unix),
    expiresAtUnix: BigInt(v.mandate.expires_at_unix),
    nonce: BigInt(v.mandate.nonce),
    policyId: v.mandate.policy_id,
  };

  const payload = mandatePayload(mandate);
  assert.equal(payload.toString("hex"), v.payload_hex);
  assert.equal(mandateIdHex(mandate), v.mandate_id_hex);

  const sig = signMandate(mandate, ownerKp.privateKey);
  assert.equal(sig.toString("hex"), v.signature_hex);
  assert.equal(ed25519Verify(payload, sig, ownerKp.publicKeyBytes), true);

  const edIx = buildMandateEd25519IxData(mandate, ownerKp.publicKeyBytes, sig);
  assert.equal(edIx.toString("hex"), v.ed25519_ix_data_hex);

  const parsed = parseEd25519Inline(edIx);
  assert.equal(parsed.publicKey.toString("hex"), v.owner_pubkey_hex);
  assert.equal(parsed.signature.toString("hex"), v.signature_hex);
  assert.equal(parsed.message.toString("hex"), v.payload_hex);
});

test("shared checkpoint-vector.json verifies signature and real Arkhe Rust WASM MMR proof (and detects 1-byte tamper)", () => {
  const v = JSON.parse(readFileSync(resolve(fixturesDir, "checkpoint-vector.json"), "utf8"));
  const logKp = keypairFromSeedHex(v.log_seed_hex);
  assert.equal(logKp.publicKeyHex, v.log_pubkey_hex);

  const checkpoint = v.checkpoint as Checkpoint;
  assert.equal(checkpointPayload(checkpoint).toString("hex"), v.payload_hex);
  assert.equal(signCheckpoint(checkpoint, logKp.privateKey).toString("hex"), v.signature_hex);
  assert.equal(verifyCheckpointSignature(checkpoint, v.signature_hex, logKp.publicKeyBytes), true);

  const leaf = Uint8Array.from(Buffer.from(v.sample_leaf_hex, "hex"));
  const proof = v.sample_proof as ProofStep[];
  assert.equal(
    verifyInclusionWithArkheWasm(leaf, checkpoint.leaf_count, proof, checkpoint.root_hex),
    true,
  );

  // Flip a single byte in the leaf -> Arkhe WASM verifier must reject!
  const tamperedLeaf = Uint8Array.from(leaf);
  tamperedLeaf[tamperedLeaf.length - 1] ^= 0x01;
  assert.equal(
    verifyInclusionWithArkheWasm(tamperedLeaf, checkpoint.leaf_count, proof, checkpoint.root_hex),
    false,
  );
});

test("Solana legacy transaction builder packs Ed25519 precompile + guard instruction within 1232 bytes and blocks Mainnet genesis", () => {
  const ownerKp = keypairFromSeedHex("11".repeat(32));
  const agentKp = keypairFromSeedHex("22".repeat(32));
  const vaultAddr = base58Encode(Buffer.alloc(32, 0xaa));
  const vaultSolAddr = base58Encode(Buffer.alloc(32, 0xab));
  const mandateStateAddr = base58Encode(Buffer.alloc(32, 0xac));
  const receiverAddr = base58Encode(Buffer.alloc(32, 0x33));
  const programAddr = base58Encode(Buffer.alloc(32, 0xa1));

  const mandate: SolanaMandate = {
    profile: "arkhe-guard-solana-mandate@1",
    vaultHex: "aa".repeat(32),
    agentHex: agentKp.publicKeyHex,
    asset: { kind: "sol" },
    allowedReceiversHex: ["33".repeat(32)],
    maxTotal: 1_000_000n,
    maxPerCall: 500_000n,
    notBeforeUnix: 1_760_000_000n,
    expiresAtUnix: 1_760_086_400n,
    nonce: 1n,
    policyId: "sol-tx-wire-test",
  };
  const sig = signMandate(mandate, ownerKp.privateKey);
  const edIxData = buildMandateEd25519IxData(mandate, ownerKp.publicKeyBytes, sig);
  const guardData = encodeExecuteSolIxData(mandate, "33".repeat(32), 250_000n, "77".repeat(32));

  const tx = buildSignedGuardTransaction({
    feePayer: agentKp,
    recentBlockhash: base58Encode(Buffer.alloc(32, 0x07)),
    ed25519IxData: edIxData,
    guardInstruction: {
      programId: programAddr,
      accounts: [
        { pubkey: agentKp.address, isSigner: true, isWritable: true },
        { pubkey: vaultAddr, isSigner: false, isWritable: false },
        { pubkey: vaultSolAddr, isSigner: false, isWritable: true },
        { pubkey: mandateStateAddr, isSigner: false, isWritable: true },
        { pubkey: receiverAddr, isSigner: false, isWritable: true },
        { pubkey: SYSVAR_INSTRUCTIONS_B58, isSigner: false, isWritable: false },
        { pubkey: SYSTEM_PROGRAM_ID_B58, isSigner: false, isWritable: false },
      ],
      data: guardData,
    },
  });

  assert.equal(tx.wireBytes[0], 1); // 1 signature
  assert.ok(tx.wireBytes.length <= 1232);
  assert.ok(tx.signature.length > 40);

  assert.doesNotThrow(() => assertNotMainnetGenesis(DEVNET_GENESIS_HASH));
  assert.throws(() => assertNotMainnetGenesis(MAINNET_GENESIS_HASH), /mainnet genesis hash blocked/);
});
