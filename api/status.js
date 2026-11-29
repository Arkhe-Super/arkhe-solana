import { getReplayStoreConfig } from "./_lib/replay-store.js";
import {
  ARKHE_GUARD_PROGRAM_ID,
  assertActiveCluster,
  DEFAULT_VAULT_OWNER,
  DEFAULT_VAULT_PDA,
  DEFAULT_VAULT_SOL_PDA,
  DEVNET_USDC_MINT,
  fetchAccountBuffer,
  getRuntimeSolanaConfig,
  MAINNET_USDC_MINT,
  MEMO_PROGRAM_ID,
  setCorsHeaders,
  solanaRpcCall,
  unpackVaultConfig,
} from "./_lib/solana.js";

export default async function handler(req, res) {
  const config = getRuntimeSolanaConfig();
  const replay = getReplayStoreConfig();
  setCorsHeaders(res, config.network);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (config.isMainnet && config.mainnetErrors.length > 0) {
    return res.status(503).json({
      error: "Mainnet configuration incomplete",
      reasons: config.mainnetErrors,
    });
  }

  try {
    const rpcUrl = config.rpcUrl;
    const baseCalls = [
      assertActiveCluster(rpcUrl, config),
      solanaRpcCall("getSlot", [{ commitment: "confirmed" }], rpcUrl),
      solanaRpcCall("getVersion", [], rpcUrl),
    ];

    if (config.isDevnet) {
      baseCalls.push(
        fetchAccountBuffer(ARKHE_GUARD_PROGRAM_ID, rpcUrl),
        fetchAccountBuffer(DEFAULT_VAULT_PDA, rpcUrl),
        fetchAccountBuffer(DEFAULT_VAULT_SOL_PDA, rpcUrl),
      );
    }

    const results = await Promise.all(baseCalls);
    const cluster = results[0];
    const slot = results[1];
    const version = results[2];
    const programAcc = config.isDevnet ? results[3] : null;
    const vaultAcc = config.isDevnet ? results[4] : null;
    const vaultSolAcc = config.isDevnet ? results[5] : null;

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
      network: config.cluster,
      genesis: cluster.genesis,
      verified: true,
      slot,
      version: version?.["solana-core"] || String(version || "unknown"),
      rpcMode: config.rpcMode,
      antiReplay: {
        backend: replay.backend,
        persistent: replay.configured,
      },
      registration: config.isMainnet
        ? "Signed Memo records (arkhe-proof/v1) on Solana Mainnet"
        : "Signed Memo records (arkhe-proof/v1) + Arkhe Guard PDA Vault",
      payments: `x402 v2 metered verification (${config.x402.display})`,
      customAnchorProgram: config.isMainnet
        ? "Devnet-only until external security audit completes"
        : programDeployed
          ? `Deployed & executable on Devnet (${ARKHE_GUARD_PROGRAM_ID})`
          : "Configured program not executable on this RPC",
      c2pa: "Not implemented (cryptographic BLAKE3/SHA-256 + arkhe-receipt/v1 instead)",
      mmr: config.isMainnet
        ? "Verify-only (arkhe-receipt/v1 + solana:checkpoint-pda/v1)"
        : "Deployed on Devnet (arkhe-mmr-checkpoint@1 CheckpointState PDA + solana:checkpoint-pda/v1)",
      program: config.isDevnet
        ? {
            id: ARKHE_GUARD_PROGRAM_ID,
            executable: programDeployed,
            lamports: programAcc?.lamports ?? 0,
            owner: programAcc?.owner ?? null,
            memoProgramId: MEMO_PROGRAM_ID,
          }
        : {
            id: null,
            executable: false,
            memoProgramId: MEMO_PROGRAM_ID,
            note: "Guard Vault SBF remains Devnet-only until external audit.",
          },
      vault: config.isDevnet
        ? {
            owner: DEFAULT_VAULT_OWNER,
            vaultPda: DEFAULT_VAULT_PDA,
            vaultSolPda: DEFAULT_VAULT_SOL_PDA,
            vaultSolLamports: vaultSolAcc?.lamports ?? 0,
            vaultSolBalanceSol: Number(
              ((vaultSolAcc?.lamports ?? 0) / 1_000_000_000).toFixed(6),
            ),
            initialized: Boolean(vaultConfig),
            config: vaultConfig,
          }
        : null,
      x402: {
        version: 2,
        endpoint: "/api/x402-verify",
        catalog: "/.well-known/x402.json",
        network: cluster.network,
        asset: config.x402.asset,
        ...(config.x402.mint ? { mint: config.x402.mint } : {}),
        priceMinor: config.x402.priceMinorStr,
        priceLamports:
          config.x402.asset === "SOL" ? config.x402.priceMinorStr : undefined,
        display: config.x402.display,
        usdcMint: config.isMainnet ? MAINNET_USDC_MINT : DEVNET_USDC_MINT,
        payTo: config.x402.payTo,
        antiReplay: replay.backend,
      },
      invariants: {
        spec: "arkhe-receipt/v1 (I1-I9)",
        statement:
          "PASS certifies cryptographic recomputation only; it never authorizes external effects or proves legal copyright ownership.",
      },
    });
  } catch (err) {
    return res.status(502).json({
      error: `Failed to query Solana ${config.cluster} RPC`,
      detail: err?.message || String(err),
    });
  }
}
