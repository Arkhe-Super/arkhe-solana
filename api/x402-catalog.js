import { getReplayStoreConfig } from "./_lib/replay-store.js";
import {
  ARKHE_GUARD_PROGRAM_ID,
  DEFAULT_VAULT_PDA,
  getRuntimeSolanaConfig,
  MAINNET_USDC_MINT,
  DEVNET_USDC_MINT,
  setCorsHeaders,
} from "./_lib/solana.js";

export default async function handler(req, res) {
  const config = getRuntimeSolanaConfig();
  const replay = getReplayStoreConfig();
  setCorsHeaders(res, config.network);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const host = req.headers?.host
    ? `https://${req.headers.host}`
    : "https://arkhe.computer";
  const { asset, mint, priceMinorStr, display, payTo } = config.x402;

  return res.status(200).json({
    schema: "pay-sh-listing/v1",
    x402Version: 2,
    provider: {
      name: "Arkhe Verify",
      url: host,
      contact: "https://arkhe.computer",
    },
    solana: {
      cluster: config.cluster,
      network: config.network,
      rpcMode: config.rpcMode,
      antiReplay: replay.backend,
      arkheGuardProgramId: config.isDevnet ? ARKHE_GUARD_PROGRAM_ID : null,
      vaultPda: config.isDevnet ? DEFAULT_VAULT_PDA : null,
      usdcMint: config.isMainnet ? MAINNET_USDC_MINT : DEVNET_USDC_MINT,
      payTo,
    },
    endpoints: [
      {
        id: "arkhe.verify.receipt.v1",
        method: "POST",
        path: "/api/x402-verify",
        url: `${host}/api/x402-verify`,
        description:
          "Stateless cryptographic verification of arkhe-receipt/v1 (admission, commit, anchor incl. solana:checkpoint-pda/v1, artifact, agent-action + invariant discharge) with atomic anti-replay protection. Returns 19-component arkhe-verdict/v1.",
        pricing: {
          scheme: "exact",
          network: config.network,
          asset: asset === "USDC" ? mint : "SOL",
          assetSymbol: asset,
          ...(mint ? { mint } : {}),
          amount: priceMinorStr,
          display,
          payTo,
        },
        invariants: [
          "I1: Verdict is cryptographic recomputation only.",
          "I2: Payment settles verification fee only; PASS never authorizes an external effect.",
          "I8: INCONCLUSIVE / NOT_PERFORMED never equal PASS.",
          "I9: Verifier never receives private keys or seeds.",
        ],
      },
      {
        id: "arkhe.verify.tx.v1",
        method: "GET",
        path: "/api/verify",
        url: `${host}/api/verify?signature=<SOLANA_TX_SIG>`,
        description:
          "Free read-only verification of confirmed Solana Memo (arkhe-proof/v1) and Arkhe Guard PDA Vault transactions.",
        pricing: { free: true },
      },
    ],
  });
}
