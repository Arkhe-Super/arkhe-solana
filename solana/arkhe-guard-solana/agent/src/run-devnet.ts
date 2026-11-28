// Live Solana Devnet / Localnet end-to-end verification script for `arkhe-guard-vault`.
// Exercises real on-chain `InitVault`, SOL funding, `ExecuteSol` (legitimate payment),
// prompt-injection refusal ON-CHAIN (`ReceiverNotAllowed`), `SetLogKey`, `AnchorCheckpoint`,
// `RevokeMandate` (kill switch), and offline Arkhe WASM MMR verification!
//
// Usage:
//   PROGRAM_ID=<deployed_program_id> RPC_URL=http://127.0.0.1:8899 node src/run-devnet.ts
//   PROGRAM_ID=<deployed_program_id> RPC_URL=https://api.devnet.solana.com OWNER_SEED_HEX=<64hex> node src/run-devnet.ts
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  base58Encode,
  keypairFromSeedHex,
  pubkeyFromBase58,
  SYSTEM_PROGRAM_ID_B58,
} from "./base58.ts";
import { EvidenceLog } from "./evidence-log.ts";
import {
  buildMandateEd25519IxData,
  MANDATE_PROFILE,
  mandateIdHex,
  signMandate,
  type SolanaMandate,
} from "./mandate.ts";
import {
  buildSingleIxTransaction,
  createSolanaRpcClient,
  RpcVaultExecutor,
} from "./rpc-vault-executor.ts";
import { DEVNET_RPC } from "./solana-tx.ts";
import { buildCheckpointEd25519IxData } from "./vault-simulator.ts";

async function transferSol(
  rpcCall: ReturnType<typeof createSolanaRpcClient>,
  from: ReturnType<typeof keypairFromSeedHex>,
  toAddress: string,
  lamports: bigint,
): Promise<string> {
  const bh = (await rpcCall("getLatestBlockhash", [{ commitment: "confirmed" }])) as {
    value: { blockhash: string };
  };
  const data = Buffer.alloc(12);
  data.writeUInt32LE(2, 0); // SystemInstruction::Transfer
  data.writeBigUInt64LE(lamports, 4);
  const tx = buildSingleIxTransaction(from, bh.value.blockhash, {
    programId: SYSTEM_PROGRAM_ID_B58,
    accounts: [
      { pubkey: from.address, isSigner: true, isWritable: true },
      { pubkey: toAddress, isSigner: false, isWritable: true },
    ],
    data,
  });
  const sig = (await rpcCall("sendTransaction", [
    tx.wireBytes.toString("base64"),
    { encoding: "base64", preflightCommitment: "confirmed" },
  ])) as string;
  for (let i = 0; i < 60; i++) {
    const st = (await rpcCall("getSignatureStatuses", [[sig], { searchTransactionHistory: true }])) as {
      value: Array<{ err: unknown; confirmationStatus?: string } | null>;
    };
    const item = st.value[0];
    if (item?.err) throw new Error(`transferSol failed: ${JSON.stringify(item.err)}`);
    if (item?.confirmationStatus === "confirmed" || item?.confirmationStatus === "finalized") {
      return sig;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`transferSol confirmation timeout: ${sig}`);
}

async function airdropIfNeeded(
  rpcCall: ReturnType<typeof createSolanaRpcClient>,
  address: string,
  minLamports: bigint,
): Promise<void> {
  const balRes = (await rpcCall("getBalance", [address, { commitment: "confirmed" }])) as {
    value: number;
  };
  if (BigInt(balRes.value) >= minLamports) return;
  const sig = (await rpcCall("requestAirdrop", [address, Number(minLamports)])) as string;
  for (let i = 0; i < 60; i++) {
    const st = (await rpcCall("getSignatureStatuses", [[sig], { searchTransactionHistory: true }])) as {
      value: Array<{ err: unknown; confirmationStatus?: string } | null>;
    };
    const item = st.value[0];
    if (item?.err) throw new Error(`airdrop failed: ${JSON.stringify(item.err)}`);
    if (item?.confirmationStatus === "confirmed" || item?.confirmationStatus === "finalized") {
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("airdrop confirmation timeout");
}

async function main() {
  const programId = process.env.PROGRAM_ID ?? process.argv[2];
  if (!programId) throw new Error("PROGRAM_ID env var or argv[2] is required");
  pubkeyFromBase58(programId);

  const rpcUrl = process.env.RPC_URL ?? process.argv[3] ?? DEVNET_RPC;
  const rpcCall = createSolanaRpcClient(rpcUrl);

  const keypairFile = process.env.OWNER_KEYPAIR_FILE ?? process.argv[4];
  let ownerSeedHex = process.env.OWNER_SEED_HEX;
  if (!ownerSeedHex && keypairFile) {
    const arr = JSON.parse(readFileSync(keypairFile, "utf8")) as number[];
    if (!Array.isArray(arr) || arr.length < 32) {
      throw new Error("invalid Solana keypair JSON file");
    }
    ownerSeedHex = Buffer.from(arr.slice(0, 32)).toString("hex");
  }
  const ownerKp = keypairFromSeedHex(ownerSeedHex ?? randomBytes(32).toString("hex"));
  const agentKp = keypairFromSeedHex(
    process.env.AGENT_SEED_HEX ?? randomBytes(32).toString("hex"),
  );
  const logKp = keypairFromSeedHex(randomBytes(32).toString("hex"));
  const allowedReceiverKp = keypairFromSeedHex(randomBytes(32).toString("hex"));
  const attackerReceiverKp = keypairFromSeedHex(randomBytes(32).toString("hex"));

  const executor = new RpcVaultExecutor({
    programId,
    ownerAddress: ownerKp.address,
    agentKeypair: agentKp,
    rpcCall,
  });

  const genesis = await executor.assertSafeCluster();
  console.log("Cluster RPC:", rpcUrl, "| genesis:", genesis);
  console.log("Program ID:", programId);
  console.log("Owner:", ownerKp.address);
  console.log("Agent:", agentKp.address);
  console.log("Vault PDA:", executor.vaultPda.address);
  console.log("Vault SOL PDA:", executor.vaultSolPda.address);

  // Fund owner and agent (on localnet via airdrop, or from pre-funded owner on Devnet)
  const skipAirdrop = process.env.SKIP_AIRDROP === "1" || Boolean(keypairFile);
  if (!skipAirdrop) {
    await airdropIfNeeded(rpcCall, ownerKp.address, 200_000_000n);
    await airdropIfNeeded(rpcCall, agentKp.address, 100_000_000n);
  } else {
    const agentBal = (await rpcCall("getBalance", [agentKp.address, { commitment: "confirmed" }])) as {
      value: number;
    };
    if (BigInt(agentBal.value) < 20_000_000n) {
      await transferSol(rpcCall, ownerKp, agentKp.address, 30_000_000n);
    }
  }

  // 1. Initialize Vault PDA (if not already initialized)
  const existingVault = (await rpcCall("getAccountInfo", [
    executor.vaultPda.address,
    { encoding: "base64", commitment: "confirmed" },
  ])) as { value: unknown };
  if (!existingVault.value) {
    const initSig = await executor.initVault(ownerKp, ownerKp.publicKeyBytes);
    console.log("[1] InitVault confirmed:", initSig);
  } else {
    console.log("[1] InitVault already exists on-chain");
  }

  // 2. Fund vault_sol PDA with 0.05 SOL
  const fundSig = await transferSol(rpcCall, ownerKp, executor.vaultSolPda.address, 50_000_000n);
  console.log("[2] Funded vault_sol PDA (0.05 SOL):", fundSig);

  // 3. Owner signs a strict SOL mandate offline
  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const mandate: SolanaMandate = {
    profile: MANDATE_PROFILE,
    vaultHex: executor.vaultHex,
    agentHex: agentKp.publicKeyHex,
    asset: { kind: "sol" },
    allowedReceiversHex: [allowedReceiverKp.publicKeyHex],
    maxTotal: 20_000_000n,    // 0.02 SOL
    maxPerCall: 10_000_000n,  // 0.01 SOL
    notBeforeUnix: nowSec - 60n,
    expiresAtUnix: nowSec + 3600n,
    nonce: nowSec,
    policyId: "solana-live-e2e-v1",
  };
  const mIdHex = mandateIdHex(mandate);
  const sigBytes = signMandate(mandate, ownerKp.privateKey);
  const edIxData = buildMandateEd25519IxData(mandate, ownerKp.publicKeyBytes, sigBytes);
  const memoHash = "77".repeat(32);

  // 4. Legitimate payment (0.005 SOL) -> succeeds ON-CHAIN!
  const execEv = await executor.execute({
    callerAgentHex: agentKp.publicKeyHex,
    ed25519IxData: edIxData,
    mandate,
    asset: { kind: "sol" },
    receiverHex: allowedReceiverKp.publicKeyHex,
    amount: 5_000_000n,
    paymentMemoHashHex: memoHash,
    nowUnix: nowSec,
  });
  console.log("[3] Legitimate ExecuteSol confirmed:", execEv.signature, "| spent:", execEv.spentTotal.toString());

  // 5. Prompt-injected attacker payment -> MUST FAIL ON-CHAIN (custom error 0xA010 = ReceiverNotAllowed)
  let injectionRejected = false;
  try {
    await executor.execute({
      callerAgentHex: agentKp.publicKeyHex,
      ed25519IxData: edIxData,
      mandate,
      asset: { kind: "sol" },
      receiverHex: attackerReceiverKp.publicKeyHex,
      amount: 1_000_000n,
      paymentMemoHashHex: "ee".repeat(32),
      nowUnix: nowSec,
    });
  } catch (err) {
    injectionRejected = true;
    console.log("[4] Prompt injection REFUSED ON-CHAIN as expected:", (err as Error).message);
  }
  if (!injectionRejected) throw new Error("FAIL: attacker payment was not rejected on-chain!");

  // 6. SetLogKey + AnchorCheckpoint + Offline Arkhe WASM verification
  const logId = `arkhe-live-${Number(nowSec)}`;
  const logKeySig = await executor.setLogKey(ownerKp, logId, logKp.publicKeyBytes);
  console.log("[5] SetLogKey confirmed:", logKeySig);

  const log = new EvidenceLog();
  log.append({
    at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    kind: "executed",
    trigger_digest: "11".repeat(32),
    payment_memo_hash: memoHash,
    mandate_id: mIdHex,
    asset: "SOL",
    receiver: allowedReceiverKp.address,
    amount: "5000000",
    reason: null,
    tx_signature: execEv.signature,
  });
  log.append({
    at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    kind: "refused_onchain",
    trigger_digest: "ee".repeat(32),
    payment_memo_hash: "ee".repeat(32),
    mandate_id: mIdHex,
    asset: "SOL",
    receiver: attackerReceiverKp.address,
    amount: "1000000",
    reason: "ReceiverNotAllowed",
    tx_signature: null,
  });

  const issuedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const { checkpoint, signatureHex } = log.checkpoint(logId, logKp.privateKey, issuedAt);
  const ckpSig = await executor.anchorCheckpoint({
    ed25519IxData: buildCheckpointEd25519IxData(checkpoint, logKp.publicKeyBytes, signatureHex),
    checkpoint,
  });
  console.log("[6] AnchorCheckpoint confirmed:", ckpSig);

  const onChainCkp = await executor.getCheckpoint(logId);
  if (!onChainCkp || onChainCkp.root_hex !== checkpoint.root_hex) {
    throw new Error("on-chain checkpoint readback mismatch");
  }
  const wasmVerdict = log.verifyRecordOffline(0, onChainCkp, signatureHex, logKp.publicKeyBytes);
  console.log("[7] Offline Arkhe WASM verification against ON-CHAIN CheckpointState PDA:", wasmVerdict);
  if (!wasmVerdict.verified) throw new Error("WASM offline verification failed");

  // 7. Owner kill switch RevokeMandate -> subsequent call fails ON-CHAIN (0xA00D = MandateRevoked)
  const revokeSig = await executor.revokeMandate(ownerKp, mIdHex);
  console.log("[8] RevokeMandate confirmed:", revokeSig, "| isRevoked:", await executor.isRevoked(mIdHex));
  let postRevokeRejected = false;
  try {
    await executor.execute({
      callerAgentHex: agentKp.publicKeyHex,
      ed25519IxData: edIxData,
      mandate,
      asset: { kind: "sol" },
      receiverHex: allowedReceiverKp.publicKeyHex,
      amount: 1_000_000n,
      paymentMemoHashHex: "88".repeat(32),
      nowUnix: nowSec,
    });
  } catch (err) {
    postRevokeRejected = true;
    console.log("[9] Post-revocation payment REFUSED ON-CHAIN:", (err as Error).message);
  }
  if (!postRevokeRejected) throw new Error("FAIL: post-revocation payment succeeded!");
  console.log("\nALL LIVE ON-CHAIN CHECKS PASSED! Owner pubkey:", base58Encode(ownerKp.publicKeyBytes));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
