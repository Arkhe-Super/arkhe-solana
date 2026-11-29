// Atomic anti-replay store for x402 payment transaction signatures.
// Uses Upstash Redis REST API (`SET key value NX EX ttl`) in production (required on Mainnet).
// Falls back to an in-memory TTL Map ONLY on Devnet when Redis is not configured.

const DEFAULT_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
const memoryUsed = new Map();

export function getReplayStoreConfig(env = process.env) {
  const restUrl =
    env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || "";
  const restToken =
    env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || "";
  const configured = Boolean(restUrl && restToken);
  return {
    configured,
    backend: configured ? "upstash-redis" : "memory-devnet-only",
    restUrl: restUrl.replace(/\/+$/, ""),
    restToken,
  };
}

function pruneMemory(nowMs) {
  for (const [k, expMs] of memoryUsed.entries()) {
    if (expMs <= nowMs) memoryUsed.delete(k);
  }
}

/**
 * Atomically marks a Solana payment transaction signature as consumed.
 *
 * Returns:
 *   - `{ ok: true, backend }` on first-ever consumption
 *   - `{ ok: false, replay: true, status: 409, backend, reason }` if already used
 *   - `{ ok: false, replay: false, status: 503, backend, reason }` if Mainnet lacks Redis or Redis fails
 */
export async function consumePaymentSignature(
  txSignature,
  metadata = {},
  {
    cluster = "devnet",
    ttlSec = DEFAULT_TTL_SEC,
    env = process.env,
    fetchImpl = fetch,
  } = {},
) {
  const cfg = getReplayStoreConfig(env);
  const key = `arkhe:x402:tx:${cluster}:${txSignature}`;

  if (cfg.configured) {
    try {
      const payload = JSON.stringify({
        consumedAt: new Date().toISOString(),
        cluster,
        ...metadata,
      });
      const res = await fetchImpl(cfg.restUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.restToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["SET", key, payload, "NX", "EX", String(ttlSec)]),
      });
      if (!res.ok) {
        return {
          ok: false,
          replay: false,
          status: 503,
          backend: "upstash-redis",
          reason: `Anti-replay store HTTP ${res.status}`,
        };
      }
      const json = await res.json();
      if (json?.result === "OK") {
        return { ok: true, backend: "upstash-redis" };
      }
      return {
        ok: false,
        replay: true,
        status: 409,
        backend: "upstash-redis",
        reason: "Payment transaction signature already consumed (replay blocked).",
      };
    } catch (err) {
      return {
        ok: false,
        replay: false,
        status: 503,
        backend: "upstash-redis",
        reason: `Anti-replay store unavailable: ${err?.message || String(err)}`,
      };
    }
  }

  // Fail-closed on Mainnet: never allow ephemeral in-memory replay tracking for real money!
  if (cluster === "mainnet-beta") {
    return {
      ok: false,
      replay: false,
      status: 503,
      backend: "unconfigured",
      reason:
        "FAIL-CLOSED: Mainnet requires persistent anti-replay storage (configure UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN).",
    };
  }

  // Devnet local / warm-instance fallback
  const nowMs = Date.now();
  pruneMemory(nowMs);
  if (memoryUsed.has(key)) {
    return {
      ok: false,
      replay: true,
      status: 409,
      backend: "memory-devnet-only",
      reason: "Payment transaction signature already consumed (replay blocked).",
    };
  }
  memoryUsed.set(key, nowMs + ttlSec * 1000);
  return { ok: true, backend: "memory-devnet-only" };
}

export function __resetMemoryReplayStoreForTests() {
  memoryUsed.clear();
}
