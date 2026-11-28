// Borsh mandate encoding, SHA-256 mandate_id, Ed25519 signing, and local precheck.
// Byte-for-byte identical to `programs/arkhe-guard-vault/src/mandate.rs`.
import { createHash, type KeyObject } from "node:crypto";
import { buildEd25519InstructionData, ed25519Sign, pubkeyFromHex } from "./base58.ts";

export const MANDATE_PROFILE = "arkhe-guard-solana-mandate@1";
export const MANDATE_DOMAIN = Buffer.from("AKG:SOLANA:MANDATE:v1\0", "utf8");
export const MAX_RECEIVERS = 16;

export type AssetKind =
  | { kind: "sol" }
  | { kind: "spl"; mintHex: string };

export interface SolanaMandate {
  profile: string;
  vaultHex: string;
  agentHex: string;
  asset: AssetKind;
  allowedReceiversHex: string[];
  maxTotal: bigint;
  maxPerCall: bigint;
  notBeforeUnix: bigint;
  expiresAtUnix: bigint;
  nonce: bigint;
  policyId: string;
}

function u32le(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
}

function u64le(v: bigint): Buffer {
  if (v < 0n || v > 0xffff_ffff_ffff_ffffn) throw new RangeError("u64 out of range");
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v, 0);
  return b;
}

function i64le(v: bigint): Buffer {
  if (v < -(1n << 63n) || v > (1n << 63n) - 1n) throw new RangeError("i64 out of range");
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(v, 0);
  return b;
}

function borshString(s: string): Buffer {
  const bytes = Buffer.from(s, "utf8");
  return Buffer.concat([u32le(bytes.length), bytes]);
}

export function encodeAssetKind(asset: AssetKind): Buffer {
  if (asset.kind === "sol") {
    return Buffer.from([0]);
  }
  return Buffer.concat([Buffer.from([1]), pubkeyFromHex(asset.mintHex)]);
}

export function encodeMandateBorsh(m: SolanaMandate): Buffer {
  return Buffer.concat([
    borshString(m.profile),
    pubkeyFromHex(m.vaultHex),
    pubkeyFromHex(m.agentHex),
    encodeAssetKind(m.asset),
    u32le(m.allowedReceiversHex.length),
    ...m.allowedReceiversHex.map(pubkeyFromHex),
    u64le(m.maxTotal),
    u64le(m.maxPerCall),
    i64le(m.notBeforeUnix),
    i64le(m.expiresAtUnix),
    u64le(m.nonce),
    borshString(m.policyId),
  ]);
}

/** Signed preimage: `"AKG:SOLANA:MANDATE:v1\0" || borsh(SolanaMandate)`. */
export function mandatePayload(m: SolanaMandate): Buffer {
  return Buffer.concat([MANDATE_DOMAIN, encodeMandateBorsh(m)]);
}

/** Stable 32-byte mandate ID (64 lowercase hex chars). */
export function mandateIdHex(m: SolanaMandate): string {
  return createHash("sha256").update(mandatePayload(m)).digest("hex");
}

/** Owner-side signing. The agent process must never hold `ownerPrivateKey`. */
export function signMandate(m: SolanaMandate, ownerPrivateKey: KeyObject): Buffer {
  return ed25519Sign(mandatePayload(m), ownerPrivateKey);
}

/** Builds the inline Solana Ed25519 precompile instruction data for this mandate. */
export function buildMandateEd25519IxData(
  m: SolanaMandate,
  ownerPubkeyBytes: Uint8Array,
  signatureBytes: Uint8Array,
): Buffer {
  return buildEd25519InstructionData(ownerPubkeyBytes, signatureBytes, mandatePayload(m));
}

/** Encodes `GuardInstruction::ExecuteSol` (variant 1) in Borsh. */
export function encodeExecuteSolIxData(
  m: SolanaMandate,
  receiverHex: string,
  amount: bigint,
  paymentMemoHashHex: string,
): Buffer {
  return Buffer.concat([
    Buffer.from([1]),
    encodeMandateBorsh(m),
    pubkeyFromHex(receiverHex),
    u64le(amount),
    pubkeyFromHex(paymentMemoHashHex),
  ]);
}

/** Encodes `GuardInstruction::ExecuteSpl` (variant 2) in Borsh. */
export function encodeExecuteSplIxData(
  m: SolanaMandate,
  receiverTokenAccountHex: string,
  amount: bigint,
  decimals: number,
  paymentMemoHashHex: string,
): Buffer {
  return Buffer.concat([
    Buffer.from([2]),
    encodeMandateBorsh(m),
    pubkeyFromHex(receiverTokenAccountHex),
    u64le(amount),
    Buffer.from([decimals & 0xff]),
    pubkeyFromHex(paymentMemoHashHex),
  ]);
}

export function assetsEqual(a: AssetKind, b: AssetKind): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "spl" && b.kind === "spl") return a.mintHex === b.mintHex;
  return true;
}

/**
 * Local precheck mirroring `check_mandate_execution` in Rust.
 * Even if an injected prompt bypasses this precheck, the on-chain Solana program enforces every rule.
 */
export function precheckMandate(
  m: SolanaMandate,
  expectedAsset: AssetKind,
  spent: bigint,
  receiverHex: string,
  amount: bigint,
  nowUnix: bigint,
  revoked = false,
): string | null {
  if (m.profile !== MANDATE_PROFILE) return "UnsupportedMandateProfile";
  if (!assetsEqual(m.asset, expectedAsset)) return "AssetMismatch";
  if (revoked) return "MandateRevoked";
  if (nowUnix < m.notBeforeUnix || nowUnix >= m.expiresAtUnix) return "MandateNotActive";
  if (m.allowedReceiversHex.length === 0 || m.allowedReceiversHex.length > MAX_RECEIVERS) {
    return "MandateReceiverListInvalid";
  }
  if (!m.allowedReceiversHex.includes(receiverHex)) return "ReceiverNotAllowed";
  if (amount <= 0n || amount > m.maxPerCall) return "AmountExceedsPerCall";
  if (spent + amount > m.maxTotal) return "BudgetExhausted";
  return null;
}
