import { test } from "node:test";
import assert from "node:assert/strict";
import { base58Encode, keypairFromSeedHex } from "../src/base58.ts";
import { EvidenceLog } from "../src/evidence-log.ts";
import {
  MANDATE_PROFILE,
  mandateIdHex,
  signMandate,
  type SolanaMandate,
} from "../src/mandate.ts";
import {
  deriveCheckpointPda,
  deriveLogKeyPda,
  deriveMandatePda,
  deriveVaultPda,
  deriveVaultSolPda,
  isOnEd25519Curve,
} from "../src/pda.ts";
import {
  DEVNET_GENESIS_HASH,
  MAINNET_GENESIS_HASH,
  RpcVaultExecutor,
} from "../src/solana-tx.ts";
import { buildCheckpointEd25519IxData } from "../src/vault-simulator.ts";

test("PDA derivation always lands off Ed25519 curve and is deterministic across all 5 vault accounts", () => {
  const programId = base58Encode(Buffer.alloc(32, 0xa1));
  const owner = Buffer.alloc(32, 0x10);
  const vault = deriveVaultPda(programId, owner);
  const vaultSol = deriveVaultSolPda(programId, vault.pubkeyBytes);
  const mandate = deriveMandatePda(programId, vault.pubkeyBytes, Buffer.alloc(32, 0x77));
  const logKey = deriveLogKeyPda(programId, vault.pubkeyBytes, "arkhe-guard-solana-x402");
  const checkpoint = deriveCheckpointPda(programId, vault.pubkeyBytes, "arkhe-guard-solana-x402");

  for (const pda of [vault, vaultSol, mandate, logKey, checkpoint]) {
    assert.equal(pda.pubkeyBytes.length, 32);
    assert.equal(isOnEd25519Curve(pda.pubkeyBytes), false);
    assert.ok(pda.bump >= 0 && pda.bump <= 255);
  }
  assert.notEqual(vault.address, vaultSol.address);
  assert.notEqual(logKey.address, checkpoint.address);
});

test("RpcVaultExecutor rejects Mainnet genesis hash before sending any transaction", async () => {
  const ownerKp = keypairFromSeedHex("11".repeat(32));
  const agentKp = keypairFromSeedHex("22".repeat(32));
  const programId = base58Encode(Buffer.alloc(32, 0xa1));
  const calls: string[] = [];

  const exec = new RpcVaultExecutor({
    programId,
    ownerAddress: ownerKp.address,
    agentKeypair: agentKp,
    rpcCall: async (method) => {
      calls.push(method);
      if (method === "getGenesisHash") return MAINNET_GENESIS_HASH;
      throw new Error(`unexpected RPC call: ${method}`);
    },
  });

  await assert.rejects(
    exec.initVault(ownerKp, ownerKp.publicKeyBytes),
    /mainnet genesis hash blocked/,
  );
  assert.deepEqual(calls, ["getGenesisHash"]);
});

test("RpcVaultExecutor builds and confirms InitVault, ExecuteSol, RevokeMandate, SetLogKey, and AnchorCheckpoint over JSON-RPC", async () => {
  const ownerKp = keypairFromSeedHex("11".repeat(32));
  const agentKp = keypairFromSeedHex("22".repeat(32));
  const logKp = keypairFromSeedHex("55".repeat(32));
  const receiverKp = keypairFromSeedHex("33".repeat(32));
  const programId = base58Encode(Buffer.alloc(32, 0xa1));
  const blockhash = base58Encode(Buffer.alloc(32, 0x07));

  const sentTxs: Buffer[] = [];
  const accountStore = new Map<string, Buffer>();

  const exec = new RpcVaultExecutor({
    programId,
    ownerAddress: ownerKp.address,
    agentKeypair: agentKp,
    rpcCall: async (method, params = []) => {
      if (method === "getGenesisHash") return DEVNET_GENESIS_HASH;
      if (method === "getLatestBlockhash") return { value: { blockhash } };
      if (method === "sendTransaction") {
        const wire = Buffer.from(params[0] as string, "base64");
        assert.ok(wire.length <= 1232, "wire exceeds Solana legacy packet limit");
        sentTxs.push(wire);
        return base58Encode(wire.subarray(1, 65));
      }
      if (method === "getSignatureStatuses") {
        return { value: [{ err: null, confirmationStatus: "confirmed" }] };
      }
      if (method === "getAccountInfo") {
        const buf = accountStore.get(params[0] as string);
        return { value: buf ? { data: [buf.toString("base64"), "base64"] } : null };
      }
      throw new Error(`unexpected RPC method: ${method}`);
    },
  });

  const initSig = await exec.initVault(ownerKp, ownerKp.publicKeyBytes);
  assert.ok(initSig.length > 40);

  const mandate: SolanaMandate = {
    profile: MANDATE_PROFILE,
    vaultHex: exec.vaultHex,
    agentHex: agentKp.publicKeyHex,
    asset: { kind: "sol" },
    allowedReceiversHex: [receiverKp.publicKeyHex],
    maxTotal: 1_000_000n,
    maxPerCall: 500_000n,
    notBeforeUnix: 1_760_000_000n,
    expiresAtUnix: 1_760_086_400n,
    nonce: 1n,
    policyId: "rpc-sol-test",
  };
  const mIdHex = mandateIdHex(mandate);
  const sigBytes = signMandate(mandate, ownerKp.privateKey);
  const { buildMandateEd25519IxData } = await import("../src/mandate.ts");
  const edIx = buildMandateEd25519IxData(mandate, ownerKp.publicKeyBytes, sigBytes);

  // Seed MandateState account readback after execution
  const mandatePda = deriveMandatePda(programId, exec.vaultPda.pubkeyBytes, Buffer.from(mIdHex, "hex"));
  const stateBuf = Buffer.alloc(90);
  stateBuf.write("AKGMND01", 0, "ascii");
  Buffer.from(exec.vaultHex, "hex").copy(stateBuf, 8);
  Buffer.from(mIdHex, "hex").copy(stateBuf, 40);
  stateBuf.writeBigUInt64LE(250_000n, 72);
  stateBuf.writeBigUInt64LE(1n, 80);
  stateBuf[88] = 0;
  stateBuf[89] = mandatePda.bump;
  accountStore.set(mandatePda.address, stateBuf);

  const ev = await exec.execute({
    callerAgentHex: agentKp.publicKeyHex,
    ed25519IxData: edIx,
    mandate,
    asset: { kind: "sol" },
    receiverHex: receiverKp.publicKeyHex,
    amount: 250_000n,
    paymentMemoHashHex: "77".repeat(32),
    nowUnix: 1_760_001_000n,
  });
  assert.equal(ev.spentTotal, 250_000n);
  assert.equal(ev.callCount, 1);

  await exec.setLogKey(ownerKp, "rpc-log", logKp.publicKeyBytes);

  const log = new EvidenceLog();
  log.append({
    at: "2026-11-23T12:00:00Z",
    kind: "executed",
    trigger_digest: "aa".repeat(32),
    payment_memo_hash: "77".repeat(32),
    mandate_id: mIdHex,
    asset: "SOL",
    receiver: receiverKp.address,
    amount: "250000",
    reason: null,
    tx_signature: ev.signature,
  });
  const { checkpoint, signatureHex } = log.checkpoint("rpc-log", logKp.privateKey, "2026-11-23T12:00:00Z");
  await exec.anchorCheckpoint({
    ed25519IxData: buildCheckpointEd25519IxData(checkpoint, logKp.publicKeyBytes, signatureHex),
    checkpoint,
  });

  await exec.revokeMandate(ownerKp, mIdHex);
  assert.equal(sentTxs.length, 5);
});
