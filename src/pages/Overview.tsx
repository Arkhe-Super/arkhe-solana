import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import {
  ARKHE_GUARD_PROGRAM_ID,
  DEFAULT_VAULT_PDA,
  DEFAULT_VAULT_SOL_PDA,
  truncateAddress,
} from "../lib/devnet";
import { VERIFIED_DEVNET_EVIDENCE } from "../lib/fixtures";

interface StatusPayload {
  network: string;
  genesis: string;
  verified: boolean;
  slot: number;
  version: string;
  registration: string;
  payments: string;
  customAnchorProgram: string;
  mmr: string;
  program?: {
    id: string;
    executable: boolean;
    lamports: number;
  };
  vault?: {
    owner: string;
    vaultPda: string;
    vaultSolPda: string;
    vaultSolBalanceSol: number;
    initialized: boolean;
  };
  x402?: {
    version: number;
    endpoint: string;
    catalog: string;
    priceLamports: string;
    payTo: string;
  };
}

export default function Overview() {
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/status");
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail || json?.error || "Status error");
      setStatus(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load Devnet status");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  return (
    <div className="space-y-8">
      {/* Hero */}
      <section className="panel p-6 sm:p-8 relative overflow-hidden">
        <div className="max-w-3xl space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#65F7C2]/30 bg-[#65F7C2]/10 px-3 py-1 font-mono text-xs text-[#65F7C2]">
            <Activity className="h-3.5 w-3.5" />
            Arkhe × Solana Devnet · Live Executable Stack
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Make the work verifiable.
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
            Unified cryptographic provenance, bounded autonomous agent spending
            (<code className="text-[#65F7C2]">arkhe-guard-vault</code> PDA),
            portable <code className="text-[#65F7C2]">arkhe-receipt/v1</code>{" "}
            verification, and HTTP <code className="text-[#65F7C2]">x402 v2</code>{" "}
            metered verification — connected live to Solana Devnet.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link to="/register" className="btn-primary">
              Register File on Devnet <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/verify" className="btn-secondary">
              Verify Tx or Receipt
            </Link>
            <Link to="/guard" className="btn-secondary">
              Inspect Guard Vault PDA
            </Link>
            <Link to="/x402" className="btn-secondary">
              Test x402 v2 Flow
            </Link>
          </div>
        </div>
      </section>

      {/* Live Devnet Telemetry Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Live Solana Devnet Telemetry (/api/status)
          </h2>
          <button
            type="button"
            onClick={loadStatus}
            disabled={loading}
            className="btn-secondary !py-1 !px-2.5 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {error && (
          <div className="panel border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="panel p-4 space-y-1.5">
            <div className="text-xs text-slate-400">Cluster & Slot</div>
            <div className="flex items-center gap-2">
              <span className={status?.verified ? "badge-pass" : "badge-warn"}>
                {status?.verified ? "DEVNET VERIFIED" : loading ? "LOADING…" : "UNVERIFIED"}
              </span>
            </div>
            <div className="font-mono text-lg font-semibold">
              {status?.slot ? status.slot.toLocaleString() : "—"}
            </div>
            <div className="font-mono text-[11px] text-slate-400 truncate">
              Genesis: {status?.genesis || "EtWTRABZaYq6…"}
            </div>
          </div>

          <div className="panel p-4 space-y-1.5">
            <div className="text-xs text-slate-400">Arkhe Guard SBF Program</div>
            <div className="flex items-center gap-2">
              <span
                className={
                  status?.program?.executable ? "badge-pass" : "badge-muted"
                }
              >
                {status?.program?.executable ? "EXECUTABLE" : "CHECKING"}
              </span>
            </div>
            <a
              href={`https://explorer.solana.com/address/${ARKHE_GUARD_PROGRAM_ID}?cluster=devnet`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-sm text-[#65F7C2] hover:underline"
            >
              {truncateAddress(ARKHE_GUARD_PROGRAM_ID, 8, 6)}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <div className="text-[11px] text-slate-400">
              Ed25519 mandates + MMR checkpoints
            </div>
          </div>

          <div className="panel p-4 space-y-1.5">
            <div className="text-xs text-slate-400">Live Vault PDA & Treasury</div>
            <div className="flex items-center gap-2">
              <span
                className={
                  status?.vault?.initialized ? "badge-pass" : "badge-muted"
                }
              >
                {status?.vault?.initialized ? "AKGVLT01 INIT" : "CHECKING"}
              </span>
            </div>
            <div className="font-mono text-lg font-semibold">
              {status?.vault
                ? `${status.vault.vaultSolBalanceSol.toFixed(4)} SOL`
                : "—"}
            </div>
            <div className="font-mono text-[11px] text-slate-400 truncate">
              PDA: {truncateAddress(status?.vault?.vaultPda || DEFAULT_VAULT_PDA, 6, 6)} · SOL:{" "}
              {truncateAddress(status?.vault?.vaultSolPda || DEFAULT_VAULT_SOL_PDA, 4, 4)}
            </div>
          </div>

          <div className="panel p-4 space-y-1.5">
            <div className="text-xs text-slate-400">x402 v2 Metered Verify</div>
            <div className="flex items-center gap-2">
              <span className="badge-pass">HTTP 402 LIVE</span>
            </div>
            <div className="font-mono text-lg font-semibold">0.005 SOL</div>
            <div className="font-mono text-[11px] text-slate-400 truncate">
              POST /api/x402-verify · Solana RPC check
            </div>
          </div>
        </div>
      </section>

      {/* Verified On-Chain Devnet Evidence Table */}
      <section className="panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#65F7C2]" />
              Confirmed Solana Devnet Evidence (Deliverables 1, 2 & 3)
            </h2>
            <p className="text-xs text-slate-400">
              Every signature below is a real transaction confirmed on public
              Solana Devnet. Click Verify to inspect live via <code>/api/verify</code>.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1E2A38] text-slate-400 uppercase font-mono">
              <tr>
                <th className="py-2 pr-4">Operation</th>
                <th className="py-2 pr-4">Layer</th>
                <th className="py-2 pr-4">Summary</th>
                <th className="py-2 pr-4">Signature</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#16202B]">
              {VERIFIED_DEVNET_EVIDENCE.map((ev) => (
                <tr key={ev.id} className="hover:bg-white/[0.02]">
                  <td className="py-2.5 pr-4 font-medium text-slate-100 whitespace-nowrap">
                    {ev.label}
                  </td>
                  <td className="py-2.5 pr-4 whitespace-nowrap">
                    <span className="badge-muted">{ev.layer}</span>
                  </td>
                  <td className="py-2.5 pr-4 text-slate-300 max-w-md">
                    {ev.summary}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-emerald-300 whitespace-nowrap">
                    <a
                      href={`https://explorer.solana.com/tx/${ev.signature}?cluster=devnet`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 hover:underline"
                    >
                      {truncateAddress(ev.signature, 8, 6)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <Link
                      to={`/verify?sig=${encodeURIComponent(ev.signature)}`}
                      className="font-mono text-[#65F7C2] hover:underline"
                    >
                      Verify Live →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Honest Scope & Invariants Card */}
      <section className="grid gap-4 md:grid-cols-2">
        <div className="panel p-5 space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2 text-[#65F7C2]">
            <ShieldCheck className="h-4 w-4" />
            Non-Negotiable Arkhe Invariants (I1–I9)
          </h3>
          <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
            <li>
              <strong>I1 — Cryptographic Recomputation Only:</strong> Verdicts prove
              hash/signature/inclusion math — never external truth or legal copyright.
            </li>
            <li>
              <strong>I2 — Zero Execution Authority:</strong> A <code>PASS</code>{" "}
              verdict never triggers external effects; x402 payment settles the
              verification fee only.
            </li>
            <li>
              <strong>I6/I7 — LLM Output Unverified:</strong> Every{" "}
              <code>agent-action</code> carries <code>llm_output_unverified</code>{" "}
              until a separate <code>invariant</code> role discharges it.
            </li>
            <li>
              <strong>I8 — Strict Algebra:</strong> <code>INCONCLUSIVE</code> and{" "}
              <code>NOT_PERFORMED</code> are never rounded to <code>PASS</code>.
            </li>
            <li>
              <strong>I9 — Zero Secret Custody:</strong> Files are hashed locally in
              your browser; the verifier never accepts private keys or seeds.
            </li>
          </ul>
        </div>

        <div className="panel p-5 space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2 text-slate-200">
            <Terminal className="h-4 w-4 text-[#65F7C2]" />
            Machine-Readable API Endpoints
          </h3>
          <div className="space-y-2 font-mono text-xs">
            <div className="panel-muted p-2.5 flex justify-between gap-2">
              <span className="text-emerald-300">GET /api/status</span>
              <span className="text-slate-400">Devnet genesis + Guard program</span>
            </div>
            <div className="panel-muted p-2.5 flex justify-between gap-2">
              <span className="text-emerald-300">GET /api/verify?signature=…</span>
              <span className="text-slate-400">Memo & Guard tx verification</span>
            </div>
            <div className="panel-muted p-2.5 flex justify-between gap-2">
              <span className="text-emerald-300">GET /api/vault?owner=…&logId=…</span>
              <span className="text-slate-400">Live PDA & CheckpointState</span>
            </div>
            <div className="panel-muted p-2.5 flex justify-between gap-2">
              <span className="text-emerald-300">POST /api/receipt-verify</span>
              <span className="text-slate-400">arkhe-receipt/v1 + Solana PDA</span>
            </div>
            <div className="panel-muted p-2.5 flex justify-between gap-2">
              <span className="text-emerald-300">POST /api/x402-verify</span>
              <span className="text-slate-400">HTTP 402 metered verification</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
