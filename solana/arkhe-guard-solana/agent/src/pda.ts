// Pure Node 24 Solana PDA derivation (`findProgramAddress`) matching
// `solana_program::pubkey::Pubkey::find_program_address` byte-for-byte.
import { createHash } from "node:crypto";
import { base58Encode, pubkeyFromBase58 } from "./base58.ts";

const PDA_MARKER = Buffer.from("ProgramDerivedAddress", "utf8");

// Ed25519 field prime p = 2^255 - 19
const P = (1n << 255n) - 19n;

function mod(a: bigint, m: bigint): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base: bigint, exp: bigint, m: bigint): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

// d = -121665 * inv(121666) mod p
const D = mod(-121665n * modPow(121666n, P - 2n, P), P);
const EXP_P5_8 = (P - 5n) >> 3n;

/**
 * Mirrors `curve25519_dalek::edwards::CompressedEdwardsY::decompress().is_some()`,
 * which is the exact predicate Solana's `Pubkey::is_on_curve` uses.
 */
export function isOnEd25519Curve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 0; i < 32; i++) {
    const byte = i === 31 ? bytes[i] & 0x7f : bytes[i];
    y |= BigInt(byte) << BigInt(8 * i);
  }
  const yMod = mod(y, P);
  const y2 = (yMod * yMod) % P;
  const u = mod(y2 - 1n, P);
  const v = mod(D * y2 + 1n, P);
  if (v === 0n) return false;

  const v3 = mod(v * v * v, P);
  const v7 = mod(v3 * v3 * v, P);
  const x = mod(u * v3 * modPow(mod(u * v7, P), EXP_P5_8, P), P);
  const vx2 = mod(v * x * x, P);
  return vx2 === u || vx2 === mod(-u, P);
}

export function createProgramAddress(
  seeds: Uint8Array[],
  programIdBytes: Uint8Array,
): Buffer | null {
  if (seeds.length > 16) throw new Error("max 16 PDA seeds");
  for (const s of seeds) {
    if (s.length > 32) throw new Error("PDA seed exceeds 32 bytes");
  }
  if (programIdBytes.length !== 32) throw new Error("programId must be 32 bytes");
  const hash = createHash("sha256");
  for (const s of seeds) hash.update(s);
  hash.update(programIdBytes);
  hash.update(PDA_MARKER);
  const candidate = hash.digest();
  if (isOnEd25519Curve(candidate)) return null;
  return candidate;
}

export function findProgramAddress(
  seeds: Uint8Array[],
  programId: string | Uint8Array,
): { pubkeyBytes: Buffer; pubkeyHex: string; address: string; bump: number } {
  const programIdBytes =
    typeof programId === "string" ? pubkeyFromBase58(programId) : Buffer.from(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const candidate = createProgramAddress([...seeds, Uint8Array.of(bump)], programIdBytes);
    if (candidate) {
      return {
        pubkeyBytes: candidate,
        pubkeyHex: candidate.toString("hex"),
        address: base58Encode(candidate),
        bump,
      };
    }
  }
  throw new Error("unable to find viable PDA bump");
}

export function sha256Bytes(input: string | Uint8Array): Buffer {
  return createHash("sha256").update(input).digest();
}

export function deriveVaultPda(programId: string, ownerBytes: Uint8Array) {
  return findProgramAddress([Buffer.from("vault"), ownerBytes], programId);
}

export function deriveVaultSolPda(programId: string, vaultBytes: Uint8Array) {
  return findProgramAddress([Buffer.from("vault_sol"), vaultBytes], programId);
}

export function deriveMandatePda(
  programId: string,
  vaultBytes: Uint8Array,
  mandateIdBytes: Uint8Array,
) {
  return findProgramAddress([Buffer.from("mandate"), vaultBytes, mandateIdBytes], programId);
}

export function deriveLogKeyPda(programId: string, vaultBytes: Uint8Array, logId: string) {
  return findProgramAddress([Buffer.from("log_key"), vaultBytes, sha256Bytes(logId)], programId);
}

export function deriveCheckpointPda(programId: string, vaultBytes: Uint8Array, logId: string) {
  return findProgramAddress(
    [Buffer.from("checkpoint"), vaultBytes, sha256Bytes(logId)],
    programId,
  );
}
