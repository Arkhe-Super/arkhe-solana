// Upstream bridge to the REAL compiled `packaging/core` binary (`arkhe-provenance-mcp`).
// Preserves all nine Arkhe Verify invariants (I1-I9) without altering or weakening any verdict.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface ArkheVerdict {
  schema: "arkhe-verdict/v1";
  receipt_id: string;
  kind: string;
  overall: "PASS" | "FAIL" | "INCONCLUSIVE";
  components: Record<string, string>;
  persistence: string;
  notes: string[];
}

export function defaultProvenanceBinaryPath(): string {
  if (process.env.ARKHE_PROVENANCE_BIN) return process.env.ARKHE_PROVENANCE_BIN;
  const here = dirname(fileURLToPath(import.meta.url));
  const ext = process.platform === "win32" ? ".exe" : "";
  const debugBin = resolve(
    here,
    `../../../packaging/core/target/debug/arkhe-provenance-mcp${ext}`,
  );
  if (existsSync(debugBin)) return debugBin;
  const releaseBin = resolve(
    here,
    `../../../packaging/core/target/release/arkhe-provenance-mcp${ext}`,
  );
  if (existsSync(releaseBin)) return releaseBin;
  return debugBin;
}

function getFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        rej(new Error("failed to reserve loopback port"));
        return;
      }
      const { port } = addr;
      srv.close(() => res(port));
    });
    srv.on("error", rej);
  });
}

export interface ManagedUpstream {
  baseUrl: string;
  binaryPath: string;
  process: ChildProcess;
  stop: () => Promise<void>;
}

/** Spawns the real `arkhe-provenance-mcp serve` on a loopback port and waits for `/health`. */
export async function startProvenanceUpstream(
  binaryPath: string = defaultProvenanceBinaryPath(),
): Promise<ManagedUpstream> {
  if (!existsSync(binaryPath)) {
    throw new Error(
      `arkhe-provenance-mcp binary not found at ${binaryPath}. Run \`cargo build -p arkhe-provenance-mcp\` in packaging/core.`,
    );
  }
  const port = await getFreePort();
  const bind = `127.0.0.1:${port}`;
  const baseUrl = `http://${bind}`;
  const child = spawn(binaryPath, ["serve", "--bind", bind], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, RUST_LOG: process.env.RUST_LOG ?? "warn" },
  });

  let stderrBuf = "";
  child.stderr?.on("data", (d: Buffer) => {
    stderrBuf += d.toString("utf8");
  });

  const deadline = Date.now() + 20_000;
  let healthy = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`arkhe-provenance-mcp exited early (${child.exitCode}): ${stderrBuf}`);
    }
    try {
      const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) {
        healthy = true;
        break;
      }
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!healthy) {
    child.kill();
    throw new Error(`arkhe-provenance-mcp health timeout on ${baseUrl}: ${stderrBuf}`);
  }

  return {
    baseUrl,
    binaryPath,
    process: child,
    stop: async () => {
      if (child.exitCode !== null) return;
      child.kill();
      await new Promise<void>((done) => {
        child.once("exit", () => done());
        setTimeout(() => done(), 2000);
      });
    },
  };
}

/**
 * Calls `arkhe-provenance-mcp mcp` (stdio) directly with zero network and zero payment,
 * demonstrating I1/I9 offline re-verifiability.
 */
export async function verifyOfflineViaMcpBinary(
  verifyRequest: Record<string, unknown>,
  binaryPath: string = defaultProvenanceBinaryPath(),
): Promise<ArkheVerdict> {
  if (!existsSync(binaryPath)) {
    throw new Error(`arkhe-provenance-mcp binary not found at ${binaryPath}`);
  }
  const child = spawn(binaryPath, ["mcp"], { stdio: ["pipe", "pipe", "pipe"] });
  const rpcReq = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "verify_receipt", arguments: verifyRequest },
  });
  const frame = `Content-Length: ${Buffer.byteLength(rpcReq, "utf8")}\r\n\r\n${rpcReq}`;

  const rawOut = await new Promise<Buffer>((res, rej) => {
    const chunks: Buffer[] = [];
    let errText = "";
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => {
      errText += c.toString("utf8");
    });
    child.on("error", rej);
    child.on("close", (code) => {
      if (code !== 0 && chunks.length === 0) {
        rej(new Error(`arkhe-provenance-mcp mcp exited ${code}: ${errText}`));
      } else {
        res(Buffer.concat(chunks));
      }
    });
    child.stdin.write(frame);
    child.stdin.end();
  });

  const sep = rawOut.indexOf("\r\n\r\n");
  if (sep < 0) throw new Error("malformed MCP stdio frame from arkhe-provenance-mcp");
  const msg = JSON.parse(rawOut.subarray(sep + 4).toString("utf8")) as {
    result?: { isError?: boolean; content?: Array<{ text: string }> };
    error?: { message: string };
  };
  if (msg.error) throw new Error(`MCP error: ${msg.error.message}`);
  const text = msg.result?.content?.[0]?.text ?? "";
  if (msg.result?.isError) throw new Error(`verify_receipt error: ${text}`);
  return JSON.parse(text) as ArkheVerdict;
}
