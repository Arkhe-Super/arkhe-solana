// HTTP x402 v2 gateway wrapping `packaging/core` (`arkhe-provenance-mcp serve`).
//
// Invariants preserved (from `docs/PRODUTO-ARKHE-VERIFY.md`):
// - I1: Verdict is cryptographic recomputation only, never proof of external truth.
// - I2: PASS never authorizes an effect; payment settles the verification fee only.
// - I3: Verdict fields are always computed by upstream `arkhe-provenance-mcp`, never from caller input.
// - I8: FAIL and INCONCLUSIVE still consume 1 verification unit (work was done) and never become PASS.
// - Replay protection: a Solana `txSignature` can only settle one verification request, while repeating
//   the same `Idempotency-Key` with the exact same request digest returns the cached response without double-charging.
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  computeX402MemoHashHex,
  type X402PaymentProofHeader,
  type X402PaymentRequiredPayload,
  type X402PaymentRequirement,
} from "../../arkhe-guard-solana/agent/src/x402.ts";
import { type SettlementVerifier } from "./settlement.ts";
import { type ArkheVerdict } from "./upstream.ts";

export interface X402VerifyGatewayConfig {
  upstreamBaseUrl: string;
  network: string; // CAIP-2 Solana network, e.g. solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG
  asset: string; // "SOL" or Base58 USDC mint
  priceMinor: bigint; // e.g. 10_000n = 0.01 USDC (6 decimals)
  payTo: string; // Base58 Solana ATA / recipient address
  verifySettlement: SettlementVerifier;
  bindHost?: string;
  bindPort?: number;
}

export interface MeterRecord {
  schema: "arkhe-x402-meter/v1";
  at: string;
  txSignature: string;
  idempotencyKey: string | null;
  receiptId: string;
  overall: string;
  units: 1;
  asset: string;
  amount: string;
}

export interface RunningGateway {
  server: Server;
  baseUrl: string;
  meterLog: MeterRecord[];
  close: () => Promise<void>;
}

function readBody(req: IncomingMessage, maxBytes = 512 * 1024): Promise<Buffer> {
  return new Promise((res, rej) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (c: Buffer) => {
      total += c.length;
      if (total > maxBytes) {
        rej(new Error("request body exceeds 512 KiB"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => res(Buffer.concat(chunks)));
    req.on("error", rej);
  });
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

export function startX402VerifyGateway(config: X402VerifyGatewayConfig): Promise<RunningGateway> {
  const consumedTxs = new Set<string>();
  const pendingChallenges = new Map<string, X402PaymentRequirement>(); // memoHash -> requirement
  const idempotencyCache = new Map<string, { bodySha256: string; status: number; payload: unknown }>();
  const meterLog: MeterRecord[] = [];

  const issueChallenge = (): {
    memoHash: string;
    requirement: X402PaymentRequirement;
    payload: X402PaymentRequiredPayload;
    headerB64: string;
  } => {
    const requirement: X402PaymentRequirement = {
      scheme: "exact",
      network: config.network,
      asset: config.asset,
      amount: config.priceMinor.toString(),
      payTo: config.payTo,
      resource: "/v1/verify",
      description: "Arkhe Verify portable receipt verification (1 unit; PASS/FAIL/INCONCLUSIVE)",
      nonce: `arkhe-${randomBytes(8).toString("hex")}`,
    };
    const memoHash = computeX402MemoHashHex(requirement);
    pendingChallenges.set(memoHash, requirement);
    const payload: X402PaymentRequiredPayload = {
      x402Version: 2,
      accepts: [requirement],
    };
    const headerB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
    return { memoHash, requirement, payload, headerB64 };
  };

  const server = createServer(async (req, res) => {
    try {
      const path = (req.url ?? "/").split("?")[0];

      if (req.method === "GET" && path === "/health") {
        let upstreamHealth: unknown = { status: "unreachable" };
        try {
          const r = await fetch(`${config.upstreamBaseUrl}/health`, {
            signal: AbortSignal.timeout(2000),
          });
          upstreamHealth = await r.json();
        } catch {
          // keep unreachable
        }
        sendJson(res, 200, {
          status: "ok",
          protocol: "x402-v2",
          network: config.network,
          asset: config.asset,
          priceMinor: config.priceMinor.toString(),
          payTo: config.payTo,
          settledUnits: meterLog.length,
          upstream: upstreamHealth,
        });
        return;
      }

      if (req.method === "GET" && (path === "/.well-known/x402.json" || path === "/pay-catalog.json")) {
        sendJson(res, 200, {
          x402Version: 2,
          service: "arkhe-verify-x402",
          endpoints: [
            {
              method: "POST",
              path: "/v1/verify",
              scheme: "exact",
              network: config.network,
              asset: config.asset,
              amount: config.priceMinor.toString(),
              payTo: config.payTo,
              invariants: ["I1", "I2", "I3", "I8", "I9"],
            },
          ],
        });
        return;
      }

      if (req.method === "POST" && path === "/v1/verify") {
        const bodyBuf = await readBody(req);
        const bodySha256 = createHash("sha256").update(bodyBuf).digest("hex");
        const idemKey =
          typeof req.headers["idempotency-key"] === "string" && req.headers["idempotency-key"].length > 0
            ? req.headers["idempotency-key"]
            : null;

        if (idemKey) {
          const cached = idempotencyCache.get(idemKey);
          if (cached) {
            if (cached.bodySha256 !== bodySha256) {
              sendJson(res, 409, {
                error: "idempotency_key_conflict",
                message: "Idempotency-Key was already used for a different verification payload.",
              });
              return;
            }
            sendJson(res, cached.status, cached.payload, { "x-arkhe-idempotent-replay": "true" });
            return;
          }
        }

        const proofB64 = req.headers["payment-signature"];
        if (typeof proofB64 !== "string" || proofB64.length === 0) {
          const challenge = issueChallenge();
          sendJson(res, 402, challenge.payload, { "payment-required": challenge.headerB64 });
          return;
        }

        let proof: X402PaymentProofHeader;
        try {
          proof = JSON.parse(
            Buffer.from(proofB64, "base64").toString("utf8"),
          ) as X402PaymentProofHeader;
        } catch {
          const challenge = issueChallenge();
          sendJson(
            res,
            402,
            { ...challenge.payload, error: "malformed_payment_signature" },
            { "payment-required": challenge.headerB64 },
          );
          return;
        }

        if (!proof.txSignature || consumedTxs.has(proof.txSignature)) {
          const challenge = issueChallenge();
          sendJson(
            res,
            402,
            { ...challenge.payload, error: "payment_signature_already_consumed" },
            { "payment-required": challenge.headerB64 },
          );
          return;
        }

        const matchedChallenge = pendingChallenges.get(proof.paymentMemoHash);
        if (!matchedChallenge) {
          const challenge = issueChallenge();
          sendJson(
            res,
            402,
            { ...challenge.payload, error: "unknown_or_expired_challenge_memo" },
            { "payment-required": challenge.headerB64 },
          );
          return;
        }

        const settlement = await config.verifySettlement({
          proof,
          expectedNetwork: config.network,
          expectedAsset: config.asset,
          expectedPayTo: config.payTo,
          expectedMinAmount: config.priceMinor,
          expectedMemoHash: proof.paymentMemoHash,
        });

        if (!settlement.settled) {
          const challenge = issueChallenge();
          sendJson(
            res,
            402,
            { ...challenge.payload, error: settlement.reason ?? "settlement_not_verified" },
            { "payment-required": challenge.headerB64 },
          );
          return;
        }

        // Consume challenge and tx signature atomically before calling upstream verifier.
        consumedTxs.add(proof.txSignature);
        pendingChallenges.delete(proof.paymentMemoHash);

        // Forward unmodified payload to real `arkhe-provenance-mcp serve` (`/v1/verify`).
        const upstreamRes = await fetch(`${config.upstreamBaseUrl}/v1/verify`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: bodyBuf,
          signal: AbortSignal.timeout(10_000),
        });

        const upstreamText = await upstreamRes.text();
        if (!upstreamRes.ok) {
          sendJson(res, upstreamRes.status, {
            error: "upstream_verify_rejected",
            upstreamStatus: upstreamRes.status,
            detail: upstreamText,
          });
          return;
        }

        const verdict = JSON.parse(upstreamText) as ArkheVerdict;
        meterLog.push({
          schema: "arkhe-x402-meter/v1",
          at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
          txSignature: proof.txSignature,
          idempotencyKey: idemKey,
          receiptId: verdict.receipt_id,
          overall: verdict.overall,
          units: 1,
          asset: config.asset,
          amount: (settlement.observedAmount ?? config.priceMinor).toString(),
        });

        const responseBody = {
          verdict,
          payment: {
            settled: true,
            network: config.network,
            asset: config.asset,
            amount: (settlement.observedAmount ?? config.priceMinor).toString(),
            payTo: config.payTo,
            txSignature: proof.txSignature,
            paymentMemoHash: proof.paymentMemoHash,
            note: "Payment settles verification fee only; verdict carries no execution authority (Arkhe I1/I2).",
          },
        };

        if (idemKey) {
          idempotencyCache.set(idemKey, { bodySha256, status: 200, payload: responseBody });
        }

        sendJson(res, 200, responseBody, {
          "payment-response": Buffer.from(
            JSON.stringify({ settled: true, txSignature: proof.txSignature }),
            "utf8",
          ).toString("base64"),
        });
        return;
      }

      sendJson(res, 404, { error: "not_found" });
    } catch (err) {
      sendJson(res, 500, {
        error: "gateway_internal_error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return new Promise((resolve) => {
    server.listen(config.bindPort ?? 0, config.bindHost ?? "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("failed to bind x402 gateway");
      resolve({
        server,
        baseUrl: `http://${config.bindHost ?? "127.0.0.1"}:${addr.port}`,
        meterLog,
        close: () =>
          new Promise<void>((done, fail) => server.close((err) => (err ? fail(err) : done()))),
      });
    });
  });
}
