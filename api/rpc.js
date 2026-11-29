import {
  getRuntimeSolanaConfig,
  readJsonBody,
  setCorsHeaders,
  solanaRpcCall,
} from "./_lib/solana.js";

const ALLOWED_METHODS = new Set([
  "getGenesisHash",
  "getSlot",
  "getVersion",
  "getBalance",
  "getAccountInfo",
  "getLatestBlockhash",
  "getSignatureStatuses",
  "getTransaction",
  "getTokenAccountBalance",
  "sendTransaction",
  "simulateTransaction",
]);

export default async function handler(req, res) {
  const config = getRuntimeSolanaConfig();
  setCorsHeaders(res, config.network);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (config.isMainnet && config.mainnetErrors.length > 0) {
    return res.status(503).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32000,
        message: `Mainnet RPC proxy disabled until configured: ${config.mainnetErrors.join("; ")}`,
      },
    });
  }

  try {
    const body = await readJsonBody(req);
    const { method, params = [], id = 1 } = body || {};
    if (typeof method !== "string" || !ALLOWED_METHODS.has(method)) {
      return res.status(400).json({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32601,
          message: `RPC method not allowlisted on Arkhe ${config.cluster} proxy: ${method}`,
        },
      });
    }
    const result = await solanaRpcCall(
      method,
      Array.isArray(params) ? params : [],
      config.rpcUrl,
    );
    return res.status(200).json({ jsonrpc: "2.0", id, result });
  } catch (err) {
    return res.status(502).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32000,
        message: err?.message || `Solana ${config.cluster} proxy error`,
      },
    });
  }
}
