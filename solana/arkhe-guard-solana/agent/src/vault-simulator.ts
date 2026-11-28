// Deterministic local Solana Vault simulator mirroring `programs/arkhe-guard-vault/src/processor.rs`.
// Validates inline Ed25519 precompile instruction format + real Ed25519 signatures, PDA/asset rules,
// per-call & cumulative caps, time window, kill-switch revocation, and monotonic MMR checkpoints.
import { createHash } from "node:crypto";
import {
  base58Encode,
  buildEd25519InstructionData,
  ed25519Verify,
  parseEd25519Inline,
  pubkeyFromHex,
} from "./base58.ts";
import {
  CHECKPOINT_PROFILE,
  MMR_PROFILE_DIGEST_HEX,
  checkpointPayload,
  type Checkpoint,
} from "./evidence-log.ts";
import {
  assetsEqual,
  mandateIdHex,
  mandatePayload,
  MANDATE_PROFILE,
  MAX_RECEIVERS,
  type AssetKind,
  type SolanaMandate,
} from "./mandate.ts";

export interface VaultExecutionEvent {
  signature: string;
  asset: AssetKind;
  mandateId: string;
  receiverHex: string;
  amount: bigint;
  spentTotal: bigint;
  callCount: number;
  paymentMemoHashHex: string;
}

export interface VaultExecutor {
  readonly vaultHex: string;
  execute(params: {
    callerAgentHex: string;
    ed25519IxData: Buffer;
    mandate: SolanaMandate;
    asset: AssetKind;
    receiverHex: string;
    amount: bigint;
    paymentMemoHashHex: string;
    nowUnix: bigint;
  }): Promise<VaultExecutionEvent>;
  getSpent(mandateId: string): Promise<bigint>;
  isRevoked(mandateId: string): Promise<boolean>;
  anchorCheckpoint(params: {
    ed25519IxData: Buffer;
    checkpoint: Checkpoint;
  }): Promise<string>;
  getCheckpoint(logId: string): Promise<Checkpoint | null>;
}

export class LocalSolanaVault implements VaultExecutor {
  readonly vaultHex: string;
  readonly ownerHex: string;
  readonly ownerKeyBytes: Buffer;
  private solBalance = 0n;
  private splBalances = new Map<string, bigint>();
  private spent = new Map<string, bigint>();
  private callCounts = new Map<string, number>();
  private revoked = new Set<string>();
  private logKeys = new Map<string, Buffer>();
  private checkpoints = new Map<string, Checkpoint>();
  private executions = new Map<string, VaultExecutionEvent>();
  private txSeq = 0;

  constructor(ownerHex: string, ownerKeyBytes: Uint8Array, vaultHex: string) {
    this.ownerHex = ownerHex;
    this.ownerKeyBytes = Buffer.from(ownerKeyBytes);
    this.vaultHex = vaultHex;
  }

  fundSol(lamports: bigint): void {
    this.solBalance += lamports;
  }

  fundSpl(mintHex: string, amount: bigint): void {
    this.splBalances.set(mintHex, (this.splBalances.get(mintHex) ?? 0n) + amount);
  }

  getSolBalance(): bigint {
    return this.solBalance;
  }

  getSplBalance(mintHex: string): bigint {
    return this.splBalances.get(mintHex) ?? 0n;
  }

  getExecution(txSignature: string): VaultExecutionEvent | undefined {
    return this.executions.get(txSignature);
  }

  revokeMandate(callerHex: string, mIdHex: string): void {
    if (callerHex !== this.ownerHex) throw new Error("OnlyOwner");
    this.revoked.add(mIdHex);
  }

  setLogKey(callerHex: string, logId: string, logPubkeyBytes: Uint8Array): void {
    if (callerHex !== this.ownerHex) throw new Error("OnlyOwner");
    if (!logId || logId.length > 64) throw new Error("InvalidLogId");
    this.logKeys.set(logId, Buffer.from(logPubkeyBytes));
  }

  async getSpent(mIdHex: string): Promise<bigint> {
    return this.spent.get(mIdHex) ?? 0n;
  }

  async isRevoked(mIdHex: string): Promise<boolean> {
    return this.revoked.has(mIdHex);
  }

  async getCheckpoint(logId: string): Promise<Checkpoint | null> {
    return this.checkpoints.get(logId) ?? null;
  }

  private nextSignature(tag: string, material: Buffer): string {
    this.txSeq += 1;
    const h1 = createHash("sha256").update(tag).update(String(this.txSeq)).update(material).digest();
    const h2 = createHash("sha256").update(h1).digest();
    return base58Encode(Buffer.concat([h1, h2]));
  }

  async execute(params: {
    callerAgentHex: string;
    ed25519IxData: Buffer;
    mandate: SolanaMandate;
    asset: AssetKind;
    receiverHex: string;
    amount: bigint;
    paymentMemoHashHex: string;
    nowUnix: bigint;
  }): Promise<VaultExecutionEvent> {
    const {
      callerAgentHex,
      ed25519IxData,
      mandate,
      asset,
      receiverHex,
      amount,
      paymentMemoHashHex,
      nowUnix,
    } = params;

    // 1. Validate Ed25519 precompile inline instruction + real cryptographic signature
    const parsed = parseEd25519Inline(ed25519IxData);
    const expectedPayload = mandatePayload(mandate);
    if (!parsed.publicKey.equals(this.ownerKeyBytes) || !parsed.message.equals(expectedPayload)) {
      throw new Error("MandateSignatureMismatch");
    }
    if (!ed25519Verify(parsed.message, parsed.signature, parsed.publicKey)) {
      throw new Error("MandateSignatureMismatch");
    }

    // 2. Enforce every mandate rule on-chain
    if (mandate.profile !== MANDATE_PROFILE) throw new Error("UnsupportedMandateProfile");
    if (mandate.vaultHex !== this.vaultHex) throw new Error("MandateWrongVault");
    if (mandate.agentHex !== callerAgentHex) throw new Error("CallerNotMandatedAgent");
    if (!assetsEqual(mandate.asset, asset)) throw new Error("AssetMismatch");

    const mId = mandateIdHex(mandate);
    if (this.revoked.has(mId)) throw new Error("MandateRevoked");
    if (nowUnix < mandate.notBeforeUnix || nowUnix >= mandate.expiresAtUnix) {
      throw new Error("MandateNotActive");
    }
    if (
      mandate.allowedReceiversHex.length === 0 ||
      mandate.allowedReceiversHex.length > MAX_RECEIVERS
    ) {
      throw new Error("MandateReceiverListInvalid");
    }
    if (!mandate.allowedReceiversHex.includes(receiverHex)) {
      throw new Error("ReceiverNotAllowed");
    }
    if (amount <= 0n || amount > mandate.maxPerCall) {
      throw new Error("AmountExceedsPerCall");
    }
    const prevSpent = this.spent.get(mId) ?? 0n;
    const nextSpent = prevSpent + amount;
    if (nextSpent > mandate.maxTotal) {
      throw new Error("BudgetExhausted");
    }

    // 3. Check balance and debit
    if (asset.kind === "sol") {
      if (this.solBalance < amount) throw new Error("InsufficientVaultBalance");
      this.solBalance -= amount;
    } else {
      const bal = this.splBalances.get(asset.mintHex) ?? 0n;
      if (bal < amount) throw new Error("InsufficientVaultBalance");
      this.splBalances.set(asset.mintHex, bal - amount);
    }

    const nextCalls = (this.callCounts.get(mId) ?? 0) + 1;
    this.spent.set(mId, nextSpent);
    this.callCounts.set(mId, nextCalls);

    const signature = this.nextSignature(
      "exec",
      Buffer.concat([pubkeyFromHex(mId), pubkeyFromHex(paymentMemoHashHex)]),
    );
    const event: VaultExecutionEvent = {
      signature,
      asset,
      mandateId: mId,
      receiverHex,
      amount,
      spentTotal: nextSpent,
      callCount: nextCalls,
      paymentMemoHashHex,
    };
    this.executions.set(signature, event);
    return event;
  }

  async anchorCheckpoint(params: {
    ed25519IxData: Buffer;
    checkpoint: Checkpoint;
  }): Promise<string> {
    const { ed25519IxData, checkpoint: c } = params;
    if (c.profile !== CHECKPOINT_PROFILE) throw new Error("UnsupportedCheckpointProfile");
    if (c.mmr_profile_digest !== MMR_PROFILE_DIGEST_HEX) throw new Error("UnsupportedMmrProfile");
    if (!/^[0-9a-f]{64}$/.test(c.root_hex)) throw new Error("InvalidRootHex");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(c.issued_at)) {
      throw new Error("InvalidTimestamp");
    }
    if (c.leaf_count < 1) throw new Error("EmptyLog");

    const trustedLogKey = this.logKeys.get(c.log_id);
    if (!trustedLogKey) throw new Error("UnknownLog");

    const parsed = parseEd25519Inline(ed25519IxData);
    const expectedPayload = checkpointPayload(c);
    if (!parsed.publicKey.equals(trustedLogKey) || !parsed.message.equals(expectedPayload)) {
      throw new Error("CheckpointSignatureMismatch");
    }
    if (!ed25519Verify(parsed.message, parsed.signature, parsed.publicKey)) {
      throw new Error("CheckpointSignatureMismatch");
    }

    const prev = this.checkpoints.get(c.log_id);
    if (prev) {
      if (c.leaf_count <= prev.leaf_count) throw new Error("CheckpointDoesNotAdvanceCount");
      if (c.issued_at <= prev.issued_at) throw new Error("CheckpointDoesNotAdvanceTime");
    }
    this.checkpoints.set(c.log_id, c);
    return this.nextSignature("ckp", expectedPayload);
  }
}

export function buildCheckpointEd25519IxData(
  checkpoint: Checkpoint,
  logPubkeyBytes: Uint8Array,
  signatureHex: string,
): Buffer {
  return buildEd25519InstructionData(
    logPubkeyBytes,
    Buffer.from(signatureHex, "hex"),
    checkpointPayload(checkpoint),
  );
}
