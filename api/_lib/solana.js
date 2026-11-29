import { createHash } from "node:crypto";

export const PUBLIC_DEVNET_RPC_URL = "https://api.devnet.solana.com";
export const PUBLIC_MAINNET_RPC_URL = "https://api.mainnet-beta.solana.com";
export const DEVNET_RPC_URL =
  process.env.SOLANA_RPC_URL || PUBLIC_DEVNET_RPC_URL;
export const DEVNET_GENESIS_HASH =
  "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const MAINNET_GENESIS_HASH =
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const MEMO_V1_PROGRAM_ID = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
export const ARKHE_GUARD_PROGRAM_ID =
  process.env.ARKHE_GUARD_PROGRAM_ID ||
  "7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB";
export const DEFAULT_VAULT_OWNER =
  process.env.ARKHE_VAULT_OWNER ||
  "5nucTxxLag5Vj5HSr6UGDpCsEUmX8HaUziDJ8BiH51i3";
export const DEFAULT_VAULT_PDA =
  "2FMdbjfhSdpsUTVurjiTaGz4JfdRpPWC5RuMD2D72egX";
export const DEFAULT_VAULT_SOL_PDA =
  "CeCCRtYD4AWCr3x9WQayLW5iADgb7cwQrhKEW45CUUWp";
export const DEVNET_USDC_MINT =
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export const MAINNET_USDC_MINT =
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const DEVNET_X402_PAY_TO =
  process.env.ARKHE_X402_PAY_TO || DEFAULT_VAULT_OWNER;

export const DISC_VAULT = Buffer.from("AKGVLT01", "ascii");
export const DISC_MANDATE = Buffer.from("AKGMND01", "ascii");
export const DISC_LOG_KEY = Buffer.from("AKGLKY01", "ascii");
export const DISC_CHECKPOINT = Buffer.from("AKGCKP01", "ascii");

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_MAP = new Map(
  [...BASE58_ALPHABET].map((ch, idx) => [ch, BigInt(idx)]),
);

export function isDedicatedRpcUrl(url) {
  if (typeof url !== "string" || !url.startsWith("http")) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host !== "api.devnet.solana.com" &&
      host !== "api.mainnet-beta.solana.com" &&
      host !== "api.testnet.solana.com"
    );
  } catch {
    return false;
  }
}

export function formatTokenAmount(minorUnits, decimals) {
  const raw = BigInt(minorUnits);
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale;
  const frac = (raw % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * Resolves the active Solana cluster, RPC, and x402 payment configuration.
 * Defaults safely to Solana Devnet; Mainnet-Beta requires explicit opt-in plus
 * a dedicated RPC URL (Helius/QuickNode/Triton), explicit payTo address, and
 * a production challenge secret.
 */
export function getRuntimeSolanaConfig(env = process.env) {
  const cluster =
    String(env.ARKHE_SOLANA_CLUSTER || "devnet").toLowerCase() === "mainnet-beta"
      ? "mainnet-beta"
      : "devnet";
  const isMainnet = cluster === "mainnet-beta";
  const expectedGenesis = isMainnet ? MAINNET_GENESIS_HASH : DEVNET_GENESIS_HASH;
  const network = `solana:${expectedGenesis}`;
  const rpcUrl =
    env.SOLANA_RPC_URL || (isMainnet ? "" : PUBLIC_DEVNET_RPC_URL);
  const dedicatedRpc = isDedicatedRpcUrl(rpcUrl);

  const asset = String(
    env.ARKHE_X402_ASSET || (isMainnet ? "USDC" : "SOL"),
  ).toUpperCase();
  if (asset !== "SOL" && asset !== "USDC") {
    throw new Error(`Unsupported ARKHE_X402_ASSET: ${asset} (use SOL or USDC)`);
  }

  const decimals = asset === "USDC" ? 6 : 9;
  const mint =
    asset === "USDC"
      ? env.ARKHE_X402_USDC_MINT ||
        (isMainnet ? MAINNET_USDC_MINT : DEVNET_USDC_MINT)
      : null;
  const defaultMinor = asset === "USDC" ? "50000" : "5000000"; // $0.05 USDC or 0.005 SOL
  const priceMinor = BigInt(
    env.ARKHE_X402_PRICE_MINOR || env.ARKHE_X402_PRICE_LAMPORTS || defaultMinor,
  );
  const payTo = env.ARKHE_X402_PAY_TO || (isMainnet ? "" : DEFAULT_VAULT_OWNER);
  const maxTxAgeSec = Number(env.ARKHE_X402_MAX_TX_AGE_SEC || "900");

  const mainnetErrors = [];
  if (isMainnet) {
    if (!rpcUrl) {
      mainnetErrors.push(
        "SOLANA_RPC_URL is required on Mainnet (use a dedicated provider such as Helius, QuickNode, or Triton).",
      );
    } else if (
      !dedicatedRpc &&
      env.ARKHE_ALLOW_PUBLIC_MAINNET_RPC !== "true"
    ) {
      mainnetErrors.push(
        "Public api.mainnet-beta.solana.com is blocked on Mainnet to avoid HTTP 429 failures; configure a dedicated SOLANA_RPC_URL (Helius, QuickNode, or Triton).",
      );
    }
    if (!payTo || !isValidPubkey(payTo)) {
      mainnetErrors.push(
        "ARKHE_X402_PAY_TO must be set to a valid Solana Mainnet treasury public key.",
      );
    }
    if (
      !env.ARKHE_X402_CHALLENGE_SECRET ||
      env.ARKHE_X402_CHALLENGE_SECRET.length < 24
    ) {
      mainnetErrors.push(
        "ARKHE_X402_CHALLENGE_SECRET (>= 24 chars) is required on Mainnet.",
      );
    }
  }

  const explorerClusterParam = isMainnet ? "" : "?cluster=devnet";
  const displayAmount = formatTokenAmount(priceMinor, decimals);

  return {
    cluster,
    isMainnet,
    isDevnet: !isMainnet,
    expectedGenesis,
    network,
    rpcUrl,
    rpcMode: dedicatedRpc ? "dedicated" : isMainnet ? "public-blocked" : "public-devnet",
    explorerClusterParam,
    mainnetErrors,
    x402: {
      asset,
      mint,
      decimals,
      priceMinor,
      priceMinorStr: priceMinor.toString(),
      display: `${displayAmount} ${asset} (${isMainnet ? "Mainnet" : "Devnet"})`,
      payTo,
      maxTxAgeSec,
    },
  };
}

export function base58Encode(bytes) {
  const buf = Buffer.from(bytes);
  let zeros = 0;
  while (zeros < buf.length && buf[zeros] === 0) zeros++;
  let value = 0n;
  for (const b of buf) value = (value << 8n) | BigInt(b);
  let out = "";
  while (value > 0n) {
    const rem = Number(value % 58n);
    value /= 58n;
    out = BASE58_ALPHABET[rem] + out;
  }
  return "1".repeat(zeros) + out;
}

export function base58Decode(str) {
  if (typeof str !== "string" || str.length === 0) {
    throw new Error("empty base58 string");
  }
  let zeros = 0;
  while (zeros < str.length && str[zeros] === "1") zeros++;
  let value = 0n;
  for (const ch of str) {
    const digit = BASE58_MAP.get(ch);
    if (digit === undefined) {
      throw new Error(`invalid base58 character: ${ch}`);
    }
    value = value * 58n + digit;
  }
  const bytes = [];
  while (value > 0n) {
    bytes.push(Number(value & 0xffn));
    value >>= 8n;
  }
  bytes.reverse();
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(bytes)]);
}

export function pubkeyFromBase58(address) {
  const decoded = base58Decode(address);
  if (decoded.length !== 32) {
    throw new Error(`invalid Solana pubkey length (${decoded.length})`);
  }
  return decoded;
}

export function isValidSignature(sig) {
  if (typeof sig !== "string" || sig.length < 64 || sig.length > 96) {
    return false;
  }
  try {
    return base58Decode(sig).length === 64;
  } catch {
    return false;
  }
}

export function isValidPubkey(addr) {
  if (typeof addr !== "string" || addr.length < 32 || addr.length > 48) {
    return false;
  }
  try {
    return base58Decode(addr).length === 32;
  } catch {
    return false;
  }
}

// Pure Node Ed25519 curve check matching `Pubkey::find_program_address`
const PDA_MARKER = Buffer.from("ProgramDerivedAddress", "utf8");
const P = (1n << 255n) - 19n;

function mod(a, m) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base, exp, m) {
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

const D = mod(-121665n * modPow(121666n, P - 2n, P), P);
const EXP_P5_8 = (P - 5n) >> 3n;

export function isOnEd25519Curve(bytes) {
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

export function findProgramAddress(seeds, programId) {
  const programIdBytes =
    typeof programId === "string"
      ? pubkeyFromBase58(programId)
      : Buffer.from(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const hash = createHash("sha256");
    for (const s of seeds) hash.update(s);
    hash.update(Uint8Array.of(bump));
    hash.update(programIdBytes);
    hash.update(PDA_MARKER);
    const candidate = hash.digest();
    if (!isOnEd25519Curve(candidate)) {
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

export function sha256Bytes(input) {
  return createHash("sha256").update(input).digest();
}

export function deriveVaultPda(ownerAddress, programId = ARKHE_GUARD_PROGRAM_ID) {
  return findProgramAddress(
    [Buffer.from("vault"), pubkeyFromBase58(ownerAddress)],
    programId,
  );
}

export function deriveVaultSolPda(vaultBytes, programId = ARKHE_GUARD_PROGRAM_ID) {
  return findProgramAddress([Buffer.from("vault_sol"), vaultBytes], programId);
}

export function deriveMandatePda(
  vaultBytes,
  mandateIdHex,
  programId = ARKHE_GUARD_PROGRAM_ID,
) {
  const idBytes = Buffer.from(mandateIdHex, "hex");
  if (idBytes.length !== 32) {
    throw new Error("mandateId must be 64 hex characters");
  }
  return findProgramAddress(
    [Buffer.from("mandate"), vaultBytes, idBytes],
    programId,
  );
}

export function deriveLogKeyPda(
  vaultBytes,
  logId,
  programId = ARKHE_GUARD_PROGRAM_ID,
) {
  return findProgramAddress(
    [Buffer.from("log_key"), vaultBytes, sha256Bytes(logId)],
    programId,
  );
}

export function deriveCheckpointPda(
  vaultBytes,
  logId,
  programId = ARKHE_GUARD_PROGRAM_ID,
) {
  return findProgramAddress(
    [Buffer.from("checkpoint"), vaultBytes, sha256Bytes(logId)],
    programId,
  );
}

// Borsh unpackers matching `solana/arkhe-guard-solana/programs/arkhe-guard-vault/src/state.rs`
export function unpackVaultConfig(buf) {
  if (!buf || buf.length < 74) throw new Error("VaultConfig buffer too short");
  if (!buf.subarray(0, 8).equals(DISC_VAULT)) {
    throw new Error("invalid VaultConfig discriminator");
  }
  const ownerBytes = buf.subarray(8, 40);
  const ownerKeyBytes = buf.subarray(40, 72);
  return {
    discriminator: "AKGVLT01",
    owner: base58Encode(ownerBytes),
    ownerKeyHex: ownerKeyBytes.toString("hex"),
    ownerKeyBase58: base58Encode(ownerKeyBytes),
    vaultBump: buf[72],
    solBump: buf[73],
  };
}

export function unpackMandateState(buf) {
  if (!buf || buf.length < 90) throw new Error("MandateState buffer too short");
  if (!buf.subarray(0, 8).equals(DISC_MANDATE)) {
    throw new Error("invalid MandateState discriminator");
  }
  return {
    discriminator: "AKGMND01",
    vault: base58Encode(buf.subarray(8, 40)),
    mandateIdHex: buf.subarray(40, 72).toString("hex"),
    spent: buf.readBigUInt64LE(72).toString(),
    callCount: buf.readBigUInt64LE(80).toString(),
    revoked: buf[88] === 1,
    bump: buf[89],
  };
}

export function unpackLogKeyState(buf) {
  if (!buf || buf.length < 105) throw new Error("LogKeyState buffer too short");
  if (!buf.subarray(0, 8).equals(DISC_LOG_KEY)) {
    throw new Error("invalid LogKeyState discriminator");
  }
  return {
    discriminator: "AKGLKY01",
    vault: base58Encode(buf.subarray(8, 40)),
    logIdHashHex: buf.subarray(40, 72).toString("hex"),
    keyHex: buf.subarray(72, 104).toString("hex"),
    bump: buf[104],
  };
}

function readBorshString(buf, offset) {
  if (offset + 4 > buf.length) throw new Error("borsh string length OOB");
  const len = buf.readUInt32LE(offset);
  const start = offset + 4;
  const end = start + len;
  if (end > buf.length) throw new Error("borsh string data OOB");
  return [buf.subarray(start, end).toString("utf8"), end];
}

export function unpackCheckpointState(buf) {
  if (!buf || buf.length < 80) {
    throw new Error("CheckpointState buffer too short");
  }
  if (!buf.subarray(0, 8).equals(DISC_CHECKPOINT)) {
    throw new Error("invalid CheckpointState discriminator");
  }
  let off = 8;
  const vault = base58Encode(buf.subarray(off, off + 32));
  off += 32;
  const logIdHashHex = buf.subarray(off, off + 32).toString("hex");
  off += 32;
  let profile, log_id, mmr_profile_digest, root_hex, issued_at;
  [profile, off] = readBorshString(buf, off);
  [log_id, off] = readBorshString(buf, off);
  [mmr_profile_digest, off] = readBorshString(buf, off);
  [root_hex, off] = readBorshString(buf, off);
  const leaf_count = buf.readUInt32LE(off);
  off += 4;
  [issued_at, off] = readBorshString(buf, off);
  const bump = buf[off];
  return {
    discriminator: "AKGCKP01",
    vault,
    logIdHashHex,
    bump,
    checkpoint: {
      profile,
      log_id,
      mmr_profile_digest,
      root_hex,
      leaf_count,
      issued_at,
    },
  };
}

let rpcSeq = 1;

export async function solanaRpcCall(
  method,
  params = [],
  rpcUrl = DEVNET_RPC_URL,
  maxRetries = 4,
) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: rpcSeq++,
          method,
          params,
        }),
      });
      if (res.status === 429 && attempt < maxRetries) {
        const delayMs = 350 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      if (!res.ok) {
        throw new Error(`Solana RPC HTTP ${res.status} on ${method}`);
      }
      const json = await res.json();
      if (json.error) {
        throw new Error(
          `Solana RPC error (${json.error.code}): ${json.error.message}`,
        );
      }
      return json.result;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 250 * Math.pow(2, attempt)));
      }
    }
  }
  throw lastErr;
}

export async function assertDevnetCluster(rpcUrl = DEVNET_RPC_URL) {
  const genesis = await solanaRpcCall("getGenesisHash", [], rpcUrl);
  if (genesis === MAINNET_GENESIS_HASH) {
    throw new Error("FAIL-CLOSED: refusing Solana Mainnet-Beta genesis hash");
  }
  return {
    genesis,
    isDevnet: genesis === DEVNET_GENESIS_HASH,
    isMainnet: false,
    network: `solana:${genesis}`,
  };
}

export async function assertActiveCluster(
  rpcUrl,
  config = getRuntimeSolanaConfig(),
  rpcFn = solanaRpcCall,
) {
  const genesis = await rpcFn("getGenesisHash", [], rpcUrl);
  if (config.isDevnet && genesis === MAINNET_GENESIS_HASH) {
    throw new Error("FAIL-CLOSED: refusing Solana Mainnet-Beta genesis hash in Devnet mode");
  }
  if (genesis !== config.expectedGenesis) {
    throw new Error(
      `FAIL-CLOSED: RPC genesis ${genesis} does not match expected ${config.cluster} genesis ${config.expectedGenesis}`,
    );
  }
  return {
    genesis,
    cluster: config.cluster,
    isDevnet: config.isDevnet,
    isMainnet: config.isMainnet,
    network: `solana:${genesis}`,
  };
}

/**
 * Pure settlement evaluator for BOTH native SOL (`preBalances`/`postBalances`)
 * and SPL Token USDC (`preTokenBalances`/`postTokenBalances` on `payTo`'s ATA).
 */
export function evaluateSolanaPayment(
  tx,
  {
    asset = "SOL",
    mint = null,
    payTo,
    minAmountMinor,
    maxTxAgeSec = 900,
    nowUnixSec = Math.floor(Date.now() / 1000),
  },
) {
  if (!tx) {
    return { ok: false, reason: "Payment transaction not found on Solana" };
  }
  if (tx.meta?.err !== null) {
    return { ok: false, reason: "Payment transaction failed on-chain" };
  }
  if (
    maxTxAgeSec > 0 &&
    typeof tx.blockTime === "number" &&
    nowUnixSec - tx.blockTime > maxTxAgeSec
  ) {
    return {
      ok: false,
      reason: `Payment transaction is older than ${maxTxAgeSec}s freshness window`,
    };
  }

  const keys = (tx.transaction?.message?.accountKeys || []).map((k) =>
    typeof k === "string" ? k : k?.pubkey,
  );
  const payer = keys[0] || null;
  const required = BigInt(minAmountMinor);

  if (asset === "SOL") {
    const idx = keys.indexOf(payTo);
    if (idx === -1) {
      return {
        ok: false,
        reason: `payTo account ${payTo} not present in transaction`,
      };
    }
    const pre = BigInt(tx.meta?.preBalances?.[idx] ?? 0);
    const post = BigInt(tx.meta?.postBalances?.[idx] ?? 0);
    const received = post - pre;
    if (received < required) {
      return {
        ok: false,
        reason: `received ${received.toString()} lamports < required ${required.toString()} lamports`,
      };
    }
    return {
      ok: true,
      asset: "SOL",
      slot: tx.slot,
      blockTime: tx.blockTime ?? null,
      receivedMinor: received.toString(),
      receivedLamports: received.toString(),
      payer,
    };
  }

  if (asset === "USDC") {
    if (!mint) {
      return { ok: false, reason: "USDC mint address is not configured" };
    }
    const preByIndex = new Map();
    for (const entry of tx.meta?.preTokenBalances || []) {
      if (entry?.mint === mint && entry?.owner === payTo) {
        const raw = BigInt(entry?.uiTokenAmount?.amount ?? "0");
        preByIndex.set(entry.accountIndex, raw);
      }
    }

    let totalDelta = 0n;
    let matchedTokenAccount = null;
    for (const entry of tx.meta?.postTokenBalances || []) {
      if (entry?.mint !== mint || entry?.owner !== payTo) continue;
      const postRaw = BigInt(entry?.uiTokenAmount?.amount ?? "0");
      const preRaw = preByIndex.get(entry.accountIndex) ?? 0n;
      const delta = postRaw - preRaw;
      if (delta > 0n) {
        totalDelta += delta;
        if (!matchedTokenAccount && typeof entry.accountIndex === "number") {
          matchedTokenAccount = keys[entry.accountIndex] || null;
        }
      }
    }

    if (totalDelta < required) {
      return {
        ok: false,
        reason: `received ${totalDelta.toString()} USDC minor units < required ${required.toString()} for mint ${mint} owner ${payTo}`,
      };
    }

    return {
      ok: true,
      asset: "USDC",
      mint,
      tokenAccount: matchedTokenAccount,
      slot: tx.slot,
      blockTime: tx.blockTime ?? null,
      receivedMinor: totalDelta.toString(),
      payer,
    };
  }

  return { ok: false, reason: `Unsupported payment asset: ${asset}` };
}

export async function fetchAccountBuffer(address, rpcUrl = DEVNET_RPC_URL) {
  const result = await solanaRpcCall(
    "getAccountInfo",
    [address, { encoding: "base64", commitment: "confirmed" }],
    rpcUrl,
  );
  if (!result || !result.value) return null;
  const val = result.value;
  const raw = Array.isArray(val.data) ? val.data[0] : "";
  return {
    lamports: val.lamports,
    owner: val.owner,
    executable: Boolean(val.executable),
    data: Buffer.from(raw, "base64"),
  };
}

export function extractMemoPayloadsFromTx(tx) {
  const memos = [];
  const instructions = tx?.transaction?.message?.instructions || [];
  for (const ix of instructions) {
    const pid = ix.programId || ix.program;
    const isMemo =
      pid === MEMO_PROGRAM_ID ||
      pid === MEMO_V1_PROGRAM_ID ||
      ix.program === "spl-memo";
    if (!isMemo) continue;
    if (typeof ix.parsed === "string") {
      memos.push(ix.parsed);
    } else if (typeof ix.data === "string") {
      try {
        memos.push(base58Decode(ix.data).toString("utf8"));
      } catch {
        memos.push(ix.data);
      }
    }
  }
  const logs = tx?.meta?.logMessages || [];
  for (const line of logs) {
    const match = line.match(/^Program log: Memo \(len \d+\): "(.+)"$/);
    if (match) {
      const unescaped = match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      if (!memos.includes(unescaped)) memos.push(unescaped);
    }
  }
  return memos;
}

export function parseArkheProofMemo(raw) {
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object") return null;
    if (obj.schema === "arkhe-proof/v1" || obj.fingerprint || obj.sha256 || obj.blake3) {
      return {
        schema: obj.schema || "arkhe-proof/v1",
        algo: obj.algo || (obj.blake3 ? "BLAKE3" : "SHA-256"),
        fingerprint: obj.fingerprint || obj.blake3 || obj.sha256 || null,
        sha256: obj.sha256 || null,
        blake3: obj.blake3 || null,
        title: obj.title || null,
        category: obj.category || null,
        wallet: obj.wallet || null,
        ts: obj.ts || null,
        splits: Array.isArray(obj.splits) ? obj.splits : null,
        raw: obj,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function extractArkheGuardEvents(tx) {
  const logs = tx?.meta?.logMessages || [];
  const events = [];
  let invokedProgram = false;
  for (const line of logs) {
    if (line.includes(ARKHE_GUARD_PROGRAM_ID)) {
      invokedProgram = true;
    }
    const idx = line.indexOf("ARKHE_GUARD_EVENT:");
    if (idx !== -1) {
      const jsonStr = line.slice(idx + "ARKHE_GUARD_EVENT:".length).trim();
      try {
        events.push(JSON.parse(jsonStr));
      } catch {
        events.push({ raw: jsonStr });
      }
    }
  }
  return { invokedProgram, events };
}

export function getFeePayerFromTx(tx) {
  const keys = tx?.transaction?.message?.accountKeys || [];
  if (!keys.length) return null;
  const first = keys[0];
  return typeof first === "string" ? first : first?.pubkey || null;
}

export function setCorsHeaders(res, network = `solana:${DEVNET_GENESIS_HASH}`) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Idempotency-Key, PAYMENT-SIGNATURE, payment-signature",
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-Arkhe-Network",
  );
  res.setHeader("X-Arkhe-Network", network);
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string" && req.body.length > 0) {
    return JSON.parse(req.body);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
