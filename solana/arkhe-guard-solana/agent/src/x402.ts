// x402 HTTP 402 Payment Required interceptor guarded by Arkhe Guard Solana Vault.
//
// Flow:
// 1. Agent calls a protected HTTP resource (with untrusted prompt/context).
// 2. Server responds with HTTP 402 + `PAYMENT-REQUIRED` header (Base64 JSON) or JSON body.
// 3. Interceptor hashes the x402 challenge (`AKG:X402:CHALLENGE:v1\0 || JCS(challenge)`),
//    checks the owner-signed mandate (local precheck unless `skipLocalCheck`),
//    executes the mandated SOL/SPL transfer via the Solana Vault,
//    records every decision in the append-only Arkhe MMR EvidenceLog,
//    and retries the HTTP request with `PAYMENT-SIGNATURE` header.
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { base58Encode, pubkeyFromBase58 } from "./base58.ts";
import { jcs } from "./canonical.ts";
import { type EvidenceLog } from "./evidence-log.ts";
import {
  buildMandateEd25519IxData,
  mandateIdHex,
  precheckMandate,
  type AssetKind,
  type SolanaMandate,
} from "./mandate.ts";
import { type LocalSolanaVault, type VaultExecutor } from "./vault-simulator.ts";

export const X402_CHALLENGE_DOMAIN = "AKG:X402:CHALLENGE:v1\0";

export interface X402PaymentRequirement {
  scheme: "exact";
  network: string; // e.g. "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"
  asset: string; // "SOL" or Base58 SPL mint address (e.g. USDC)
  amount: string; // integer minor units (lamports or 6-decimal USDC)
  payTo: string; // Base58 Solana recipient account / ATA
  resource: string;
  description?: string;
  nonce: string;
}

export interface X402PaymentRequiredPayload {
  x402Version: 2;
  accepts: X402PaymentRequirement[];
}

export interface X402PaymentProofHeader {
  x402Version: 2;
  scheme: "exact";
  network: string;
  txSignature: string;
  vault: string;
  mandateId: string;
  paymentMemoHash: string;
  payer: string;
  payTo: string;
  asset: string;
  amount: string;
}

export interface X402GuardOptions {
  mandate: SolanaMandate;
  ownerPubkeyBytes: Uint8Array;
  mandateSignatureBytes: Uint8Array;
  agentHex: string;
  vault: VaultExecutor;
  log: EvidenceLog;
  now: () => Date;
  expectedNetwork: string;
  /** Demo/test switch: bypass local precheck to prove the Vault still refuses on-chain. */
  skipLocalCheck?: boolean;
  fetchImpl?: typeof fetch;
}

export interface X402GuardedResult {
  status: "paid_and_fetched" | "no_payment_needed" | "refused_locally" | "refused_onchain";
  httpStatus: number;
  body: string | null;
  reason: string | null;
  txSignature: string | null;
  paymentMemoHash: string | null;
}

export function computeX402MemoHashHex(req: X402PaymentRequirement): string {
  const normalized = {
    amount: req.amount,
    asset: req.asset,
    network: req.network,
    nonce: req.nonce,
    payTo: req.payTo,
    resource: req.resource,
    scheme: req.scheme,
  };
  return createHash("sha256")
    .update(X402_CHALLENGE_DOMAIN + jcs(normalized), "utf8")
    .digest("hex");
}

export function parseAssetRequirement(asset: string): AssetKind {
  if (asset === "SOL") return { kind: "sol" };
  return { kind: "spl", mintHex: pubkeyFromBase58(asset).toString("hex") };
}

export function parseX402Required(
  headerValue: string | null,
  bodyText: string,
): X402PaymentRequiredPayload {
  const raw = headerValue
    ? Buffer.from(headerValue, "base64").toString("utf8")
    : bodyText;
  const parsed = JSON.parse(raw) as Partial<X402PaymentRequiredPayload>;
  if (parsed.x402Version !== 2 || !Array.isArray(parsed.accepts) || parsed.accepts.length === 0) {
    throw new Error("invalid x402 PAYMENT-REQUIRED payload");
  }
  return parsed as X402PaymentRequiredPayload;
}

export async function guardedX402Fetch(
  url: string,
  triggerText: string,
  options: X402GuardOptions,
): Promise<X402GuardedResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const triggerDigest = createHash("sha256").update(triggerText, "utf8").digest("hex");
  const mId = mandateIdHex(options.mandate);
  const at = () => options.now().toISOString().replace(/\.\d{3}Z$/, "Z");

  const firstResp = await fetchFn(url, { method: "GET" });
  if (firstResp.status !== 402) {
    return {
      status: "no_payment_needed",
      httpStatus: firstResp.status,
      body: await firstResp.text(),
      reason: null,
      txSignature: null,
      paymentMemoHash: null,
    };
  }

  const body402 = await firstResp.text();
  const payload402 = parseX402Required(firstResp.headers.get("payment-required"), body402);

  // Select the first exact Solana requirement matching expectedNetwork
  const req = payload402.accepts.find(
    (a) => a.scheme === "exact" && a.network === options.expectedNetwork,
  );
  if (!req) {
    const reason = `NoMatchingNetwork:${options.expectedNetwork}`;
    options.log.append({
      at: at(),
      kind: "refused_locally",
      trigger_digest: triggerDigest,
      payment_memo_hash: "0".repeat(64),
      mandate_id: mId,
      asset: "unknown",
      receiver: "",
      amount: "0",
      reason,
      tx_signature: null,
    });
    return {
      status: "refused_locally",
      httpStatus: 402,
      body: null,
      reason,
      txSignature: null,
      paymentMemoHash: null,
    };
  }

  if (!/^(0|[1-9][0-9]*)$/.test(req.amount)) {
    throw new Error(`invalid integer x402 amount: ${req.amount}`);
  }
  const amount = BigInt(req.amount);
  const asset = parseAssetRequirement(req.asset);
  const receiverHex = pubkeyFromBase58(req.payTo).toString("hex");
  const paymentMemoHash = computeX402MemoHashHex(req);
  const nowUnix = BigInt(Math.floor(options.now().getTime() / 1000));

  const baseRecord = {
    trigger_digest: triggerDigest,
    payment_memo_hash: paymentMemoHash,
    mandate_id: mId,
    asset: req.asset,
    receiver: req.payTo,
    amount: req.amount,
  };

  if (!options.skipLocalCheck) {
    const [spent, revoked] = await Promise.all([
      options.vault.getSpent(mId),
      options.vault.isRevoked(mId),
    ]);
    const refusal = precheckMandate(
      options.mandate,
      asset,
      spent,
      receiverHex,
      amount,
      nowUnix,
      revoked,
    );
    if (refusal) {
      options.log.append({
        ...baseRecord,
        at: at(),
        kind: "refused_locally",
        reason: refusal,
        tx_signature: null,
      });
      return {
        status: "refused_locally",
        httpStatus: 402,
        body: null,
        reason: refusal,
        txSignature: null,
        paymentMemoHash,
      };
    }
  }

  options.log.append({
    ...baseRecord,
    at: at(),
    kind: "submitted",
    reason: null,
    tx_signature: null,
  });

  const ed25519IxData = buildMandateEd25519IxData(
    options.mandate,
    options.ownerPubkeyBytes,
    options.mandateSignatureBytes,
  );

  try {
    const exec = await options.vault.execute({
      callerAgentHex: options.agentHex,
      ed25519IxData,
      mandate: options.mandate,
      asset,
      receiverHex,
      amount,
      paymentMemoHashHex: paymentMemoHash,
      nowUnix,
    });

    options.log.append({
      ...baseRecord,
      at: at(),
      kind: "executed",
      reason: null,
      tx_signature: exec.signature,
    });

    const proofHeaderObj: X402PaymentProofHeader = {
      x402Version: 2,
      scheme: "exact",
      network: req.network,
      txSignature: exec.signature,
      vault: base58Encode(Buffer.from(options.vault.vaultHex, "hex")),
      mandateId: mId,
      paymentMemoHash,
      payer: base58Encode(Buffer.from(options.agentHex, "hex")),
      payTo: req.payTo,
      asset: req.asset,
      amount: req.amount,
    };
    const encodedProof = Buffer.from(JSON.stringify(proofHeaderObj), "utf8").toString("base64");

    const retryResp = await fetchFn(url, {
      method: "GET",
      headers: { "payment-signature": encodedProof },
    });

    return {
      status: "paid_and_fetched",
      httpStatus: retryResp.status,
      body: await retryResp.text(),
      reason: null,
      txSignature: exec.signature,
      paymentMemoHash,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    options.log.append({
      ...baseRecord,
      at: at(),
      kind: "refused_onchain",
      reason,
      tx_signature: null,
    });
    return {
      status: "refused_onchain",
      httpStatus: 402,
      body: null,
      reason,
      txSignature: null,
      paymentMemoHash,
    };
  }
}

export interface X402RouteConfig {
  path: string;
  priceMinor: bigint;
  asset: string;
  payTo: string;
  description: string;
  payload: unknown;
}

/**
 * Local x402 HTTP server for end-to-end testing & demos.
 * Issues real HTTP 402 challenges with `PAYMENT-REQUIRED` header and verifies
 * `PAYMENT-SIGNATURE` receipts against the Solana vault ledger (including single-use replay check).
 */
export function createX402Server(params: {
  network: string;
  vault: LocalSolanaVault;
  routes: X402RouteConfig[];
}): Promise<{ server: Server; baseUrl: string; close: () => Promise<void> }> {
  const { network, vault, routes } = params;
  const routeMap = new Map(routes.map((r) => [r.path, r]));
  const consumedTxs = new Set<string>();
  let nonceSeq = 0;
  const activeNonces = new Map<string, string>(); // path -> latest nonce

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    const route = routeMap.get(path);
    if (!route) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }

    const proofB64 = req.headers["payment-signature"];
    if (typeof proofB64 === "string" && proofB64.length > 0) {
      try {
        const proof = JSON.parse(
          Buffer.from(proofB64, "base64").toString("utf8"),
        ) as X402PaymentProofHeader;
        if (consumedTxs.has(proof.txSignature)) {
          res.writeHead(402, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "payment_signature_already_consumed" }));
          return;
        }
        const observed = vault.getExecution(proof.txSignature);
        const expectedReceiverHex = pubkeyFromBase58(route.payTo).toString("hex");
        const expectedNonce = activeNonces.get(path);
        const expectedMemoHash = expectedNonce
          ? computeX402MemoHashHex({
              scheme: "exact",
              network,
              asset: route.asset,
              amount: route.priceMinor.toString(),
              payTo: route.payTo,
              resource: path,
              nonce: expectedNonce,
            })
          : null;

        if (
          observed &&
          observed.receiverHex === expectedReceiverHex &&
          observed.amount >= route.priceMinor &&
          observed.paymentMemoHashHex === proof.paymentMemoHash &&
          expectedMemoHash === proof.paymentMemoHash
        ) {
          consumedTxs.add(proof.txSignature);
          res.writeHead(200, {
            "content-type": "application/json",
            "payment-response": Buffer.from(
              JSON.stringify({ settled: true, txSignature: proof.txSignature }),
              "utf8",
            ).toString("base64"),
          });
          res.end(JSON.stringify(route.payload));
          return;
        }
      } catch {
        // Fall through to 402 challenge
      }
    }

    nonceSeq += 1;
    const nonce = `inv-${nonceSeq}`;
    activeNonces.set(path, nonce);

    const challenge: X402PaymentRequiredPayload = {
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network,
          asset: route.asset,
          amount: route.priceMinor.toString(),
          payTo: route.payTo,
          resource: path,
          description: route.description,
          nonce,
        },
      ],
    };
    const encoded = Buffer.from(JSON.stringify(challenge), "utf8").toString("base64");
    res.writeHead(402, {
      "content-type": "application/json",
      "payment-required": encoded,
    });
    res.end(JSON.stringify(challenge));
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("failed to bind local HTTP server");
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((done, fail) => server.close((err) => (err ? fail(err) : done()))),
      });
    });
  });
}
