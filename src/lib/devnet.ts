import { blake3 } from "@noble/hashes/blake3";
import { sha256 } from "@noble/hashes/sha2";

export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const ARKHE_GUARD_PROGRAM_ID =
  "7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB";
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
export const DEFAULT_VAULT_OWNER =
  "5nucTxxLag5Vj5HSr6UGDpCsEUmX8HaUziDJ8BiH51i3";
export const DEFAULT_VAULT_PDA =
  "2FMdbjfhSdpsUTVurjiTaGz4JfdRpPWC5RuMD2D72egX";
export const DEFAULT_VAULT_SOL_PDA =
  "CeCCRtYD4AWCr3x9WQayLW5iADgb7cwQrhKEW45CUUWp";
export const DEVNET_USDC_MINT =
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_MAP = new Map(
  [...BASE58_ALPHABET].map((ch, idx) => [ch, BigInt(idx)]),
);

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/.test(clean)) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  let out = "";
  while (value > 0n) {
    const rem = Number(value % 58n);
    value /= 58n;
    out = BASE58_ALPHABET[rem] + out;
  }
  return "1".repeat(zeros) + out;
}

export function base58Decode(str: string): Uint8Array {
  if (!str) throw new Error("Empty base58 string");
  let zeros = 0;
  while (zeros < str.length && str[zeros] === "1") zeros++;
  let value = 0n;
  for (const ch of str) {
    const digit = BASE58_MAP.get(ch);
    if (digit === undefined) throw new Error(`Invalid base58 char: ${ch}`);
    value = value * 58n + digit;
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.push(Number(value & 0xffn));
    value >>= 8n;
  }
  bytes.reverse();
  const out = new Uint8Array(zeros + bytes.length);
  out.set(bytes, zeros);
  return out;
}

export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

export function encodeCompactU16(n: number): Uint8Array {
  const out: number[] = [];
  let rem = n;
  while (true) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    } else {
      elem |= 0x80;
      out.push(elem);
    }
  }
  return new Uint8Array(out);
}

/** Local-only cryptographic hashing: bytes never leave the browser. */
export async function hashFileLocally(file: File): Promise<{
  blake3Hex: string;
  sha256Hex: string;
  sizeBytes: number;
  durationMs: number;
}> {
  const t0 = performance.now();
  const buf = new Uint8Array(await file.arrayBuffer());
  const blake3Hex = bytesToHex(blake3(buf));
  const sha256Hex = bytesToHex(sha256(buf));
  return {
    blake3Hex,
    sha256Hex,
    sizeBytes: buf.byteLength,
    durationMs: Math.max(1, Math.round(performance.now() - t0)),
  };
}

export function hashStringSha256(text: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(text)));
}

/**
 * Builds an unsigned legacy Solana wire transaction containing one Memo instruction
 * (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) with feePayer as sole signer.
 */
export function buildUnsignedMemoTransaction(
  feePayerBase58: string,
  recentBlockhashBase58: string,
  memoUtf8: string,
): Uint8Array {
  const feePayer = base58Decode(feePayerBase58);
  const memoProgram = base58Decode(MEMO_PROGRAM_ID);
  const blockhash = base58Decode(recentBlockhashBase58);
  const memoBytes = new TextEncoder().encode(memoUtf8);

  if (feePayer.length !== 32) throw new Error("Invalid fee payer pubkey");
  if (blockhash.length !== 32) throw new Error("Invalid blockhash");

  // Header: numRequiredSignatures=1, numReadonlySigned=0, numReadonlyUnsigned=1
  const header = new Uint8Array([1, 0, 1]);
  const accountKeys = concatBytes(encodeCompactU16(2), feePayer, memoProgram);
  const ix = concatBytes(
    encodeCompactU16(1), // 1 instruction
    new Uint8Array([1]), // programIdIndex = 1 (Memo)
    encodeCompactU16(1), // 1 account index
    new Uint8Array([0]), // account 0 = feePayer signer
    encodeCompactU16(memoBytes.length),
    memoBytes,
  );
  const message = concatBytes(header, accountKeys, blockhash, ix);
  // Unsigned tx envelope: 1 empty 64-byte signature slot + message
  return concatBytes(encodeCompactU16(1), new Uint8Array(64), message);
}

/**
 * Builds an unsigned legacy Solana wire transaction for a native SOL SystemProgram::Transfer.
 */
export function buildUnsignedSolTransferTransaction(
  fromBase58: string,
  toBase58: string,
  lamports: bigint,
  recentBlockhashBase58: string,
): Uint8Array {
  const from = base58Decode(fromBase58);
  const to = base58Decode(toBase58);
  const sysProg = base58Decode(SYSTEM_PROGRAM_ID);
  const blockhash = base58Decode(recentBlockhashBase58);

  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 2, true); // SystemInstruction::Transfer = 2
  view.setBigUint64(4, lamports, true);

  const header = new Uint8Array([1, 0, 1]);
  const accountKeys = concatBytes(encodeCompactU16(3), from, to, sysProg);
  const ix = concatBytes(
    encodeCompactU16(1),
    new Uint8Array([2]), // programIdIndex = 2 (SystemProgram)
    encodeCompactU16(2),
    new Uint8Array([0, 1]),
    encodeCompactU16(12),
    data,
  );
  const message = concatBytes(header, accountKeys, blockhash, ix);
  return concatBytes(encodeCompactU16(1), new Uint8Array(64), message);
}

/**
 * Borsh serializer for `SolanaMandate` matching `programs/arkhe-guard-vault/src/mandate.rs`
 * byte-for-byte, returning preimage (`AKG:SOLANA:MANDATE:v1\0 || borsh`) and `mandate_id` (SHA-256).
 */
export interface MandateDraft {
  vaultAddress: string;
  agentAddress: string;
  assetKind: "sol" | "spl";
  mintAddress?: string;
  allowedReceivers: string[];
  maxTotal: bigint;
  maxPerCall: bigint;
  notBeforeUnix: bigint;
  expiresAtUnix: bigint;
  nonce: bigint;
  policyId: string;
}

function borshString(s: string): Uint8Array {
  const utf8 = new TextEncoder().encode(s);
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, utf8.length, true);
  return concatBytes(len, utf8);
}

function borshU64(n: bigint): Uint8Array {
  const buf = new Uint8Array(8);
  new DataView(buf.buffer).setBigUint64(0, n, true);
  return buf;
}

function borshI64(n: bigint): Uint8Array {
  const buf = new Uint8Array(8);
  new DataView(buf.buffer).setBigInt64(0, n, true);
  return buf;
}

export function encodeMandatePreimageAndId(draft: MandateDraft): {
  preimageHex: string;
  mandateIdHex: string;
  byteLength: number;
} {
  const domain = new TextEncoder().encode("AKG:SOLANA:MANDATE:v1\0");
  const vaultBytes = base58Decode(draft.vaultAddress);
  const agentBytes = base58Decode(draft.agentAddress);
  if (vaultBytes.length !== 32 || agentBytes.length !== 32) {
    throw new Error("Vault and agent must be valid 32-byte Solana addresses");
  }
  let assetBytes: Uint8Array;
  if (draft.assetKind === "sol") {
    assetBytes = new Uint8Array([0]);
  } else {
    const mintBytes = base58Decode(draft.mintAddress || DEVNET_USDC_MINT);
    if (mintBytes.length !== 32) throw new Error("Invalid SPL mint address");
    assetBytes = concatBytes(new Uint8Array([1]), mintBytes);
  }
  const receivers = draft.allowedReceivers.map((r) => {
    const b = base58Decode(r.trim());
    if (b.length !== 32) throw new Error(`Invalid receiver address: ${r}`);
    return b;
  });
  const vecLen = new Uint8Array(4);
  new DataView(vecLen.buffer).setUint32(0, receivers.length, true);

  const borsh = concatBytes(
    borshString("arkhe-guard-solana-mandate@1"),
    vaultBytes,
    agentBytes,
    assetBytes,
    vecLen,
    ...receivers,
    borshU64(draft.maxTotal),
    borshU64(draft.maxPerCall),
    borshI64(draft.notBeforeUnix),
    borshI64(draft.expiresAtUnix),
    borshU64(draft.nonce),
    borshString(draft.policyId),
  );
  const preimage = concatBytes(domain, borsh);
  return {
    preimageHex: bytesToHex(preimage),
    mandateIdHex: bytesToHex(sha256(preimage)),
    byteLength: preimage.length,
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export async function devnetRpc(method: string, params: unknown[] = []) {
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (!res.ok || json.error) {
    throw new Error(json?.error?.message || json?.error || `RPC ${method} failed`);
  }
  return json.result;
}

export function truncateAddress(addr: string, head = 6, tail = 6): string {
  if (!addr || addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}
