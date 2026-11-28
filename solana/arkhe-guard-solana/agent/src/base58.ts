// Pure Node 24 Base58, Ed25519 key helpers, and Solana Ed25519 precompile wire builder.
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const ED25519_PROGRAM_ID_B58 = "Ed25519SigVerify111111111111111111111111111";
export const SYSTEM_PROGRAM_ID_B58 = "11111111111111111111111111111111";
export const SYSVAR_INSTRUCTIONS_B58 = "Sysvar1nstructions1111111111111111111111111";
export const SPL_TOKEN_PROGRAM_ID_B58 = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SPL_TOKEN_2022_PROGRAM_ID_B58 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export function base58Encode(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  let n = BigInt("0x" + (buf.toString("hex") || "0"));
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of buf) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

export function base58Decode(input: string): Buffer {
  if (typeof input !== "string" || input.length === 0 || input.length > 2048) {
    throw new Error("invalid base58 input");
  }
  let n = 0n;
  for (const ch of input) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error(`invalid base58 character: ${ch}`);
    n = n * 58n + BigInt(idx);
  }
  let hex = n === 0n ? "" : n.toString(16);
  if (hex.length % 2 === 1) hex = "0" + hex;
  const leading = input.match(/^1*/)?.[0].length ?? 0;
  return Buffer.concat([
    Buffer.alloc(leading),
    hex.length ? Buffer.from(hex, "hex") : Buffer.alloc(0),
  ]);
}

export function pubkeyFromBase58(address: string): Buffer {
  const bytes = base58Decode(address);
  if (bytes.length !== 32) {
    throw new Error(`expected 32-byte Solana pubkey, got ${bytes.length}`);
  }
  return bytes;
}

export function pubkeyFromHex(hexStr: string): Buffer {
  if (!/^[0-9a-f]{64}$/.test(hexStr)) {
    throw new Error("expected 64-char lowercase hex pubkey");
  }
  return Buffer.from(hexStr, "hex");
}

export interface Ed25519Keypair {
  seedHex: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicKeyBytes: Buffer;
  publicKeyHex: string;
  address: string;
}

export function keypairFromSeedHex(seedHex: string): Ed25519Keypair {
  if (!/^[0-9a-f]{64}$/.test(seedHex)) {
    throw new Error("seed must be 64 lowercase hex characters");
  }
  const seed = Buffer.from(seedHex, "hex");
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey(privateKey);
  const publicKeyBytes = Buffer.from(
    publicKey.export({ format: "der", type: "spki" }).subarray(-32),
  );
  return {
    seedHex,
    privateKey,
    publicKey,
    publicKeyBytes,
    publicKeyHex: publicKeyBytes.toString("hex"),
    address: base58Encode(publicKeyBytes),
  };
}

export function ed25519Sign(message: Uint8Array, privateKey: KeyObject): Buffer {
  return Buffer.from(sign(null, message, privateKey));
}

export function ed25519Verify(
  message: Uint8Array,
  signature: Uint8Array,
  publicKeyBytes: Uint8Array,
): boolean {
  if (publicKeyBytes.length !== 32 || signature.length !== 64) return false;
  const pubKey = createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(publicKeyBytes)]),
    format: "der",
    type: "spki",
  });
  return verify(null, message, pubKey, signature);
}

/**
 * Exact wire builder matching `programs/arkhe-guard-vault/src/ed25519.rs`:
 * 16-byte header (inline ix_index = 0xFFFF) || 32-byte pubkey || 64-byte signature || message.
 */
export function buildEd25519InstructionData(
  publicKey: Uint8Array,
  signature: Uint8Array,
  message: Uint8Array,
): Buffer {
  if (publicKey.length !== 32) throw new Error("publicKey must be 32 bytes");
  if (signature.length !== 64) throw new Error("signature must be 64 bytes");
  if (message.length > 0xffff) throw new Error("message too large for u16 size");

  const header = Buffer.alloc(16);
  const pubkeyOffset = 16;
  const sigOffset = 16 + 32;
  const msgOffset = 16 + 32 + 64;
  header[0] = 1; // num_signatures
  header[1] = 0; // padding
  header.writeUInt16LE(sigOffset, 2);
  header.writeUInt16LE(0xffff, 4);
  header.writeUInt16LE(pubkeyOffset, 6);
  header.writeUInt16LE(0xffff, 8);
  header.writeUInt16LE(msgOffset, 10);
  header.writeUInt16LE(message.length, 12);
  header.writeUInt16LE(0xffff, 14);

  return Buffer.concat([header, Buffer.from(publicKey), Buffer.from(signature), Buffer.from(message)]);
}

export interface ParsedEd25519Inline {
  publicKey: Buffer;
  signature: Buffer;
  message: Buffer;
}

/** Strict inline parser mirroring `parse_ed25519_inline` in Rust. */
export function parseEd25519Inline(data: Uint8Array): ParsedEd25519Inline {
  const buf = Buffer.from(data);
  if (buf.length < 16 + 32 + 64) throw new Error("InvalidEd25519Instruction: truncated");
  if (buf[0] !== 1 || buf[1] !== 0) throw new Error("InvalidEd25519Instruction: bad header");
  const sigOffset = buf.readUInt16LE(2);
  const sigIx = buf.readUInt16LE(4);
  const pubkeyOffset = buf.readUInt16LE(6);
  const pubkeyIx = buf.readUInt16LE(8);
  const msgOffset = buf.readUInt16LE(10);
  const msgSize = buf.readUInt16LE(12);
  const msgIx = buf.readUInt16LE(14);
  if (sigIx !== 0xffff || pubkeyIx !== 0xffff || msgIx !== 0xffff) {
    throw new Error("InvalidEd25519Instruction: cross-instruction offset forbidden");
  }
  if (sigOffset < 16 || pubkeyOffset < 16 || msgOffset < 16) {
    throw new Error("InvalidEd25519Instruction: offset overlaps header");
  }
  if (sigOffset + 64 > buf.length || pubkeyOffset + 32 > buf.length || msgOffset + msgSize > buf.length) {
    throw new Error("InvalidEd25519Instruction: out of bounds");
  }
  return {
    publicKey: buf.subarray(pubkeyOffset, pubkeyOffset + 32),
    signature: buf.subarray(sigOffset, sigOffset + 64),
    message: buf.subarray(msgOffset, msgOffset + msgSize),
  };
}
