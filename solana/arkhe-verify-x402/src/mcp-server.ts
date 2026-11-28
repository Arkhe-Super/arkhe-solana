// MCP JSON-RPC 2.0 stdio server exposing Arkhe Verify to Claude, Cursor, Windsurf,
// `pay.sh`, and Solana Agent Kit hosts:
// - `arkhe_verify_receipt_paid`: pays x402 USDC fee (optionally guarded by Arkhe Guard Vault)
//   and calls `POST /v1/verify` on the Arkhe Verify x402 Gateway.
// - `arkhe_verify_receipt_offline`: invokes the local `arkhe-provenance-mcp` binary directly
//   with zero network and zero fee (proving Arkhe I1/I9 offline re-verifiability).
import { createHash } from "node:crypto";
import { base58Encode, pubkeyFromBase58 } from "../../arkhe-guard-solana/agent/src/base58.ts";
import { type EvidenceLog } from "../../arkhe-guard-solana/agent/src/evidence-log.ts";
import {
  buildMandateEd25519IxData,
  mandateIdHex,
  precheckMandate,
  type SolanaMandate,
} from "../../arkhe-guard-solana/agent/src/mandate.ts";
import { type VaultExecutor } from "../../arkhe-guard-solana/agent/src/vault-simulator.ts";
import {
  computeX402MemoHashHex,
  parseAssetRequirement,
  parseX402Required,
  type X402PaymentProofHeader,
} from "../../arkhe-guard-solana/agent/src/x402.ts";
import {
  defaultProvenanceBinaryPath,
  verifyOfflineViaMcpBinary,
  type ArkheVerdict,
} from "./upstream.ts";

export interface PaidVerifyClientOptions {
  gatewayBaseUrl: string;
  mandate: SolanaMandate;
  ownerPubkeyBytes: Uint8Array;
  mandateSignatureBytes: Uint8Array;
  agentHex: string;
  vault: VaultExecutor;
  log?: EvidenceLog;
  expectedNetwork: string;
  now?: () => Date;
  idempotencyKey?: string;
  skipLocalCheck?: boolean;
}

export interface PaidVerifyOutcome {
  status: "verified_paid" | "refused_locally" | "refused_onchain" | "gateway_error";
  httpStatus: number;
  verdict: ArkheVerdict | null;
  payment: Record<string, unknown> | null;
  reason: string | null;
}

/**
 * Pays an Arkhe Verify x402 gateway `/v1/verify` endpoint using an owner-signed
 * Arkhe Guard Solana mandate (SOL or SPL USDC), recording every decision in `EvidenceLog`.
 */
export async function paidVerifyViaArkheGuard(
  verifyRequest: Record<string, unknown>,
  opts: PaidVerifyClientOptions,
): Promise<PaidVerifyOutcome> {
  const url = `${opts.gatewayBaseUrl.replace(/\/$/, "")}/v1/verify`;
  const bodyStr = JSON.stringify(verifyRequest);
  const triggerDigest = createHash("sha256").update(bodyStr, "utf8").digest("hex");
  const nowFn = opts.now ?? (() => new Date());
  const at = () => nowFn().toISOString().replace(/\.\d{3}Z$/, "Z");
  const mId = mandateIdHex(opts.mandate);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;

  const first = await fetch(url, { method: "POST", headers, body: bodyStr });
  if (first.status === 200) {
    const parsed = (await first.json()) as { verdict: ArkheVerdict; payment: Record<string, unknown> };
    return {
      status: "verified_paid",
      httpStatus: 200,
      verdict: parsed.verdict,
      payment: parsed.payment,
      reason: null,
    };
  }
  if (first.status !== 402) {
    return {
      status: "gateway_error",
      httpStatus: first.status,
      verdict: null,
      payment: null,
      reason: await first.text(),
    };
  }

  const body402 = await first.text();
  const payload402 = parseX402Required(first.headers.get("payment-required"), body402);
  const req = payload402.accepts.find(
    (a) => a.scheme === "exact" && a.network === opts.expectedNetwork,
  );
  if (!req) {
    return {
      status: "refused_locally",
      httpStatus: 402,
      verdict: null,
      payment: null,
      reason: `NoMatchingNetwork:${opts.expectedNetwork}`,
    };
  }

  const amount = BigInt(req.amount);
  const asset = parseAssetRequirement(req.asset);
  const receiverHex = pubkeyFromBase58(req.payTo).toString("hex");
  const paymentMemoHash = computeX402MemoHashHex(req);
  const nowUnix = BigInt(Math.floor(nowFn().getTime() / 1000));

  const baseRecord = {
    trigger_digest: triggerDigest,
    payment_memo_hash: paymentMemoHash,
    mandate_id: mId,
    asset: req.asset,
    receiver: req.payTo,
    amount: req.amount,
  };

  if (!opts.skipLocalCheck) {
    const [spent, revoked] = await Promise.all([
      opts.vault.getSpent(mId),
      opts.vault.isRevoked(mId),
    ]);
    const refusal = precheckMandate(opts.mandate, asset, spent, receiverHex, amount, nowUnix, revoked);
    if (refusal) {
      opts.log?.append({
        ...baseRecord,
        at: at(),
        kind: "refused_locally",
        reason: refusal,
        tx_signature: null,
      });
      return {
        status: "refused_locally",
        httpStatus: 402,
        verdict: null,
        payment: null,
        reason: refusal,
      };
    }
  }

  opts.log?.append({ ...baseRecord, at: at(), kind: "submitted", reason: null, tx_signature: null });

  const ed25519IxData = buildMandateEd25519IxData(
    opts.mandate,
    opts.ownerPubkeyBytes,
    opts.mandateSignatureBytes,
  );

  let txSignature: string;
  try {
    const exec = await opts.vault.execute({
      callerAgentHex: opts.agentHex,
      ed25519IxData,
      mandate: opts.mandate,
      asset,
      receiverHex,
      amount,
      paymentMemoHashHex: paymentMemoHash,
      nowUnix,
    });
    txSignature = exec.signature;
    opts.log?.append({
      ...baseRecord,
      at: at(),
      kind: "executed",
      reason: null,
      tx_signature: txSignature,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    opts.log?.append({
      ...baseRecord,
      at: at(),
      kind: "refused_onchain",
      reason,
      tx_signature: null,
    });
    return {
      status: "refused_onchain",
      httpStatus: 402,
      verdict: null,
      payment: null,
      reason,
    };
  }

  const proofHeaderObj: X402PaymentProofHeader = {
    x402Version: 2,
    scheme: "exact",
    network: req.network,
    txSignature,
    vault: base58Encode(Buffer.from(opts.vault.vaultHex, "hex")),
    mandateId: mId,
    paymentMemoHash,
    payer: base58Encode(Buffer.from(opts.agentHex, "hex")),
    payTo: req.payTo,
    asset: req.asset,
    amount: req.amount,
  };
  const encodedProof = Buffer.from(JSON.stringify(proofHeaderObj), "utf8").toString("base64");

  const paidResp = await fetch(url, {
    method: "POST",
    headers: { ...headers, "payment-signature": encodedProof },
    body: bodyStr,
  });
  if (!paidResp.ok) {
    return {
      status: "gateway_error",
      httpStatus: paidResp.status,
      verdict: null,
      payment: null,
      reason: await paidResp.text(),
    };
  }
  const json = (await paidResp.json()) as {
    verdict: ArkheVerdict;
    payment: Record<string, unknown>;
  };
  return {
    status: "verified_paid",
    httpStatus: 200,
    verdict: json.verdict,
    payment: json.payment,
    reason: null,
  };
}

export interface McpRuntimeContext {
  provenanceBin?: string;
  paidClient?: PaidVerifyClientOptions;
}

export async function handleMcpJsonRpc(
  message: Record<string, unknown>,
  ctx: McpRuntimeContext = {},
): Promise<Record<string, unknown> | null> {
  const method = typeof message.method === "string" ? message.method : "";
  if (!("id" in message)) return null;
  const id = message.id;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "arkhe-verify-x402-mcp", version: "0.1.0" },
      },
    };
  }
  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: [
          {
            name: "arkhe_verify_receipt_offline",
            description:
              "Recompute one arkhe-receipt/v1 locally via packaging/core arkhe-provenance-mcp with zero network and zero fee. PASS does not authorize effects (I1/I2/I9).",
            inputSchema: {
              type: "object",
              required: ["receipt", "trust", "expect_purpose"],
              properties: {
                receipt: { type: "object" },
                trust: { type: "object" },
                expect_purpose: { type: "string" },
                subject_sha256: { type: "string" },
                policy_sha256: { type: "string" },
                plan_sha256: { type: "string" },
                output_sha256: { type: "string" },
                invariant: { type: "object" },
                expect_invariant: { type: "string" },
              },
            },
          },
          {
            name: "arkhe_verify_receipt_paid",
            description:
              "Verify an arkhe-receipt/v1 against an Arkhe Verify x402 USDC gateway, paying through an owner-signed Arkhe Guard Solana mandate vault. Verdict carries no execution authority (I1/I2).",
            inputSchema: {
              type: "object",
              required: ["receipt", "trust", "expect_purpose"],
              properties: {
                receipt: { type: "object" },
                trust: { type: "object" },
                expect_purpose: { type: "string" },
                idempotency_key: { type: "string" },
                subject_sha256: { type: "string" },
                policy_sha256: { type: "string" },
                plan_sha256: { type: "string" },
                output_sha256: { type: "string" },
                invariant: { type: "object" },
                expect_invariant: { type: "string" },
              },
            },
          },
        ],
      },
    };
  }
  if (method === "tools/call") {
    const params = (message.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
    const args = params.arguments ?? {};
    try {
      if (params.name === "arkhe_verify_receipt_offline") {
        const verdict = await verifyOfflineViaMcpBinary(
          args,
          ctx.provenanceBin ?? defaultProvenanceBinaryPath(),
        );
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(verdict) }],
            isError: false,
          },
        };
      }
      if (params.name === "arkhe_verify_receipt_paid") {
        if (!ctx.paidClient) {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: "paidClient is not configured in this MCP host" }],
              isError: true,
            },
          };
        }
        const { idempotency_key, ...verifyReq } = args;
        const outcome = await paidVerifyViaArkheGuard(verifyReq, {
          ...ctx.paidClient,
          idempotencyKey: typeof idempotency_key === "string" ? idempotency_key : undefined,
        });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(outcome) }],
            isError: outcome.status !== "verified_paid",
          },
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: `unknown tool: ${params.name}` }], isError: true },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          isError: true,
        },
      };
    }
  }
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `method not found: ${method}` },
  };
}

// Stdio entrypoint when run directly (`node src/mcp-server.ts`)
const isDirectMain =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));

if (isDirectMain) {
  let buf = Buffer.alloc(0);
  process.stdin.on("data", async (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    while (true) {
      const headerEnd = buf.indexOf("\r\n\r\n");
      if (headerEnd < 0) break;
      const headerText = buf.subarray(0, headerEnd).toString("ascii");
      const match = /Content-Length:\s*(\d+)/i.exec(headerText);
      if (!match) {
        buf = Buffer.alloc(0);
        break;
      }
      const len = Number(match[1]);
      const frameEnd = headerEnd + 4 + len;
      if (buf.length < frameEnd) break;
      const body = buf.subarray(headerEnd + 4, frameEnd).toString("utf8");
      buf = buf.subarray(frameEnd);
      const reply = await handleMcpJsonRpc(JSON.parse(body) as Record<string, unknown>);
      if (reply) {
        const out = JSON.stringify(reply);
        process.stdout.write(`Content-Length: ${Buffer.byteLength(out, "utf8")}\r\n\r\n${out}`);
      }
    }
  });
}
