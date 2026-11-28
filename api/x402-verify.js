import {
  createX402Challenge,
  verifyArkheReceipt,
  verifyX402ChallengeMac,
} from "./_lib/arkhe-verify.js";
import {
  assertDevnetCluster,
  DEVNET_GENESIS_HASH,
  DEVNET_RPC_URL,
  DEVNET_X402_PAY_TO,
  isValidSignature,
  readJsonBody,
  setCorsHeaders,
  solanaRpcCall,
} from "./_lib/solana.js";

const PRICE_LAMPORTS = BigInt(process.env.ARKHE_X402_PRICE_LAMPORTS || "5000000"); // 0.005 SOL

async function verifyDevnetSolPayment(txSignature, payTo, minLamports) {
  if (!isValidSignature(txSignature)) {
    return { ok: false, reason: "Invalid Solana transaction signature" };
  }
  const tx = await solanaRpcCall(
    "getTransaction",
    [
      txSignature,
      {
        encoding: "jsonParsed",
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      },
    ],
    DEVNET_RPC_URL,
  );
  if (!tx) return { ok: false, reason: "Payment transaction not found on Solana Devnet" };
  if (tx.meta?.err !== null) {
    return { ok: false, reason: "Payment transaction failed on-chain" };
  }
  const keys = (tx.transaction?.message?.accountKeys || []).map((k) =>
    typeof k === "string" ? k : k?.pubkey,
  );
  const idx = keys.indexOf(payTo);
  if (idx === -1) {
    return { ok: false, reason: `payTo account ${payTo} not present in transaction` };
  }
  const pre = BigInt(tx.meta?.preBalances?.[idx] ?? 0);
  const post = BigInt(tx.meta?.postBalances?.[idx] ?? 0);
  const received = post - pre;
  if (received < minLamports) {
    return {
      ok: false,
      reason: `received ${received.toString()} lamports < required ${minLamports.toString()} lamports`,
    };
  }
  return {
    ok: true,
    slot: tx.slot,
    receivedLamports: received.toString(),
    payer: keys[0] || null,
  };
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return res.status(400).json({ error: "Invalid JSON body", detail: err?.message });
  }

  const network = `solana:${DEVNET_GENESIS_HASH}`;
  const payTo = DEVNET_X402_PAY_TO;
  const paymentHeader =
    req.headers?.["payment-signature"] ||
    req.headers?.["PAYMENT-SIGNATURE"] ||
    body?.paymentSignatureHeader ||
    null;

  if (!paymentHeader) {
    const challenge = createX402Challenge({
      network,
      asset: "SOL",
      amount: PRICE_LAMPORTS.toString(),
      payTo,
      resource: "/api/x402-verify",
    });
    const encoded = Buffer.from(JSON.stringify(challenge), "utf8").toString("base64");
    res.setHeader("PAYMENT-REQUIRED", encoded);
    return res.status(402).json({
      error: "Payment Required (x402 v2)",
      paymentRequired: challenge,
      instructions:
        "Send a Solana Devnet SOL transfer >= 5000000 lamports (0.005 SOL) to payTo, then retry POST /api/x402-verify with header PAYMENT-SIGNATURE set to base64(JSON({ x402Version: 2, network, payload: { txSignature }, accepted: challenge.accepts[0] })).",
    });
  }

  // Parse PAYMENT-SIGNATURE header (base64 JSON or raw JSON)
  let paymentPayload;
  try {
    const rawStr = String(paymentHeader).trim();
    const decoded = rawStr.startsWith("{")
      ? rawStr
      : Buffer.from(rawStr, "base64").toString("utf8");
    paymentPayload = JSON.parse(decoded);
  } catch (err) {
    return res.status(400).json({
      error: "Malformed PAYMENT-SIGNATURE header",
      detail: err?.message,
    });
  }

  const txSignature =
    paymentPayload?.payload?.txSignature ||
    paymentPayload?.txSignature ||
    "";
  const extra = paymentPayload?.accepted?.extra || paymentPayload?.extra || {};

  // Verify stateless signed challenge if present (required in strict mode)
  const macValid = verifyX402ChallengeMac({
    nonce: extra.nonce,
    expiresAt: extra.expiresAt,
    mac: extra.mac,
    network,
    asset: "SOL",
    amount: PRICE_LAMPORTS.toString(),
    payTo,
  });
  if (!macValid) {
    return res.status(402).json({
      error: "Expired or invalid x402 challenge MAC; request a fresh 402 challenge first.",
    });
  }

  try {
    const cluster = await assertDevnetCluster(DEVNET_RPC_URL);
    if (!cluster.isDevnet) {
      return res.status(503).json({ error: "Cluster is not Solana Devnet" });
    }
    const settlement = await verifyDevnetSolPayment(
      txSignature,
      payTo,
      PRICE_LAMPORTS,
    );
    if (!settlement.ok) {
      return res.status(402).json({
        error: "On-chain Solana Devnet settlement verification failed",
        reason: settlement.reason,
      });
    }

    if (!body?.receipt || !body?.trust) {
      return res.status(400).json({
        error: "Payment settled, but body is missing `receipt` and `trust`",
      });
    }

    const verdict = verifyArkheReceipt(body);
    const paymentResponse = {
      x402Version: 2,
      settled: true,
      network,
      asset: "SOL",
      payTo,
      txSignature,
      slot: settlement.slot,
      receivedLamports: settlement.receivedLamports,
      payer: settlement.payer,
      explorerUrl: `https://explorer.solana.com/tx/${txSignature}?cluster=devnet`,
    };
    res.setHeader(
      "PAYMENT-RESPONSE",
      Buffer.from(JSON.stringify(paymentResponse), "utf8").toString("base64"),
    );

    return res.status(200).json({
      verdict,
      payment: paymentResponse,
      note: "Payment settled verification fee only; verdict does not authorize any external effect (Arkhe I2).",
    });
  } catch (err) {
    return res.status(502).json({
      error: "Failed to verify x402 Devnet settlement",
      detail: err?.message || String(err),
    });
  }
}
