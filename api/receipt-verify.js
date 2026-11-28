import {
  SOLANA_CHECKPOINT_PDA_TRANSPORT,
  verifyArkheReceipt,
} from "./_lib/arkhe-verify.js";
import {
  ARKHE_GUARD_PROGRAM_ID,
  assertDevnetCluster,
  DEFAULT_VAULT_OWNER,
  deriveCheckpointPda,
  deriveLogKeyPda,
  deriveVaultPda,
  DEVNET_RPC_URL,
  fetchAccountBuffer,
  readJsonBody,
  setCorsHeaders,
  unpackCheckpointState,
  unpackLogKeyState,
} from "./_lib/solana.js";

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const body = await readJsonBody(req);
    if (!body || !body.receipt || !body.trust) {
      return res.status(400).json({
        error: "Request body must include `receipt` (arkhe-receipt/v1) and `trust` (arkhe-trust/v1).",
      });
    }

    const input = { ...body };
    let onChainCrossCheck = null;

    // Optional live Devnet CheckpointState PDA cross-check for `solana:checkpoint-pda/v1`
    if (
      body.fetchSolanaCheckpoint &&
      typeof body.fetchSolanaCheckpoint.logId === "string"
    ) {
      const owner = body.fetchSolanaCheckpoint.owner || DEFAULT_VAULT_OWNER;
      const logId = body.fetchSolanaCheckpoint.logId;
      const cluster = await assertDevnetCluster(DEVNET_RPC_URL);
      const vaultPda = deriveVaultPda(owner, ARKHE_GUARD_PROGRAM_ID);
      const logKeyPda = deriveLogKeyPda(vaultPda.pubkeyBytes, logId, ARKHE_GUARD_PROGRAM_ID);
      const ckpPda = deriveCheckpointPda(vaultPda.pubkeyBytes, logId, ARKHE_GUARD_PROGRAM_ID);

      const [logKeyAcc, ckpAcc] = await Promise.all([
        fetchAccountBuffer(logKeyPda.address, DEVNET_RPC_URL),
        fetchAccountBuffer(ckpPda.address, DEVNET_RPC_URL),
      ]);

      const logKey = logKeyAcc?.data ? unpackLogKeyState(logKeyAcc.data) : null;
      const onChain = ckpAcc?.data ? unpackCheckpointState(ckpAcc.data) : null;

      onChainCrossCheck = {
        network: cluster.network,
        checkpointPda: ckpPda.address,
        logKeyPda: logKeyPda.address,
        found: Boolean(onChain),
        onChainRootHex: onChain?.checkpoint?.root_hex ?? null,
        onChainLeafCount: onChain?.checkpoint?.leaf_count ?? null,
        onChainLogKeyHex: logKey?.keyHex ?? null,
      };

      if (onChain && input.anchor_checkpoint) {
        // Never trust caller-supplied root over on-chain PDA when cross-checking Devnet!
        input.anchor_checkpoint = {
          ...input.anchor_checkpoint,
          transport: SOLANA_CHECKPOINT_PDA_TRANSPORT,
          origin: `solana:${cluster.genesis}:${ARKHE_GUARD_PROGRAM_ID}:${vaultPda.address}:${logId}`,
          tree_size: onChain.checkpoint.leaf_count,
          root_sha256: onChain.checkpoint.root_hex,
          log_public_key_hex:
            logKey?.keyHex || input.anchor_checkpoint.log_public_key_hex,
          solana_checkpoint: onChain.checkpoint,
        };
      }
    }

    const verdict = verifyArkheReceipt(input);
    return res.status(200).json({
      verdict,
      onChainCrossCheck,
      invariants: {
        i1: "Cryptographic recomputation only — never external truth.",
        i2: "PASS never authorizes an external effect.",
        i9: "Zero private keys or seeds accepted by verifier.",
      },
    });
  } catch (err) {
    return res.status(400).json({
      error: "Receipt verification request failed",
      detail: err?.message || String(err),
    });
  }
}
