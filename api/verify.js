import {
  ARKHE_GUARD_PROGRAM_ID,
  assertDevnetCluster,
  DEVNET_RPC_URL,
  extractArkheGuardEvents,
  extractMemoPayloadsFromTx,
  getFeePayerFromTx,
  isValidSignature,
  parseArkheProofMemo,
  readJsonBody,
  setCorsHeaders,
  solanaRpcCall,
} from "./_lib/solana.js";

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let signature = "";
  let expectedFingerprint = "";
  try {
    if (req.method === "GET") {
      signature = String(req.query?.signature || req.query?.sig || "").trim();
      expectedFingerprint = String(
        req.query?.fingerprint || req.query?.hash || "",
      )
        .trim()
        .toLowerCase();
    } else {
      const body = await readJsonBody(req);
      signature = String(body?.signature || body?.sig || "").trim();
      expectedFingerprint = String(body?.fingerprint || body?.hash || "")
        .trim()
        .toLowerCase();
    }
  } catch (err) {
    return res.status(400).json({ error: "Invalid request payload", detail: err?.message });
  }

  if (!isValidSignature(signature)) {
    return res.status(400).json({ error: "Invalid transaction signature." });
  }

  try {
    const cluster = await assertDevnetCluster(DEVNET_RPC_URL);
    const tx = await solanaRpcCall(
      "getTransaction",
      [
        signature,
        {
          encoding: "jsonParsed",
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        },
      ],
      DEVNET_RPC_URL,
    );

    if (!tx) {
      return res.status(404).json({
        verified: false,
        verdict: "NOT_FOUND",
        network: cluster.network,
        signature,
        error: "Transaction not found on Solana Devnet (confirmed commitment).",
      });
    }

    const txSuccess = tx.meta?.err === null;
    const feePayer = getFeePayerFromTx(tx);
    const rawMemos = extractMemoPayloadsFromTx(tx);
    const parsedProofs = rawMemos
      .map(parseArkheProofMemo)
      .filter((item) => item !== null);
    const proof = parsedProofs[0] || null;
    const guard = extractArkheGuardEvents(tx);

    let walletBinding = "NOT_APPLICABLE";
    if (proof?.wallet) {
      walletBinding = proof.wallet === feePayer ? "PASS" : "FAIL";
    }

    let fingerprintMatch = "NOT_PERFORMED";
    if (expectedFingerprint) {
      const candidates = [
        proof?.fingerprint,
        proof?.blake3,
        proof?.sha256,
      ]
        .filter(Boolean)
        .map((s) => String(s).toLowerCase());
      fingerprintMatch = candidates.includes(expectedFingerprint)
        ? "PASS"
        : "FAIL";
    }

    let overall = "INCONCLUSIVE";
    if (!txSuccess || walletBinding === "FAIL" || fingerprintMatch === "FAIL") {
      overall = "FAIL";
    } else if (proof && (fingerprintMatch === "PASS" || !expectedFingerprint)) {
      overall = "PASS";
    } else if (guard.invokedProgram && txSuccess) {
      overall = "PASS";
    }

    return res.status(200).json({
      verified: overall === "PASS",
      verdict: overall,
      network: cluster.network,
      genesis: cluster.genesis,
      signature,
      explorerUrl: `https://explorer.solana.com/tx/${signature}?cluster=devnet`,
      slot: tx.slot,
      blockTime: tx.blockTime,
      blockTimeIso: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
      feePayer,
      txStatus: txSuccess ? "CONFIRMED" : "FAILED",
      txError: tx.meta?.err ?? null,
      computeUnitsConsumed: tx.meta?.computeUnitsConsumed ?? null,
      checks: {
        cluster: cluster.isDevnet ? "PASS" : "FAIL",
        transaction: txSuccess ? "PASS" : "FAIL",
        memoProof: proof ? "PASS" : "NOT_FOUND",
        walletBinding,
        fingerprintMatch,
        arkheGuardProgram: guard.invokedProgram ? "PASS" : "NOT_APPLICABLE",
      },
      proof,
      rawMemos,
      arkheGuard: {
        programId: ARKHE_GUARD_PROGRAM_ID,
        invoked: guard.invokedProgram,
        events: guard.events,
      },
      notes: [
        "Verification reads live Solana Devnet state and recomputes cryptographic bindings only (Arkhe I1).",
        "A PASS result proves on-chain inclusion at the stated slot, never legal copyright ownership or execution authority (Arkhe I2).",
      ],
    });
  } catch (err) {
    return res.status(502).json({
      error: "Solana Devnet lookup failed",
      detail: err?.message || String(err),
    });
  }
}
