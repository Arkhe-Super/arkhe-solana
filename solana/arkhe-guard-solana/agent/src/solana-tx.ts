// Solana legacy transaction wire builder for `[Ed25519PrecompileIx, ArkheGuardVaultIx]`
// with explicit Devnet genesis allowlist (refuses accidental Mainnet broadcast).
import {
  base58Decode,
  base58Encode,
  ed25519Sign,
  ed25519Verify,
  ED25519_PROGRAM_ID_B58,
  pubkeyFromBase58,
  type Ed25519Keypair,
} from "./base58.ts";

export const DEVNET_RPC = "https://api.devnet.solana.com";
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

export interface TxAccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface CompiledInstructionInput {
  programId: string;
  accounts: TxAccountMeta[];
  data: Buffer;
}

function shortvec(n: number): Buffer {
  if (!Number.isSafeInteger(n) || n < 0 || n > 65535) throw new Error("invalid shortvec length");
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

/**
 * Compiles and signs a single-signer Solana legacy transaction combining:
 *   ix[0]: Ed25519SigVerify precompile (owner mandate or log checkpoint signature)
 *   ix[1]: `arkhe-guard-vault` instruction (ExecuteSol / ExecuteSpl / AnchorCheckpoint)
 */
export function buildSignedGuardTransaction(params: {
  feePayer: Ed25519Keypair;
  recentBlockhash: string;
  ed25519IxData: Buffer;
  guardInstruction: CompiledInstructionInput;
}): { wireBytes: Buffer; messageBytes: Buffer; signature: string } {
  const { feePayer, recentBlockhash, ed25519IxData, guardInstruction } = params;
  const instructions: CompiledInstructionInput[] = [
    { programId: ED25519_PROGRAM_ID_B58, accounts: [], data: ed25519IxData },
    guardInstruction,
  ];

  // Merge unique accounts, preserving Solana canonical ordering:
  // writable signers -> readonly signers -> writable non-signers -> readonly non-signers.
  const metaMap = new Map<string, TxAccountMeta>();
  const addMeta = (m: TxAccountMeta) => {
    const existing = metaMap.get(m.pubkey);
    if (existing) {
      existing.isSigner = existing.isSigner || m.isSigner;
      existing.isWritable = existing.isWritable || m.isWritable;
    } else {
      metaMap.set(m.pubkey, { ...m });
    }
  };
  addMeta({ pubkey: feePayer.address, isSigner: true, isWritable: true });
  for (const ix of instructions) {
    for (const acc of ix.accounts) addMeta(acc);
    addMeta({ pubkey: ix.programId, isSigner: false, isWritable: false });
  }

  const all = [...metaMap.values()];
  const writableSigners = all.filter((a) => a.isSigner && a.isWritable);
  const readonlySigners = all.filter((a) => a.isSigner && !a.isWritable);
  const writableNonSigners = all.filter((a) => !a.isSigner && a.isWritable);
  const readonlyNonSigners = all.filter((a) => !a.isSigner && !a.isWritable);

  // Fee payer must be account index 0.
  writableSigners.sort((a, b) =>
    a.pubkey === feePayer.address ? -1 : b.pubkey === feePayer.address ? 1 : a.pubkey.localeCompare(b.pubkey),
  );
  if (writableSigners.length + readonlySigners.length !== 1) {
    throw new Error("single-signer transaction builder requires exactly 1 signer (feePayer)");
  }

  const ordered = [
    ...writableSigners,
    ...readonlySigners,
    ...writableNonSigners,
    ...readonlyNonSigners,
  ];
  const indexOf = new Map(ordered.map((a, idx) => [a.pubkey, idx]));

  const header = Buffer.from([
    writableSigners.length + readonlySigners.length,
    readonlySigners.length,
    readonlyNonSigners.length,
  ]);
  const keyBuffers = ordered.map((a) => pubkeyFromBase58(a.pubkey));
  const blockhashBytes = base58Decode(recentBlockhash);
  if (blockhashBytes.length !== 32) throw new Error("invalid recentBlockhash");

  const compiledIxs = instructions.map((ix) => {
    const progIdx = indexOf.get(ix.programId)!;
    const accIdxs = ix.accounts.map((a) => indexOf.get(a.pubkey)!);
    return Buffer.concat([
      Buffer.from([progIdx]),
      shortvec(accIdxs.length),
      Buffer.from(accIdxs),
      shortvec(ix.data.length),
      ix.data,
    ]);
  });

  const messageBytes = Buffer.concat([
    header,
    shortvec(ordered.length),
    ...keyBuffers,
    blockhashBytes,
    shortvec(compiledIxs.length),
    ...compiledIxs,
  ]);

  const sig = ed25519Sign(messageBytes, feePayer.privateKey);
  if (!ed25519Verify(messageBytes, sig, feePayer.publicKeyBytes)) {
    throw new Error("Ed25519 transaction self-check failed");
  }
  const wireBytes = Buffer.concat([shortvec(1), sig, messageBytes]);
  if (wireBytes.length > 1232) {
    throw new Error(`Solana legacy packet budget exceeded (${wireBytes.length} > 1232 bytes)`);
  }
  return { wireBytes, messageBytes, signature: base58Encode(sig) };
}

/** Fails closed if an RPC endpoint reports Mainnet genesis hash. */
export function assertNotMainnetGenesis(genesisHash: string): void {
  if (genesisHash === MAINNET_GENESIS_HASH) {
    throw new Error("REFUSED: mainnet genesis hash blocked by fail-closed devnet/localnet guard");
  }
}

export {
  createSolanaRpcClient,
  RpcVaultExecutor,
  unpackCheckpointState,
  unpackMandateState,
  type RpcCallFn,
  type RpcVaultExecutorOptions,
  type UnpackedMandateState,
} from "./rpc-vault-executor.ts";
