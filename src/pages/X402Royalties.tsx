import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Coins,
  Download,
  ExternalLink,
  Play,
  Receipt,
  Zap,
} from "lucide-react";
import { RECEIPT_PRESETS } from "../lib/fixtures";
import { useWallet } from "../lib/wallet";

interface X402Challenge {
  x402Version: number;
  resource: string;
  accepts: Array<{
    scheme: string;
    network: string;
    asset: string;
    amount: string;
    payTo: string;
    maxTimeoutSeconds: number;
    extra: {
      nonce: string;
      expiresAt: number;
      mac: string;
    };
  }>;
}

export default function X402Royalties() {
  const wallet = useWallet();
  const [catalog, setCatalog] = useState<Record<string, unknown> | null>(null);
  const [challenge, setChallenge] = useState<X402Challenge | null>(null);
  const [txSigInput, setTxSigInput] = useState("");
  const [settledResult, setSettledResult] = useState<Record<string, unknown> | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Royalty Split Calculator
  const [grossSol, setGrossSol] = useState("10");
  const [recipients, setRecipients] = useState([
    { name: "Lead Creator", share: 60 },
    { name: "Data Contributor", share: 25 },
    { name: "Verifier Node / Maintainer", share: 15 },
  ]);

  useEffect(() => {
    fetch("/.well-known/x402.json")
      .then((r) => r.json())
      .then(setCatalog)
      .catch(() => null);
  }, []);

  const trigger402Challenge = async () => {
    setBusy(true);
    setError(null);
    setSettledResult(null);
    try {
      const res = await fetch("/api/x402-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(RECEIPT_PRESETS.agentActionDischarged.payload),
      });
      const json = await res.json();
      if (res.status !== 402 || !json.paymentRequired) {
        throw new Error(`Expected HTTP 402 challenge, got HTTP ${res.status}`);
      }
      setChallenge(json.paymentRequired);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to trigger 402");
    } finally {
      setBusy(false);
    }
  };

  const payChallengeWithWallet = async () => {
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      const accept = challenge.accepts[0];
      const sig = await wallet.sendDevnetSol(accept.payTo, BigInt(accept.amount));
      setTxSigInput(sig);
      await submitSettledRetry(sig);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Devnet payment failed");
      setBusy(false);
    }
  };

  const submitSettledRetry = async (sigOverride?: string) => {
    if (!challenge) {
      setError("Trigger a fresh HTTP 402 challenge first.");
      return;
    }
    const sig = (sigOverride ?? txSigInput).trim();
    if (!sig) {
      setError("Provide a confirmed Solana Devnet payment signature.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const accept = challenge.accepts[0];
      const paymentObj = {
        x402Version: 2,
        network: accept.network,
        payload: { txSignature: sig },
        accepted: accept,
      };
      const headerVal = btoa(JSON.stringify(paymentObj));
      const res = await fetch("/api/x402-verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": headerVal,
        },
        body: JSON.stringify(RECEIPT_PRESETS.agentActionDischarged.payload),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.reason || json?.error || `HTTP ${res.status}`);
      }
      setSettledResult(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Settlement verification failed");
    } finally {
      setBusy(false);
    }
  };

  const splitTotal = useMemo(
    () => recipients.reduce((s, r) => s + r.share, 0),
    [recipients],
  );

  const exportCsv = () => {
    const gross = Number(grossSol) || 0;
    const rows = [
      ["Recipient", "Share (%)", "Amount (SOL)", "Lamports"],
      ...recipients.map((r) => {
        const amt = (gross * r.share) / 100;
        return [r.name, String(r.share), amt.toFixed(6), String(Math.round(amt * 1e9))];
      }),
    ];
    const csv = rows.map((row) => row.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "arkhe-royalty-distribution.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          x402 v2 Machine Payments &amp; Royalties
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Test the live HTTP <code>402 Payment Required</code> verification gate
          backed by real Solana Devnet <code>getTransaction</code> settlement
          checks, compatible with <code>pay.sh</code> and Solana Agent Kit.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Live x402 v2 Playground */}
        <div className="panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Zap className="h-4 w-4 text-[#65F7C2]" />
              Live HTTP 402 Playground (/api/x402-verify)
            </h2>
            <span className="badge-pass">x402 v2 · 0.005 SOL</span>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              onClick={trigger402Challenge}
              disabled={busy}
              className="btn-primary w-full"
            >
              <Play className="h-4 w-4" />
              Step 1: Send Unpaid Request (Trigger HTTP 402)
            </button>

            {challenge && (
              <div className="space-y-3">
                <div className="panel-muted p-3 font-mono text-[11px] space-y-1">
                  <div className="text-amber-300 font-semibold">
                    HTTP 402 PAYMENT-REQUIRED (Signed Challenge)
                  </div>
                  <div>network: {challenge.accepts[0].network}</div>
                  <div>payTo: {challenge.accepts[0].payTo}</div>
                  <div>
                    amount: {challenge.accepts[0].amount} lamports (0.005 SOL)
                  </div>
                  <div>nonce: {challenge.accepts[0].extra.nonce}</div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={payChallengeWithWallet}
                    disabled={busy || !wallet.address}
                    className="btn-primary flex-1 !text-xs"
                  >
                    <Coins className="h-4 w-4" />
                    {wallet.address
                      ? "Step 2a: Pay 0.005 SOL via Wallet & Verify"
                      : "Connect Wallet for 1-Click Devnet Pay"}
                  </button>
                </div>

                <div className="space-y-2 pt-1">
                  <label className="block text-xs text-slate-400">
                    Or Step 2b: Submit an existing Devnet SOL transfer signature to{" "}
                    <code>payTo</code>
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={txSigInput}
                      onChange={(e) => setTxSigInput(e.target.value)}
                      placeholder="Paste Devnet tx signature…"
                      className="input-field font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => submitSettledRetry()}
                      disabled={busy || !txSigInput.trim()}
                      className="btn-secondary shrink-0 !text-xs"
                    >
                      Verify Retry
                    </button>
                  </div>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                {error}
              </div>
            )}

            {settledResult && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  HTTP 200 OK · Payment Settled &amp; Receipt Verified
                </div>
                <pre className="overflow-x-auto max-h-52 font-mono text-[11px] text-emerald-100">
                  {JSON.stringify(settledResult, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Discovery Catalog + Royalty Distribution */}
        <div className="space-y-5">
          <div className="panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[#65F7C2]" />
                Agent Discovery Catalog (/.well-known/x402.json)
              </h2>
              <a
                href="/.well-known/x402.json"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs text-[#65F7C2] hover:underline"
              >
                Open JSON <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
            <pre className="panel-muted p-3 font-mono text-[11px] text-slate-300 overflow-x-auto max-h-56">
              {catalog
                ? JSON.stringify(catalog, null, 2)
                : "Loading /.well-known/x402.json…"}
            </pre>
          </div>

          <div className="panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                Royalty Distribution Calculator
              </h2>
              <button
                type="button"
                onClick={exportCsv}
                className="btn-secondary !py-1 !px-2.5 !text-xs"
              >
                <Download className="h-3.5 w-3.5" /> Export CSV
              </button>
            </div>
            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-400">Gross Revenue (SOL):</label>
              <input
                type="number"
                step="0.5"
                value={grossSol}
                onChange={(e) => setGrossSol(e.target.value)}
                className="input-field !w-32 font-mono text-xs text-right"
              />
              <span className={splitTotal === 100 ? "badge-pass" : "badge-fail"}>
                Total {splitTotal}%
              </span>
            </div>
            <div className="space-y-2">
              {recipients.map((r, i) => {
                const amt = ((Number(grossSol) || 0) * r.share) / 100;
                return (
                  <div
                    key={i}
                    className="panel-muted px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <input
                      type="text"
                      value={r.name}
                      onChange={(e) =>
                        setRecipients((prev) =>
                          prev.map((item, idx) =>
                            idx === i ? { ...item, name: e.target.value } : item,
                          ),
                        )
                      }
                      className="bg-transparent text-slate-200 focus:outline-none flex-1"
                    />
                    <input
                      type="number"
                      value={r.share}
                      onChange={(e) =>
                        setRecipients((prev) =>
                          prev.map((item, idx) =>
                            idx === i
                              ? { ...item, share: Number(e.target.value) }
                              : item,
                          ),
                        )
                      }
                      className="input-field !w-16 !py-1 text-right font-mono text-xs"
                    />
                    <span className="font-mono text-[#65F7C2] w-24 text-right">
                      {amt.toFixed(4)} SOL
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
