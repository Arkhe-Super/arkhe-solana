// Real Solana JSON-RPC executor (`RpcVaultExecutor`) connecting `arkhe-guard-vault`
// on Solana Devnet or localnet (`solana-test-validator`) to the x402 interceptor.
// Fails closed against Mainnet genesis hash unless explicitly overridden in a future audited build.
import {
  base58Decode,
  base58Encode,
  ed25519Sign,
  ed25519Verify,
  pubkeyFromBase58,
  SPL_TOKEN_PROGRAM_ID_B58,
  SYSTEM_PROGRAM_ID_B58,
  SYSVAR_INSTRUCTIONS_B58,
  type Ed25519Keypair,
} from "./base58.ts";
import { type Checkpoint } from "./evidence-log.ts";
import {
  encodeExecuteSolIxData,
  encodeExecuteSplIxData,
  mandateIdHex,
  type AssetKind,
  type SolanaMandate,
} from "./mandate.ts";
import {
  deriveCheckpointPda,
  deriveLogKeyPda,
  deriveMandatePda,
  deriveVaultPda,
  deriveVaultSolPda,
} from "./pda.ts";
import {
  assertNotMainnetGenesis,
  buildSignedGuardTransaction,
  DEVNET_RPC,
  type CompiledInstructionInput,
} from "./solana-tx.ts";
import { type VaultExecutionEvent, type VaultExecutor } from "./vault-simulator.ts";

export type RpcCallFn = (method: string, params?: unknown[]) => Promise<unknown>;

export function createSolanaRpcClient(endpoint: string = DEVNET_RPC): RpcCallFn {
  return async (method: string, params: unknown[] = []) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 429 && attempt < 4) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
      const body = (await res.json()) as { result?: unknown; error?: unknown };
      if (body.error) throw new Error(`Solana RPC error: ${JSON.stringify(body.error)}`);
      if (!("result" in body)) throw new Error("Solana RPC missing result");
      return body.result;
    }
    throw new Error("Solana RPC HTTP 429 (retries exhausted)");
  };
}

function u32le(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
}

function borshString(s: string): Buffer {
  const bytes = Buffer.from(s, "utf8");
  return Buffer.concat([u32le(bytes.length), bytes]);
}

function shortvec(n: number): Buffer {
  const bytes: number[] = [];
  let v = n;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    bytes.push(b);
  } while (v);
  return Buffer.from(bytes);
}

/** Single-instruction signed Solana legacy tx (for InitVault, RevokeMandate, SetLogKey). */
export function buildSingleIxTransaction(
  feePayer: Ed25519Keypair,
  recentBlockhash: string,
  ix: CompiledInstructionInput,
): { wireBytes: Buffer; signature: string } {
  const metaMap = new Map<string, { pubkey: string; isSigner: boolean; isWritable: boolean }>();
  const add = (m: { pubkey: string; isSigner: boolean; isWritable: boolean }) => {
    const cur = metaMap.get(m.pubkey);
    if (cur) {
      cur.isSigner = cur.isSigner || m.isSigner;
      cur.isWritable = cur.isWritable || m.isWritable;
    } else {
      metaMap.set(m.pubkey, { ...m });
    }
  };
  add({ pubkey: feePayer.address, isSigner: true, isWritable: true });
  for (const a of ix.accounts) add(a);
  add({ pubkey: ix.programId, isSigner: false, isWritable: false });

  const all = [...metaMap.values()];
  const ws = all.filter((a) => a.isSigner && a.isWritable);
  const rs = all.filter((a) => a.isSigner && !a.isWritable);
  const wn = all.filter((a) => !a.isSigner && a.isWritable);
  const rn = all.filter((a) => !a.isSigner && !a.isWritable);
  ws.sort((a, b) => (a.pubkey === feePayer.address ? -1 : b.pubkey === feePayer.address ? 1 : 0));
  if (ws.length + rs.length !== 1) {
    throw new Error("single-signer transaction requires exactly one signer");
  }
  const ordered = [...ws, ...rs, ...wn, ...rn];
  const indexOf = new Map(ordered.map((a, i) => [a.pubkey, i]));

  const header = Buffer.from([ws.length + rs.length, rs.length, rn.length]);
  const blockhashBytes = base58Decode(recentBlockhash);
  const accIdxs = ix.accounts.map((a) => indexOf.get(a.pubkey)!);
  const compiled = Buffer.concat([
    Buffer.from([indexOf.get(ix.programId)!]),
    shortvec(accIdxs.length),
    Buffer.from(accIdxs),
    shortvec(ix.data.length),
    ix.data,
  ]);
  const messageBytes = Buffer.concat([
    header,
    shortvec(ordered.length),
    ...ordered.map((a) => pubkeyFromBase58(a.pubkey)),
    blockhashBytes,
    shortvec(1),
    compiled,
  ]);
  const sig = ed25519Sign(messageBytes, feePayer.privateKey);
  if (!ed25519Verify(messageBytes, sig, feePayer.publicKeyBytes)) {
    throw new Error("tx signature self-check failed");
  }
  const wireBytes = Buffer.concat([shortvec(1), sig, messageBytes]);
  return { wireBytes, signature: base58Encode(sig) };
}

export function encodeInitVaultIxData(ownerKeyBytes: Uint8Array): Buffer {
  if (ownerKeyBytes.length !== 32) throw new Error("ownerKey must be 32 bytes");
  return Buffer.concat([Buffer.from([0]), Buffer.from(ownerKeyBytes)]);
}

export function encodeRevokeMandateIxData(mandateIdBytes: Uint8Array): Buffer {
  if (mandateIdBytes.length !== 32) throw new Error("mandateId must be 32 bytes");
  return Buffer.concat([Buffer.from([3]), Buffer.from(mandateIdBytes)]);
}

export function encodeSetLogKeyIxData(logId: string, keyBytes: Uint8Array): Buffer {
  if (keyBytes.length !== 32) throw new Error("log key must be 32 bytes");
  return Buffer.concat([Buffer.from([4]), borshString(logId), Buffer.from(keyBytes)]);
}

export function encodeAnchorCheckpointIxData(c: Checkpoint): Buffer {
  return Buffer.concat([
    Buffer.from([5]),
    borshString(c.profile),
    borshString(c.log_id),
    borshString(c.mmr_profile_digest),
    borshString(c.root_hex),
    u32le(c.leaf_count),
    borshString(c.issued_at),
  ]);
}

export interface UnpackedMandateState {
  vaultHex: string;
  mandateIdHex: string;
  spent: bigint;
  callCount: bigint;
  revoked: boolean;
  bump: number;
}

export function unpackMandateState(data: Buffer): UnpackedMandateState {
  if (data.length < 90 || data.subarray(0, 8).toString("ascii") !== "AKGMND01") {
    throw new Error("InvalidDiscriminator: expected AKGMND01");
  }
  return {
    vaultHex: data.subarray(8, 40).toString("hex"),
    mandateIdHex: data.subarray(40, 72).toString("hex"),
    spent: data.readBigUInt64LE(72),
    callCount: data.readBigUInt64LE(80),
    revoked: data[88] !== 0,
    bump: data[89],
  };
}

export function unpackCheckpointState(data: Buffer): Checkpoint {
  if (data.length < 72 || data.subarray(0, 8).toString("ascii") !== "AKGCKP01") {
    throw new Error("InvalidDiscriminator: expected AKGCKP01");
  }
  let offset = 8 + 32 + 32;
  const readStr = () => {
    const len = data.readUInt32LE(offset);
    offset += 4;
    const s = data.subarray(offset, offset + len).toString("utf8");
    offset += len;
    return s;
  };
  const profile = readStr();
  const log_id = readStr();
  const mmr_profile_digest = readStr();
  const root_hex = readStr();
  const leaf_count = data.readUInt32LE(offset);
  offset += 4;
  const issued_at = readStr();
  return { profile, log_id, mmr_profile_digest, root_hex, leaf_count, issued_at };
}

export interface RpcVaultExecutorOptions {
  programId: string;
  ownerAddress: string;
  agentKeypair: Ed25519Keypair;
  rpcEndpoint?: string;
  rpcCall?: RpcCallFn;
  /** Required for SPL/Token-2022 mandates: vault-owned token account holding funds. */
  vaultTokenAccount?: string;
  tokenProgramId?: string;
  splDecimals?: number;
  confirmationTimeoutMs?: number;
}

export class RpcVaultExecutor implements VaultExecutor {
  readonly programId: string;
  readonly ownerAddress: string;
  readonly agentKeypair: Ed25519Keypair;
  readonly vaultPda: ReturnType<typeof deriveVaultPda>;
  readonly vaultSolPda: ReturnType<typeof deriveVaultSolPda>;
  readonly vaultHex: string;
  readonly rpcCall: RpcCallFn;
  private readonly vaultTokenAccount?: string;
  private readonly tokenProgramId: string;
  private readonly splDecimals: number;
  private readonly confirmationTimeoutMs: number;
  private genesisVerified = false;

  constructor(opts: RpcVaultExecutorOptions) {
    this.programId = opts.programId;
    this.ownerAddress = opts.ownerAddress;
    this.agentKeypair = opts.agentKeypair;
    this.vaultPda = deriveVaultPda(opts.programId, pubkeyFromBase58(opts.ownerAddress));
    this.vaultSolPda = deriveVaultSolPda(opts.programId, this.vaultPda.pubkeyBytes);
    this.vaultHex = this.vaultPda.pubkeyHex;
    this.rpcCall = opts.rpcCall ?? createSolanaRpcClient(opts.rpcEndpoint ?? DEVNET_RPC);
    this.vaultTokenAccount = opts.vaultTokenAccount;
    this.tokenProgramId = opts.tokenProgramId ?? SPL_TOKEN_PROGRAM_ID_B58;
    this.splDecimals = opts.splDecimals ?? 6;
    this.confirmationTimeoutMs = opts.confirmationTimeoutMs ?? 30_000;
  }

  async assertSafeCluster(): Promise<string> {
    const genesis = (await this.rpcCall("getGenesisHash", [])) as string;
    assertNotMainnetGenesis(genesis);
    this.genesisVerified = true;
    return genesis;
  }

  private async ensureSafeCluster(): Promise<void> {
    if (!this.genesisVerified) await this.assertSafeCluster();
  }

  private async latestBlockhash(): Promise<string> {
    const res = (await this.rpcCall("getLatestBlockhash", [{ commitment: "confirmed" }])) as {
      value: { blockhash: string };
    };
    return res.value.blockhash;
  }

  private async sendAndConfirm(wireBytes: Buffer): Promise<string> {
    const sig = (await this.rpcCall("sendTransaction", [
      wireBytes.toString("base64"),
      { encoding: "base64", preflightCommitment: "confirmed" },
    ])) as string;

    const deadline = Date.now() + this.confirmationTimeoutMs;
    while (Date.now() <= deadline) {
      const statusRes = (await this.rpcCall("getSignatureStatuses", [
        [sig],
        { searchTransactionHistory: true },
      ])) as { value: Array<{ err: unknown; confirmationStatus?: string } | null> };
      const st = statusRes.value[0];
      if (st) {
        if (st.err) throw new Error(`Solana transaction failed: ${JSON.stringify(st.err)}`);
        if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
          return sig;
        }
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
    throw new Error(`confirmation timeout for ${sig}`);
  }

  private async fetchAccountData(address: string): Promise<Buffer | null> {
    const res = (await this.rpcCall("getAccountInfo", [
      address,
      { encoding: "base64", commitment: "confirmed" },
    ])) as { value: { data: [string, string] } | null };
    if (!res.value) return null;
    return Buffer.from(res.value.data[0], "base64");
  }

  async initVault(ownerKeypair: Ed25519Keypair, ownerSigningPubkeyBytes: Uint8Array): Promise<string> {
    await this.ensureSafeCluster();
    const blockhash = await this.latestBlockhash();
    const ix: CompiledInstructionInput = {
      programId: this.programId,
      accounts: [
        { pubkey: ownerKeypair.address, isSigner: true, isWritable: true },
        { pubkey: this.vaultPda.address, isSigner: false, isWritable: true },
        { pubkey: this.vaultSolPda.address, isSigner: false, isWritable: true },
        { pubkey: SYSTEM_PROGRAM_ID_B58, isSigner: false, isWritable: false },
      ],
      data: encodeInitVaultIxData(ownerSigningPubkeyBytes),
    };
    const tx = buildSingleIxTransaction(ownerKeypair, blockhash, ix);
    return this.sendAndConfirm(tx.wireBytes);
  }

  async revokeMandate(ownerKeypair: Ed25519Keypair, mIdHex: string): Promise<string> {
    await this.ensureSafeCluster();
    const mIdBytes = Buffer.from(mIdHex, "hex");
    const mandatePda = deriveMandatePda(this.programId, this.vaultPda.pubkeyBytes, mIdBytes);
    const blockhash = await this.latestBlockhash();
    const ix: CompiledInstructionInput = {
      programId: this.programId,
      accounts: [
        { pubkey: ownerKeypair.address, isSigner: true, isWritable: true },
        { pubkey: this.vaultPda.address, isSigner: false, isWritable: false },
        { pubkey: mandatePda.address, isSigner: false, isWritable: true },
        { pubkey: SYSTEM_PROGRAM_ID_B58, isSigner: false, isWritable: false },
      ],
      data: encodeRevokeMandateIxData(mIdBytes),
    };
    const tx = buildSingleIxTransaction(ownerKeypair, blockhash, ix);
    return this.sendAndConfirm(tx.wireBytes);
  }

  async setLogKey(
    ownerKeypair: Ed25519Keypair,
    logId: string,
    logPubkeyBytes: Uint8Array,
  ): Promise<string> {
    await this.ensureSafeCluster();
    const logKeyPda = deriveLogKeyPda(this.programId, this.vaultPda.pubkeyBytes, logId);
    const blockhash = await this.latestBlockhash();
    const ix: CompiledInstructionInput = {
      programId: this.programId,
      accounts: [
        { pubkey: ownerKeypair.address, isSigner: true, isWritable: true },
        { pubkey: this.vaultPda.address, isSigner: false, isWritable: false },
        { pubkey: logKeyPda.address, isSigner: false, isWritable: true },
        { pubkey: SYSTEM_PROGRAM_ID_B58, isSigner: false, isWritable: false },
      ],
      data: encodeSetLogKeyIxData(logId, logPubkeyBytes),
    };
    const tx = buildSingleIxTransaction(ownerKeypair, blockhash, ix);
    return this.sendAndConfirm(tx.wireBytes);
  }

  async getMandateState(mIdHex: string): Promise<UnpackedMandateState | null> {
    await this.ensureSafeCluster();
    const pda = deriveMandatePda(
      this.programId,
      this.vaultPda.pubkeyBytes,
      Buffer.from(mIdHex, "hex"),
    );
    const data = await this.fetchAccountData(pda.address);
    return data ? unpackMandateState(data) : null;
  }

  async getSpent(mIdHex: string): Promise<bigint> {
    return (await this.getMandateState(mIdHex))?.spent ?? 0n;
  }

  async isRevoked(mIdHex: string): Promise<boolean> {
    return (await this.getMandateState(mIdHex))?.revoked ?? false;
  }

  async getCheckpoint(logId: string): Promise<Checkpoint | null> {
    await this.ensureSafeCluster();
    const pda = deriveCheckpointPda(this.programId, this.vaultPda.pubkeyBytes, logId);
    const data = await this.fetchAccountData(pda.address);
    return data ? unpackCheckpointState(data) : null;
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
    await this.ensureSafeCluster();
    if (params.callerAgentHex !== this.agentKeypair.publicKeyHex) {
      throw new Error("CallerNotMandatedAgent: signer mismatch");
    }
    const mIdHex = mandateIdHex(params.mandate);
    const mandatePda = deriveMandatePda(
      this.programId,
      this.vaultPda.pubkeyBytes,
      Buffer.from(mIdHex, "hex"),
    );
    const receiverAddress = base58Encode(Buffer.from(params.receiverHex, "hex"));
    const blockhash = await this.latestBlockhash();

    let guardInstruction: CompiledInstructionInput;
    if (params.asset.kind === "sol") {
      guardInstruction = {
        programId: this.programId,
        accounts: [
          { pubkey: this.agentKeypair.address, isSigner: true, isWritable: true },
          { pubkey: this.vaultPda.address, isSigner: false, isWritable: false },
          { pubkey: this.vaultSolPda.address, isSigner: false, isWritable: true },
          { pubkey: mandatePda.address, isSigner: false, isWritable: true },
          { pubkey: receiverAddress, isSigner: false, isWritable: true },
          { pubkey: SYSVAR_INSTRUCTIONS_B58, isSigner: false, isWritable: false },
          { pubkey: SYSTEM_PROGRAM_ID_B58, isSigner: false, isWritable: false },
        ],
        data: encodeExecuteSolIxData(
          params.mandate,
          params.receiverHex,
          params.amount,
          params.paymentMemoHashHex,
        ),
      };
    } else {
      if (!this.vaultTokenAccount) {
        throw new Error("vaultTokenAccount is required for SPL mandates");
      }
      const mintAddress = base58Encode(Buffer.from(params.asset.mintHex, "hex"));
      guardInstruction = {
        programId: this.programId,
        accounts: [
          { pubkey: this.agentKeypair.address, isSigner: true, isWritable: true },
          { pubkey: this.vaultPda.address, isSigner: false, isWritable: false },
          { pubkey: this.vaultTokenAccount, isSigner: false, isWritable: true },
          { pubkey: mintAddress, isSigner: false, isWritable: false },
          { pubkey: receiverAddress, isSigner: false, isWritable: true },
          { pubkey: mandatePda.address, isSigner: false, isWritable: true },
          { pubkey: this.tokenProgramId, isSigner: false, isWritable: false },
          { pubkey: SYSVAR_INSTRUCTIONS_B58, isSigner: false, isWritable: false },
          { pubkey: SYSTEM_PROGRAM_ID_B58, isSigner: false, isWritable: false },
        ],
        data: encodeExecuteSplIxData(
          params.mandate,
          params.receiverHex,
          params.amount,
          this.splDecimals,
          params.paymentMemoHashHex,
        ),
      };
    }

    const tx = buildSignedGuardTransaction({
      feePayer: this.agentKeypair,
      recentBlockhash: blockhash,
      ed25519IxData: params.ed25519IxData,
      guardInstruction,
    });
    const sig = await this.sendAndConfirm(tx.wireBytes);
    const updated = await this.getMandateState(mIdHex);
    return {
      signature: sig,
      asset: params.asset,
      mandateId: mIdHex,
      receiverHex: params.receiverHex,
      amount: params.amount,
      spentTotal: updated?.spent ?? params.amount,
      callCount: Number(updated?.callCount ?? 1n),
      paymentMemoHashHex: params.paymentMemoHashHex,
    };
  }

  async anchorCheckpoint(params: {
    ed25519IxData: Buffer;
    checkpoint: Checkpoint;
  }): Promise<string> {
    await this.ensureSafeCluster();
    const logKeyPda = deriveLogKeyPda(
      this.programId,
      this.vaultPda.pubkeyBytes,
      params.checkpoint.log_id,
    );
    const checkpointPda = deriveCheckpointPda(
      this.programId,
      this.vaultPda.pubkeyBytes,
      params.checkpoint.log_id,
    );
    const blockhash = await this.latestBlockhash();
    const tx = buildSignedGuardTransaction({
      feePayer: this.agentKeypair,
      recentBlockhash: blockhash,
      ed25519IxData: params.ed25519IxData,
      guardInstruction: {
        programId: this.programId,
        accounts: [
          { pubkey: this.agentKeypair.address, isSigner: true, isWritable: true },
          { pubkey: this.vaultPda.address, isSigner: false, isWritable: false },
          { pubkey: logKeyPda.address, isSigner: false, isWritable: false },
          { pubkey: checkpointPda.address, isSigner: false, isWritable: true },
          { pubkey: SYSVAR_INSTRUCTIONS_B58, isSigner: false, isWritable: false },
          { pubkey: SYSTEM_PROGRAM_ID_B58, isSigner: false, isWritable: false },
        ],
        data: encodeAnchorCheckpointIxData(params.checkpoint),
      },
    });
    return this.sendAndConfirm(tx.wireBytes);
  }
}
