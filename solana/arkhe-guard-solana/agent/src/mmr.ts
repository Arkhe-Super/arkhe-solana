// Arkhe BLAKE3 MMR builder and verifier backed by the real compiled Rust WASM verifier
// (`verification/crates/arkhe-verify-wasm/pkg/arkhe_verify_wasm.js`).
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export interface ProofStep {
  kind: "node" | "bag";
  direction: "left" | "right";
  hashHex: string;
}

interface ArkheVerifyWasm {
  blake3_hex(input: Uint8Array): string;
  verify_mmr(leaf: Uint8Array, leafCount: number, proofJson: string, root: Uint8Array): boolean;
}

let cachedWasm: ArkheVerifyWasm | null = null;

export function loadArkheWasm(): ArkheVerifyWasm {
  if (cachedWasm) return cachedWasm;
  const here = dirname(fileURLToPath(import.meta.url));
  const wasmPath =
    process.env.ARKHE_VERIFY_WASM_MODULE ??
    resolve(here, "../../../../verification/crates/arkhe-verify-wasm/pkg/arkhe_verify_wasm.js");
  const require = createRequire(import.meta.url);
  cachedWasm = require(wasmPath) as ArkheVerifyWasm;
  return cachedWasm;
}

function blake3Bytes(input: Uint8Array): Buffer {
  return Buffer.from(loadArkheWasm().blake3_hex(input), "hex");
}

export function leafHash(leaf: Uint8Array): Buffer {
  return blake3Bytes(Buffer.concat([Buffer.from([0x00]), Buffer.from(leaf)]));
}

function nodeHash(left: Uint8Array, right: Uint8Array): Buffer {
  return blake3Bytes(Buffer.concat([Buffer.from([0x01]), Buffer.from(left), Buffer.from(right)]));
}

function mmrSize(leafCount: number): bigint {
  let ones = 0;
  for (let v = leafCount; v > 0; v = Math.floor(v / 2)) ones += v % 2;
  return 2n * BigInt(leafCount) - BigInt(ones);
}

function bagHash(left: Uint8Array, right: Uint8Array, leafCount: number): Buffer {
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(mmrSize(leafCount), 0);
  return blake3Bytes(
    Buffer.concat([Buffer.from([0x02]), size, Buffer.from(left), Buffer.from(right)]),
  );
}

function peakWidths(n: number): number[] {
  const widths: number[] = [];
  let rem = n;
  for (let bit = 2 ** Math.floor(Math.log2(n)); bit >= 1; bit /= 2) {
    if (rem >= bit) {
      widths.push(bit);
      rem -= bit;
    }
  }
  return widths;
}

function perfectRootAndPath(hashes: Buffer[], idx: number): [Buffer, ProofStep[]] {
  let level = hashes;
  const steps: ProofStep[] = [];
  let cur = idx;
  while (level.length > 1) {
    const sib = cur ^ 1;
    steps.push({
      kind: "node",
      direction: sib < cur ? "left" : "right",
      hashHex: level[sib].toString("hex"),
    });
    const next: Buffer[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(nodeHash(level[i], level[i + 1]));
    }
    level = next;
    cur = Math.floor(cur / 2);
  }
  return [level[0], steps];
}

export function buildRootAndProof(
  leaves: Uint8Array[],
  target: number,
): { rootHex: string; proof: ProofStep[] } {
  if (leaves.length === 0) throw new Error("empty MMR");
  if (!Number.isInteger(target) || target < 0 || target >= leaves.length) {
    throw new Error("target out of range");
  }
  const hashes = leaves.map(leafHash);
  const peaks: { start: number; width: number; root: Buffer }[] = [];
  let start = 0;
  for (const width of peakWidths(leaves.length)) {
    peaks.push({
      start,
      width,
      root: perfectRootAndPath(hashes.slice(start, start + width), 0)[0],
    });
    start += width;
  }
  let root = peaks[peaks.length - 1].root;
  for (const p of peaks.slice(0, -1).reverse()) {
    root = bagHash(p.root, root, leaves.length);
  }

  const peakIndex = peaks.findIndex((p) => p.start <= target && target < p.start + p.width);
  const peak = peaks[peakIndex];
  const proof = perfectRootAndPath(
    hashes.slice(peak.start, peak.start + peak.width),
    target - peak.start,
  )[1];

  if (peakIndex < peaks.length - 1) {
    let acc = peaks[peaks.length - 1].root;
    for (const p of peaks.slice(peakIndex + 1, -1).reverse()) {
      acc = bagHash(p.root, acc, leaves.length);
    }
    proof.push({ kind: "bag", direction: "right", hashHex: acc.toString("hex") });
  }
  for (const p of peaks.slice(0, peakIndex).reverse()) {
    proof.push({ kind: "bag", direction: "left", hashHex: p.root.toString("hex") });
  }
  return { rootHex: root.toString("hex"), proof };
}

/**
 * Verifies a leaf inclusion proof against `expectedRootHex` using the REAL compiled
 * Arkhe Rust WASM verifier (`arkhe_verify_wasm::verify_mmr`).
 */
export function verifyInclusionWithArkheWasm(
  leaf: Uint8Array,
  leafCount: number,
  proof: ProofStep[],
  expectedRootHex: string,
): boolean {
  const wasm = loadArkheWasm();
  const rootBytes = Uint8Array.from(Buffer.from(expectedRootHex, "hex"));
  // Match arkhe-verify-core's JSON proof schema (`{ kind, direction, hash: number[] }`)
  const wasmProof = proof.map((step) => ({
    kind: step.kind,
    direction: step.direction,
    hash: Array.from(Buffer.from(step.hashHex, "hex")),
  }));
  return wasm.verify_mmr(Uint8Array.from(leaf), leafCount, JSON.stringify(wasmProof), rootBytes);
}
