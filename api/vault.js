import {
  ARKHE_GUARD_PROGRAM_ID,
  assertDevnetCluster,
  DEFAULT_VAULT_OWNER,
  deriveCheckpointPda,
  deriveLogKeyPda,
  deriveMandatePda,
  deriveVaultPda,
  deriveVaultSolPda,
  DEVNET_RPC_URL,
  fetchAccountBuffer,
  isValidPubkey,
  setCorsHeaders,
  unpackCheckpointState,
  unpackLogKeyState,
  unpackMandateState,
  unpackVaultConfig,
} from "./_lib/solana.js";

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const owner = String(req.query?.owner || DEFAULT_VAULT_OWNER).trim();
  const mandateId = String(req.query?.mandateId || "").trim().toLowerCase();
  const logId = String(req.query?.logId || "").trim();

  if (!isValidPubkey(owner)) {
    return res.status(400).json({ error: "Invalid Solana owner public key" });
  }
  if (mandateId && !/^[0-9a-f]{64}$/.test(mandateId)) {
    return res.status(400).json({ error: "mandateId must be 64 lowercase hex characters" });
  }
  if (logId && (logId.length > 64 || !/^[A-Za-z0-9._:@/-]+$/.test(logId))) {
    return res.status(400).json({ error: "logId must be 1..64 safe ASCII characters" });
  }

  try {
    const cluster = await assertDevnetCluster(DEVNET_RPC_URL);
    const vaultPda = deriveVaultPda(owner, ARKHE_GUARD_PROGRAM_ID);
    const vaultSolPda = deriveVaultSolPda(vaultPda.pubkeyBytes, ARKHE_GUARD_PROGRAM_ID);

    const tasks = [
      fetchAccountBuffer(vaultPda.address, DEVNET_RPC_URL),
      fetchAccountBuffer(vaultSolPda.address, DEVNET_RPC_URL),
    ];

    const mandatePda = mandateId
      ? deriveMandatePda(vaultPda.pubkeyBytes, mandateId, ARKHE_GUARD_PROGRAM_ID)
      : null;
    const logKeyPda = logId
      ? deriveLogKeyPda(vaultPda.pubkeyBytes, logId, ARKHE_GUARD_PROGRAM_ID)
      : null;
    const checkpointPda = logId
      ? deriveCheckpointPda(vaultPda.pubkeyBytes, logId, ARKHE_GUARD_PROGRAM_ID)
      : null;

    if (mandatePda) tasks.push(fetchAccountBuffer(mandatePda.address, DEVNET_RPC_URL));
    if (logKeyPda) tasks.push(fetchAccountBuffer(logKeyPda.address, DEVNET_RPC_URL));
    if (checkpointPda) tasks.push(fetchAccountBuffer(checkpointPda.address, DEVNET_RPC_URL));

    const results = await Promise.all(tasks);
    const vaultAcc = results[0];
    const vaultSolAcc = results[1];
    let idx = 2;
    const mandateAcc = mandatePda ? results[idx++] : null;
    const logKeyAcc = logKeyPda ? results[idx++] : null;
    const checkpointAcc = checkpointPda ? results[idx++] : null;

    let vaultConfig = null;
    if (vaultAcc?.data) {
      try {
        vaultConfig = unpackVaultConfig(vaultAcc.data);
      } catch {
        vaultConfig = null;
      }
    }

    let mandateState = null;
    if (mandateAcc?.data) {
      try {
        mandateState = unpackMandateState(mandateAcc.data);
      } catch {
        mandateState = null;
      }
    }

    let logKeyState = null;
    if (logKeyAcc?.data) {
      try {
        logKeyState = unpackLogKeyState(logKeyAcc.data);
      } catch {
        logKeyState = null;
      }
    }

    let checkpointState = null;
    if (checkpointAcc?.data) {
      try {
        checkpointState = unpackCheckpointState(checkpointAcc.data);
      } catch {
        checkpointState = null;
      }
    }

    return res.status(200).json({
      network: cluster.network,
      genesis: cluster.genesis,
      programId: ARKHE_GUARD_PROGRAM_ID,
      owner,
      vaultPda: {
        address: vaultPda.address,
        bump: vaultPda.bump,
        initialized: Boolean(vaultConfig),
        lamports: vaultAcc?.lamports ?? 0,
        explorerUrl: `https://explorer.solana.com/address/${vaultPda.address}?cluster=devnet`,
        state: vaultConfig,
      },
      vaultSolPda: {
        address: vaultSolPda.address,
        bump: vaultSolPda.bump,
        lamports: vaultSolAcc?.lamports ?? 0,
        sol: Number(((vaultSolAcc?.lamports ?? 0) / 1_000_000_000).toFixed(6)),
        explorerUrl: `https://explorer.solana.com/address/${vaultSolPda.address}?cluster=devnet`,
      },
      mandate: mandatePda
        ? {
            address: mandatePda.address,
            bump: mandatePda.bump,
            exists: Boolean(mandateState),
            explorerUrl: `https://explorer.solana.com/address/${mandatePda.address}?cluster=devnet`,
            state: mandateState,
          }
        : null,
      logKey: logKeyPda
        ? {
            address: logKeyPda.address,
            bump: logKeyPda.bump,
            exists: Boolean(logKeyState),
            explorerUrl: `https://explorer.solana.com/address/${logKeyPda.address}?cluster=devnet`,
            state: logKeyState,
          }
        : null,
      checkpoint: checkpointPda
        ? {
            address: checkpointPda.address,
            bump: checkpointPda.bump,
            exists: Boolean(checkpointState),
            explorerUrl: `https://explorer.solana.com/address/${checkpointPda.address}?cluster=devnet`,
            state: checkpointState,
          }
        : null,
    });
  } catch (err) {
    return res.status(502).json({
      error: "Failed to read Arkhe Guard PDAs from Solana Devnet",
      detail: err?.message || String(err),
    });
  }
}
