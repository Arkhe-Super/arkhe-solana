// Append-only evidence log with Arkhe BLAKE3 MMR checkpoints (`arkhe-mmr-checkpoint@1`)
// verified offline against the compiled Rust WASM verifier.
import { type KeyObject } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { ed25519Sign, ed25519Verify } from "./base58.ts";
import { jcs } from "./canonical.ts";
import { buildRootAndProof, verifyInclusionWithArkheWasm, type ProofStep } from "./mmr.ts";

export const CHECKPOINT_PROFILE = "arkhe-mmr-checkpoint@1";
export const MMR_PROFILE_DIGEST_HEX =
  "bcd07a275061ef385fccdd184030c2358fdd0937477cb0ef30cf8148342f2450";
const LEAF_DOMAIN = "AKG:GUARD:SOLANA:EVENT:v1\0";
const CHECKPOINT_DOMAIN = "AKG:MMR:CHECKPOINT:v1\0";

/**
 * Evidence records store digests and verdicts, never raw prompt text, API keys, or secrets.
 */
export interface EvidenceRecord {
  seq: number;
  at: string;
  kind: "refused_locally" | "submitted" | "executed" | "refused_onchain";
  trigger_digest: string;
  payment_memo_hash: string;
  mandate_id: string;
  asset: string;
  receiver: string;
  amount: string;
  reason: string | null;
  tx_signature: string | null;
}

export interface Checkpoint {
  profile: string;
  log_id: string;
  mmr_profile_digest: string;
  root_hex: string;
  leaf_count: number;
  issued_at: string;
}

export function leafBytes(record: EvidenceRecord): Uint8Array {
  return Uint8Array.from(Buffer.from(LEAF_DOMAIN + jcs(record), "utf8"));
}

/** Exact JCS preimage matching `checkpoint_payload` in Rust. */
export function checkpointPayload(c: Checkpoint): Buffer {
  return Buffer.from(CHECKPOINT_DOMAIN + jcs(c), "utf8");
}

export function signCheckpoint(c: Checkpoint, logPrivateKey: KeyObject): Buffer {
  return ed25519Sign(checkpointPayload(c), logPrivateKey);
}

export function verifyCheckpointSignature(
  c: Checkpoint,
  signatureHex: string,
  trustedLogPubkey: Uint8Array,
): boolean {
  return ed25519Verify(checkpointPayload(c), Buffer.from(signatureHex, "hex"), trustedLogPubkey);
}

export class EvidenceLog {
  readonly path: string | null;
  readonly records: EvidenceRecord[] = [];

  constructor(path: string | null = null) {
    this.path = path;
    if (path && existsSync(path)) {
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (line.trim()) this.records.push(JSON.parse(line) as EvidenceRecord);
      }
    }
  }

  append(entry: Omit<EvidenceRecord, "seq">): EvidenceRecord {
    const record: EvidenceRecord = { seq: this.records.length, ...entry };
    this.records.push(record);
    if (this.path) appendFileSync(this.path, jcs(record) + "\n", "utf8");
    return record;
  }

  checkpoint(
    logId: string,
    logPrivateKey: KeyObject,
    issuedAt: string,
  ): { checkpoint: Checkpoint; signatureHex: string } {
    if (this.records.length === 0) throw new Error("empty log");
    const { rootHex } = buildRootAndProof(this.records.map(leafBytes), 0);
    const checkpoint: Checkpoint = {
      profile: CHECKPOINT_PROFILE,
      log_id: logId,
      mmr_profile_digest: MMR_PROFILE_DIGEST_HEX,
      root_hex: rootHex,
      leaf_count: this.records.length,
      issued_at: issuedAt,
    };
    const sig = signCheckpoint(checkpoint, logPrivateKey);
    return { checkpoint, signatureHex: sig.toString("hex") };
  }

  inclusion(seq: number): { leaf: Uint8Array; leafHex: string; proof: ProofStep[] } {
    const leaves = this.records.map(leafBytes);
    const { proof } = buildRootAndProof(leaves, seq);
    return {
      leaf: leaves[seq],
      leafHex: Buffer.from(leaves[seq]).toString("hex"),
      proof,
    };
  }

  /**
   * Independent offline verification of a record against an anchored checkpoint and trusted log key,
   * using the real compiled Arkhe Rust WASM MMR verifier.
   */
  verifyRecordOffline(
    seq: number,
    anchoredCheckpoint: Checkpoint,
    checkpointSignatureHex: string,
    trustedLogPubkey: Uint8Array,
  ): { signatureValid: boolean; inclusionValid: boolean; verified: boolean } {
    const signatureValid = verifyCheckpointSignature(
      anchoredCheckpoint,
      checkpointSignatureHex,
      trustedLogPubkey,
    );
    const { leaf, proof } = this.inclusion(seq);
    const inclusionValid = verifyInclusionWithArkheWasm(
      leaf,
      anchoredCheckpoint.leaf_count,
      proof,
      anchoredCheckpoint.root_hex,
    );
    return {
      signatureValid,
      inclusionValid,
      verified: signatureValid && inclusionValid,
    };
  }
}
