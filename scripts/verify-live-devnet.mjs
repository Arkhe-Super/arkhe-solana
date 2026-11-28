import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import statusHandler from "../api/status.js";
import rpcHandler from "../api/rpc.js";
import verifyHandler from "../api/verify.js";
import vaultHandler from "../api/vault.js";
import receiptVerifyHandler from "../api/receipt-verify.js";
import x402CatalogHandler from "../api/x402-catalog.js";
import x402VerifyHandler from "../api/x402-verify.js";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const distDir = join(rootDir, "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function wrapRes(nodeRes) {
  let code = 200;
  return {
    setHeader: (k, v) => nodeRes.setHeader(k, v),
    status(c) {
      code = c;
      return this;
    },
    json(payload) {
      nodeRes.statusCode = code;
      nodeRes.setHeader("Content-Type", "application/json; charset=utf-8");
      nodeRes.end(JSON.stringify(payload));
      return this;
    },
    end(chunk) {
      nodeRes.statusCode = code;
      nodeRes.end(chunk);
      return this;
    },
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const query = Object.fromEntries(url.searchParams.entries());
  req.query = query;
  const wrapped = wrapRes(res);

  try {
    if (url.pathname === "/api/status") return await statusHandler(req, wrapped);
    if (url.pathname === "/api/rpc") return await rpcHandler(req, wrapped);
    if (url.pathname === "/api/verify") return await verifyHandler(req, wrapped);
    if (url.pathname === "/api/vault") return await vaultHandler(req, wrapped);
    if (url.pathname === "/api/receipt-verify")
      return await receiptVerifyHandler(req, wrapped);
    if (
      url.pathname === "/api/x402-catalog" ||
      url.pathname === "/.well-known/x402.json"
    ) {
      return await x402CatalogHandler(req, wrapped);
    }
    if (url.pathname === "/api/x402-verify")
      return await x402VerifyHandler(req, wrapped);

    const filePath =
      url.pathname === "/" ? join(distDir, "index.html") : join(distDir, url.pathname);
    const target = existsSync(filePath) ? filePath : join(distDir, "index.html");
    const content = readFileSync(target);
    res.statusCode = 200;
    res.setHeader(
      "Content-Type",
      MIME[extname(target)] || "application/octet-stream",
    );
    res.end(content);
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: err?.message || String(err) }));
  }
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  // 1. Built SPA shell check
  const htmlRes = await fetch(`${base}/`);
  const html = await htmlRes.text();
  assert.equal(htmlRes.status, 200);
  assert.ok(html.includes("Arkhe | Make the work verifiable."));
  console.log("[1/6] SPA dist/index.html served OK");

  // 2. Live Solana Devnet /api/status
  const statusRes = await fetch(`${base}/api/status`);
  const status = await statusRes.json();
  assert.equal(statusRes.status, 200);
  assert.equal(status.verified, true);
  assert.equal(status.genesis, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
  assert.equal(status.program.executable, true);
  assert.equal(status.vault.initialized, true);
  console.log(
    `[2/6] /api/status LIVE Devnet OK | slot=${status.slot} | program.executable=true | vaultSol=${status.vault.vaultSolBalanceSol} SOL`,
  );

  // 3. Live Solana Devnet /api/vault
  const vaultRes = await fetch(`${base}/api/vault`);
  const vault = await vaultRes.json();
  assert.equal(vaultRes.status, 200);
  assert.equal(vault.vaultPda.initialized, true);
  assert.equal(vault.vaultPda.address, "2FMdbjfhSdpsUTVurjiTaGz4JfdRpPWC5RuMD2D72egX");
  console.log(
    `[3/6] /api/vault LIVE Devnet OK | PDA=${vault.vaultPda.address} | vaultSol=${vault.vaultSolPda.sol} SOL`,
  );

  // 4. Live Solana Devnet /api/verify on real confirmed ExecuteSol tx
  const realSig =
    "3Wh5vqiVs1CaknEHSK4KA5rJzJi15U7zRMnojtJ7r7HW4TkGsN5sya8d65GihUqa2LSPHJNr6M6RKHJwjFutWZpq";
  const verifyRes = await fetch(`${base}/api/verify?signature=${realSig}`);
  const verify = await verifyRes.json();
  assert.equal(verifyRes.status, 200);
  assert.equal(verify.verified, true);
  assert.equal(verify.arkheGuard.invoked, true);
  console.log(
    `[4/6] /api/verify LIVE Devnet tx OK | slot=${verify.slot} | arkheGuard.invoked=true`,
  );

  // 5. /.well-known/x402.json + /api/x402-verify HTTP 402
  const catRes = await fetch(`${base}/.well-known/x402.json`);
  const cat = await catRes.json();
  assert.equal(catRes.status, 200);
  assert.equal(cat.x402Version, 2);

  const x402Res = await fetch(`${base}/api/x402-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(x402Res.status, 402);
  assert.ok(x402Res.headers.get("payment-required"));
  console.log("[5/6] /.well-known/x402.json (200) & /api/x402-verify (402) OK");

  // 6. /api/receipt-verify PASS & 1-byte tamper FAIL
  const gate0Trust = JSON.parse(
    readFileSync(
      resolve(rootDir, "../../packaging/core/fixtures/gate0/trust.json"),
      "utf8",
    ),
  );
  const gate0Admission = JSON.parse(
    readFileSync(
      resolve(rootDir, "../../packaging/core/fixtures/gate0/admission.json"),
      "utf8",
    ),
  );
  const passRes = await fetch(`${base}/api/receipt-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      receipt: gate0Admission,
      trust: gate0Trust,
      expect_purpose: "gate0-lab",
      subject_sha256: gate0Admission.body.subject_sha256,
      policy_sha256: gate0Admission.body.policy_sha256,
    }),
  });
  const passJson = await passRes.json();
  assert.equal(passRes.status, 200);
  assert.equal(passJson.verdict.overall, "PASS");

  const failRes = await fetch(`${base}/api/receipt-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      receipt: gate0Admission,
      trust: gate0Trust,
      expect_purpose: "gate0-lab",
      subject_sha256: "00" + gate0Admission.body.subject_sha256.slice(2),
      policy_sha256: gate0Admission.body.policy_sha256,
    }),
  });
  const failJson = await failRes.json();
  assert.equal(failJson.verdict.overall, "FAIL");
  assert.equal(failJson.verdict.components.signature, "PASS");
  assert.equal(failJson.verdict.components.subject, "FAIL");
  console.log("[6/6] /api/receipt-verify PASS & 1-byte tamper FAIL contrast OK");
  console.log("ALL 6 LIVE DEVNET E2E CHECKS PASSED.");
} finally {
  server.close();
}
