import {
  ARKHE_GUARD_PROGRAM_ID,
  assertDevnetCluster,
  DEFAULT_VAULT_OWNER,
  DEFAULT_VAULT_PDA,
  DEFAULT_VAULT_SOL_PDA,
  DEVNET_RPC_URL,
  DEVNET_USDC_MINT,
  DEVNET_X402_PAY_TO,
  fetchAccountBuffer,
  MEMO_PROGRAM_ID,
  setCorsHeaders,
  solanaRpcCall,
  unpackVaultConfig,
} from "./_lib/solana.js";

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const [cluster, slot, version, programAcc, vaultAcc, vaultSolAcc] =
      await Promise.all([
        assertDevnetCluster(DEVNET_RPC_URL),
        solanaRpcCall("getSlot", [{ commitment: "confirmed" }], DEVNET_RPC_URL),
        solanaRpcCall("getVersion", [], DEVNET_RPC_URL),
        fetchAccountBuffer(ARKHE_GUARD_PROGRAM_ID, DEVNET_RPC_URL),
        fetchAccountBuffer(DEFAULT_VAULT_PDA, DEVNET_RPC_URL),
        fetchAccountBuffer(DEFAULT_VAULT_SOL_PDA, DEVNET_RPC_URL),
      ]);

    let vaultConfig = null;
    if (vaultAcc?.data) {
      try {
        vaultConfig = unpackVaultConfig(vaultAcc.data);
      } catch {
        vaultConfig = null;
      }
    }

    const programDeployed = Boolean(programAcc?.executable);

    return res.status(200).json({
      // Backward-compatible fields matching existing arkhe.computer /api/status
      network: cluster.isDevnet ? "devnet" : "custom",
      genesis: cluster.genesis,
      verified: cluster.isDevnet,
      slot,
      version: version?.["solana-core"] || String(version || "unknown"),
      registration: "Signed Memo records (arkhe-proof/v1) + Arkhe Guard PDA Vault",
      payments: "Native Devnet SOL transfers + x402 v2 metered verification",
      customAnchorProgram: programDeployed
        ? `Deployed & executable on Devnet (${ARKHE_GUARD_PROGRAM_ID})`
        : "Configured program not executable on this RPC",
      c2pa: "Not implemented (cryptographic BLAKE3/SHA-256 + arkhe-receipt/v1 instead)",
      mmr: "Deployed on Devnet (arkhe-mmr-checkpoint@1 CheckpointState PDA + solana:checkpoint-pda/v1)",

      // Extended Arkhe Devnet stack telemetry
      program: {
        id: ARKHE_GUARD_PROGRAM_ID,
        executable: programDeployed,
        lamports: programAcc?.lamports ?? 0,
        owner: programAcc?.owner ?? null,
        memoProgramId: MEMO_PROGRAM_ID,
      },
      vault: {
        owner: DEFAULT_VAULT_OWNER,
        vaultPda: DEFAULT_VAULT_PDA,
        vaultSolPda: DEFAULT_VAULT_SOL_PDA,
        vaultSolLamports: vaultSolAcc?.lamports ?? 0,
        vaultSolBalanceSol: Number(
          ((vaultSolAcc?.lamports ?? 0) / 1_000_000_000).toFixed(6),
        ),
        initialized: Boolean(vaultConfig),
        config: vaultConfig,
      },
      x402: {
        version: 2,
        endpoint: "/api/x402-verify",
        catalog: "/.well-known/x402.json",
        network: cluster.network,
        asset: "SOL",
        priceLamports: "5000000",
        usdcMint: DEVNET_USDC_MINT,
        payTo: DEVNET_X402_PAY_TO,
      },
      invariants: {
        spec: "arkhe-receipt/v1 (I1-I9)",
        statement:
          "PASS certifies cryptographic recomputation only; it never authorizes external effects or proves legal copyright ownership.",
      },
    });
  } catch (err) {
    return res.status(502).json({
      error: "Failed to query Solana Devnet RPC",
      detail: err?.message || String(err),
    });
  }
}
