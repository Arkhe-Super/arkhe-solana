// Generates deterministic cross-language golden vectors checked by BOTH Rust (`cargo test`)
// and TypeScript (`node --test`) + Arkhe's real compiled Rust WASM MMR verifier.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keypairFromSeedHex } from "./base58.ts";
import {
  CHECKPOINT_PROFILE,
  MMR_PROFILE_DIGEST_HEX,
  checkpointPayload,
  signCheckpoint,
  type Checkpoint,
} from "./evidence-log.ts";
import {
  MANDATE_PROFILE,
  buildMandateEd25519IxData,
  mandateIdHex,
  mandatePayload,
  signMandate,
  type SolanaMandate,
} from "./mandate.ts";
import { buildRootAndProof, verifyInclusionWithArkheWasm } from "./mmr.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = resolve(here, "../../fixtures");
mkdirSync(fixturesDir, { recursive: true });

const ownerKp = keypairFromSeedHex("11".repeat(32));
const logKp = keypairFromSeedHex("55".repeat(32));

const mandate: SolanaMandate = {
  profile: MANDATE_PROFILE,
  vaultHex: "aa".repeat(32),
  agentHex: "bb".repeat(32),
  asset: { kind: "spl", mintHex: "22".repeat(32) },
  allowedReceiversHex: ["33".repeat(32), "44".repeat(32)],
  maxTotal: 5_000_000n,
  maxPerCall: 2_000_000n,
  notBeforeUnix: 1_760_000_000n,
  expiresAtUnix: 1_760_086_400n,
  nonce: 7n,
  policyId: "x402-usdc-vector-v1",
};

const mPayload = mandatePayload(mandate);
const mId = mandateIdHex(mandate);
const mSig = signMandate(mandate, ownerKp.privateKey);
const edIxData = buildMandateEd25519IxData(mandate, ownerKp.publicKeyBytes, mSig);

const mandateVector = {
  owner_seed_hex: ownerKp.seedHex,
  owner_pubkey_hex: ownerKp.publicKeyHex,
  mandate: {
    profile: mandate.profile,
    vault_hex: mandate.vaultHex,
    agent_hex: mandate.agentHex,
    asset: { kind: "spl", mint_hex: "22".repeat(32) },
    allowed_receivers_hex: mandate.allowedReceiversHex,
    max_total: Number(mandate.maxTotal),
    max_per_call: Number(mandate.maxPerCall),
    not_before_unix: Number(mandate.notBeforeUnix),
    expires_at_unix: Number(mandate.expiresAtUnix),
    nonce: Number(mandate.nonce),
    policy_id: mandate.policyId,
  },
  payload_hex: mPayload.toString("hex"),
  mandate_id_hex: mId,
  signature_hex: mSig.toString("hex"),
  ed25519_ix_data_hex: edIxData.toString("hex"),
};

writeFileSync(
  resolve(fixturesDir, "mandate-vector.json"),
  JSON.stringify(mandateVector, null, 2) + "\n",
  "utf8",
);

const sampleLeaves = [
  Uint8Array.from(Buffer.from("AKG:GUARD:SOLANA:EVENT:v1\0{\"seq\":0}", "utf8")),
  Uint8Array.from(Buffer.from("AKG:GUARD:SOLANA:EVENT:v1\0{\"seq\":1}", "utf8")),
  Uint8Array.from(Buffer.from("AKG:GUARD:SOLANA:EVENT:v1\0{\"seq\":2}", "utf8")),
];
const { rootHex, proof } = buildRootAndProof(sampleLeaves, 1);
if (!verifyInclusionWithArkheWasm(sampleLeaves[1], sampleLeaves.length, proof, rootHex)) {
  throw new Error("Arkhe WASM MMR verification failed while generating checkpoint vector");
}

const checkpoint: Checkpoint = {
  profile: CHECKPOINT_PROFILE,
  log_id: "arkhe-guard-solana-x402",
  mmr_profile_digest: MMR_PROFILE_DIGEST_HEX,
  root_hex: rootHex,
  leaf_count: sampleLeaves.length,
  issued_at: "2026-11-23T12:00:00Z",
};
const cPayload = checkpointPayload(checkpoint);
const cSig = signCheckpoint(checkpoint, logKp.privateKey);

const checkpointVector = {
  log_seed_hex: logKp.seedHex,
  log_pubkey_hex: logKp.publicKeyHex,
  checkpoint,
  payload_hex: cPayload.toString("hex"),
  signature_hex: cSig.toString("hex"),
  sample_leaf_index: 1,
  sample_leaf_hex: Buffer.from(sampleLeaves[1]).toString("hex"),
  sample_proof: proof,
};

writeFileSync(
  resolve(fixturesDir, "checkpoint-vector.json"),
  JSON.stringify(checkpointVector, null, 2) + "\n",
  "utf8",
);

console.log("Generated fixtures/mandate-vector.json and fixtures/checkpoint-vector.json");
