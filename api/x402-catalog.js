import {
  ARKHE_GUARD_PROGRAM_ID,
  DEFAULT_VAULT_PDA,
  DEVNET_GENESIS_HASH,
  DEVNET_USDC_MINT,
  DEVNET_X402_PAY_TO,
  setCorsHeaders,
} from "./_lib/solana.js";

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const host = req.headers?.host ? `https://${req.headers.host}` : "https://arkhe.computer";
  const network = `solana:${DEVNET_GENESIS_HASH}`;

  return res.status(200).json({
    schema: "pay-sh-listing/v1",
    x402Version: 2,
    provider: {
      name: "Arkhe Verify",
      url: host,
      contact: "https://arkhe.computer",
    },
    solana: {
      cluster: "devnet",
      network,
      arkheGuardProgramId: ARKHE_GUARD_PROGRAM_ID,
      vaultPda: DEFAULT_VAULT_PDA,
      usdcMint: DEVNET_USDC_MINT,
      payTo: DEVNET_X402_PAY_TO,
    },
    endpoints: [
      {
        id: "arkhe.verify.receipt.v1",
        method: "POST",
        path: "/api/x402-verify",
        url: `${host}/api/x402-verify`,
        description:
          "Stateless cryptographic verification of arkhe-receipt/v1 (admission, commit, anchor incl. solana:checkpoint-pda/v1, artifact, agent-action + invariant discharge). Returns 19-component arkhe-verdict/v1.",
        pricing: {
          scheme: "exact",
          network,
          asset: "SOL",
          amount: "5000000",
          display: "0.005 SOL (Devnet)",
          payTo: DEVNET_X402_PAY_TO,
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
        url: `${host}/api/verify?signature=<DEVNET_TX_SIG>`,
        description:
          "Free read-only verification of confirmed Solana Devnet Memo (arkhe-proof/v1) and Arkhe Guard PDA Vault transactions.",
        pricing: { free: true },
      },
    ],
  });
}
