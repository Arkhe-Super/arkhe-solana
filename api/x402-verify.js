import {
  createX402Challenge,
  verifyArkheReceipt,
  verifyX402ChallengeMac,
} from "./_lib/arkhe-verify.js";
import {
  consumePaymentSignature,
  getReplayStoreConfig,
} from "./_lib/replay-store.js";
import {
  assertActiveCluster,
  evaluateSolanaPayment,
  getRuntimeSolanaConfig,
  isValidSignature,
  readJsonBody,
  setCorsHeaders,
  solanaRpcCall,
} from "./_lib/solana.js";

export function createX402VerifyHandler({
  env = process.env,
  rpcCall = solanaRpcCall,
  consumeReplay = consumePaymentSignature,
  nowUnixSecFn = () => Math.floor(Date.now() / 1000),
} = {}) {
  return async function handler(req, res) {
    let config;
    try {
      config = getRuntimeSolanaConfig(env);
    } catch (err) {
      setCorsHeaders(res);
      return res.status(503).json({
        error: "Invalid Solana runtime configuration",
        detail: err?.message || String(err),
      });
    }

    setCorsHeaders(res, config.network);
    if (req.method === "OPTIONS") return res.status(204).end();
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    // Fail-closed guard on Mainnet: require dedicated RPC, explicit payTo, challenge secret, and persistent Redis anti-replay
    const replayStatus = getReplayStoreConfig(env);
    if (config.isMainnet) {
      const errors = [...config.mainnetErrors];
      if (!replayStatus.configured) {
        errors.push(
          "Persistent anti-replay store is required on Mainnet (set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN).",
        );
      }
      if (errors.length > 0) {
        return res.status(503).json({
          error: "FAIL-CLOSED: Mainnet x402 configuration incomplete",
          reasons: errors,
        });
      }
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return res.status(400).json({
        error: "Invalid JSON body",
        detail: err?.message,
      });
    }

    const { network, cluster, explorerClusterParam } = config;
    const { asset, mint, priceMinor, priceMinorStr, display, payTo, maxTxAgeSec } =
      config.x402;
    const assetSpec = asset === "USDC" ? mint : "SOL";

    const paymentHeader =
      req.headers?.["payment-signature"] ||
      req.headers?.["PAYMENT-SIGNATURE"] ||
      body?.paymentSignatureHeader ||
      null;

    if (!paymentHeader) {
      const challenge = createX402Challenge({
        network,
        asset: assetSpec,
        amount: priceMinorStr,
        payTo,
        resource: "/api/x402-verify",
        secret: env.ARKHE_X402_CHALLENGE_SECRET,
      });
      // Attach human-readable asset metadata inside `extra`
      challenge.accepts[0].extra.assetSymbol = asset;
      if (mint) challenge.accepts[0].extra.mint = mint;
      challenge.accepts[0].extra.display = display;
      challenge.accepts[0].extra.antiReplay = replayStatus.backend;

      const encoded = Buffer.from(JSON.stringify(challenge), "utf8").toString(
        "base64",
      );
      res.setHeader("PAYMENT-REQUIRED", encoded);
      return res.status(402).json({
        error: "Payment Required (x402 v2)",
        paymentRequired: challenge,
        instructions:
          asset === "USDC"
            ? `Send >= ${display} (SPL mint ${mint}) to owner ${payTo}'s USDC ATA on Solana ${cluster}, then retry POST /api/x402-verify with header PAYMENT-SIGNATURE.`
            : `Send >= ${display} (${priceMinorStr} lamports) to ${payTo} on Solana ${cluster}, then retry POST /api/x402-verify with header PAYMENT-SIGNATURE.`,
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

    const txSignature = String(
      paymentPayload?.payload?.txSignature ||
        paymentPayload?.txSignature ||
        "",
    ).trim();
    const extra = paymentPayload?.accepted?.extra || paymentPayload?.extra || {};

    // Verify stateless HMAC-signed challenge MAC
    const macValid = verifyX402ChallengeMac({
      nonce: extra.nonce,
      expiresAt: extra.expiresAt,
      mac: extra.mac,
      network,
      asset: assetSpec,
      amount: priceMinorStr,
      payTo,
      secret: env.ARKHE_X402_CHALLENGE_SECRET,
    });
    if (!macValid) {
      return res.status(402).json({
        error:
          "Expired or invalid x402 challenge MAC; request a fresh 402 challenge first.",
      });
    }

    if (!isValidSignature(txSignature)) {
      return res.status(400).json({
        error: "Invalid Solana transaction signature in PAYMENT-SIGNATURE",
      });
    }

    if (!body?.receipt || !body?.trust) {
      return res.status(400).json({
        error:
          "Request body must include `receipt` (arkhe-receipt/v1) and `trust` (arkhe-trust/v1) before settling.",
      });
    }

    try {
      await assertActiveCluster(config.rpcUrl, config, rpcCall);
      const tx = await rpcCall(
        "getTransaction",
        [
          txSignature,
          {
            encoding: "jsonParsed",
            commitment: "confirmed",
            maxSupportedTransactionVersion: 0,
          },
        ],
        config.rpcUrl,
      );

      const settlement = evaluateSolanaPayment(tx, {
        asset,
        mint,
        payTo,
        minAmountMinor: priceMinor,
        maxTxAgeSec,
        nowUnixSec: nowUnixSecFn(),
      });
      if (!settlement.ok) {
        return res.status(402).json({
          error: `On-chain Solana ${cluster} settlement verification failed`,
          reason: settlement.reason,
        });
      }

      // Atomic anti-replay consumption (Upstash Redis SET NX EX on Mainnet)
      const replayCheck = await consumeReplay(
        txSignature,
        {
          asset,
          mint,
          receivedMinor: settlement.receivedMinor,
          payer: settlement.payer,
          slot: settlement.slot,
        },
        { cluster, env },
      );
      if (!replayCheck.ok) {
        return res.status(replayCheck.status || 409).json({
          error: replayCheck.replay
            ? "Payment transaction signature already consumed (replay blocked)"
            : "Anti-replay verification failed",
          replayBlocked: Boolean(replayCheck.replay),
          reason: replayCheck.reason,
          antiReplayBackend: replayCheck.backend,
        });
      }

      const verdict = verifyArkheReceipt(body);
      const paymentResponse = {
        x402Version: 2,
        settled: true,
        cluster,
        network,
        asset,
        ...(mint ? { mint } : {}),
        ...(settlement.tokenAccount
          ? { tokenAccount: settlement.tokenAccount }
          : {}),
        payTo,
        txSignature,
        slot: settlement.slot,
        receivedMinor: settlement.receivedMinor,
        ...(settlement.receivedLamports
          ? { receivedLamports: settlement.receivedLamports }
          : {}),
        payer: settlement.payer,
        antiReplayBackend: replayCheck.backend,
        explorerUrl: `https://explorer.solana.com/tx/${txSignature}${explorerClusterParam}`,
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
        error: `Failed to verify x402 ${cluster} settlement`,
        detail: err?.message || String(err),
      });
    }
  };
}

export default createX402VerifyHandler();
