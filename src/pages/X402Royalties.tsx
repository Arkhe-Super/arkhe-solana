import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Download,
  Play,
  Plus,
  Trash2,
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
    extra: { nonce: string; expiresAt: number; mac: string };
  }>;
}

export default function X402Royalties() {
  const wallet = useWallet();

  // Friendly Royalty Split Calculator (first, for everyone!)
  const [grossAmount, setGrossAmount] = useState("100");
  const [unit, setUnit] = useState("SOL");
  const [recipients, setRecipients] = useState([
    { name: "Lead Creator", share: 60 },
    { name: "Collaborator / Data Partner", share: 25 },
    { name: "Verification & Hosting", share: 15 },
  ]);

  // Pay-per-check interactive demo
  const [challenge, setChallenge] = useState<X402Challenge | null>(null);
  const [txSigInput, setTxSigInput] = useState("");
  const [settledResult, setSettledResult] = useState<Record<string, unknown> | null>(
    null,
  );
  const [showTechPayload, setShowTechPayload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const splitTotal = useMemo(
    () => recipients.reduce((s, r) => s + (Number(r.share) || 0), 0),
    [recipients],
  );

  const addRecipient = () => {
    setRecipients((prev) => [...prev, { name: "New Contributor", share: 0 }]);
  };

  const removeRecipient = (index: number) => {
    setRecipients((prev) =>
      prev.length > 1 ? prev.filter((_, i) => i !== index) : prev,
    );
  };

  const exportCsv = () => {
    const gross = Number(grossAmount) || 0;
    const rows = [
      ["Contributor", "Share (%)", `Payout (${unit})`],
      ...recipients.map((r) => [
        r.name,
        String(r.share),
        ((gross * r.share) / 100).toFixed(4),
      ]),
    ];
    const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], {
      type: "text/csv",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "arkhe-revenue-splits.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const triggerPayPerCheck = async () => {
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
        throw new Error(`Unexpected response status ${res.status}`);
      }
      setChallenge(json.paymentRequired);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not request payment quote");
    } finally {
      setBusy(false);
    }
  };

  const payAndVerifyWithWallet = async () => {
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      const accept = challenge.accepts[0];
      const sig = await wallet.sendDevnetSol(accept.payTo, BigInt(accept.amount));
      setTxSigInput(sig);
      await submitSettledRetry(sig);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment cancelled or failed");
      setBusy(false);
    }
  };

  const submitSettledRetry = async (sigOverride?: string) => {
    if (!challenge) return;
    const sig = (sigOverride ?? txSigInput).trim();
    if (!sig) {
      setError("Paste a confirmed test payment ID first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const accept = challenge.accepts[0];
      const headerVal = btoa(
        JSON.stringify({
          x402Version: 2,
          network: accept.network,
          payload: { txSignature: sig },
          accepted: accept,
        }),
      );
      const res = await fetch("/api/x402-verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": headerVal,
        },
        body: JSON.stringify(RECEIPT_PRESETS.agentActionDischarged.payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.reason || json?.error || "Payment check failed");
      setSettledResult(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification retry failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="max-w-3xl">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
          Revenue Splits &amp; Automated Pay
        </h1>
        <p className="mt-1.5 text-sm text-slate-300 leading-relaxed">
          Calculate clear royalty payouts for teams and creators, or try
          Arkhe&apos;s pay-per-verification flow built for automated software and
          AI agents.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Creator Royalty Calculator */}
        <div className="lg:col-span-6 panel p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">
                Creator Revenue Split Calculator
              </h2>
              <p className="text-xs text-slate-400">
                Divide earnings cleanly across collaborators and export a spreadsheet.
              </p>
            </div>
            <button
              type="button"
              onClick={exportCsv}
              className="btn-secondary !py-1.5 !px-3 !text-xs"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[140px]">
              <label className="block text-xs text-slate-400 mb-1">
                Total Revenue
              </label>
              <input
                type="number"
                step="1"
                value={grossAmount}
                onChange={(e) => setGrossAmount(e.target.value)}
                className="input-field"
              />
            </div>
            <div className="w-28">
              <label className="block text-xs text-slate-400 mb-1">Unit</label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="input-field"
              >
                <option value="SOL">SOL</option>
                <option value="USDC">USDC</option>
                <option value="USD">USD</option>
              </select>
            </div>
            <div className="pt-5">
              <span className={splitTotal === 100 ? "badge-pass" : "badge-fail"}>
                Sum: {splitTotal}%
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            {recipients.map((r, i) => {
              const payout = ((Number(grossAmount) || 0) * r.share) / 100;
              return (
                <div
                  key={i}
                  className="panel-muted p-3 grid grid-cols-12 gap-2 items-center text-xs"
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
                    className="col-span-5 bg-transparent font-medium text-slate-100 focus:outline-none"
                  />
                  <div className="col-span-3 relative">
                    <input
                      type="number"
                      min={0}
                      max={100}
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
                      className="input-field !py-1.5 text-right pr-6 text-xs"
                    />
                    <span className="pointer-events-none absolute right-2 top-2 text-[11px] text-slate-400">
                      %
                    </span>
                  </div>
                  <div className="col-span-3 text-right font-semibold text-[#D8C7FF]">
                    {payout.toFixed(2)} {unit}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRecipient(i)}
                    className="col-span-1 flex justify-center text-slate-500 hover:text-rose-400"
                    title="Remove row"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={addRecipient}
            className="btn-secondary !py-1.5 !px-3 !text-xs"
          >
            <Plus className="h-3.5 w-3.5" /> Add Contributor
          </button>
        </div>

        {/* Pay-per-Check Demo for AI Agents */}
        <div className="lg:col-span-6 panel p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Zap className="h-4 w-4 text-[#C4B5FD]" />
                Pay-Per-Check Demo (For AI Agents)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Instead of monthly subscriptions or API keys, software pays a
                tiny 0.005 test SOL fee only when it needs a cryptographic check.
              </p>
            </div>
            <span className="badge-brand">x402 Live</span>
          </div>

          <button
            type="button"
            onClick={triggerPayPerCheck}
            disabled={busy}
            className="btn-primary w-full"
          >
            <Play className="h-4 w-4" />
            Step 1 · Request a Verification Quote
          </button>

          {challenge && (
            <div className="space-y-3">
              <div className="panel-muted p-4 space-y-2 text-xs">
                <div className="font-semibold text-amber-200">
                  Payment Quote Received (HTTP 402)
                </div>
                <p className="text-slate-300 leading-relaxed">
                  To verify this AI action report, send{" "}
                  <strong>0.005 test SOL</strong> to the verifier address. Once
                  confirmed on Solana, Arkhe returns the full verification verdict
                  automatically.
                </p>
              </div>

              <button
                type="button"
                onClick={payAndVerifyWithWallet}
                disabled={busy || !wallet.address}
                className="btn-primary w-full !text-xs"
              >
                <Coins className="h-4 w-4" />
                {wallet.address
                  ? "Step 2 · Pay 0.005 test SOL & Get Verdict"
                  : "Connect Wallet to Try Live Test Payment"}
              </button>

              <div className="space-y-1.5 pt-1">
                <label className="block text-xs text-slate-400">
                  Already sent a test payment? Paste its receipt ID:
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={txSigInput}
                    onChange={(e) => setTxSigInput(e.target.value)}
                    placeholder="Paste Solana receipt ID…"
                    className="input-field font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => submitSettledRetry()}
                    disabled={busy || !txSigInput.trim()}
                    className="btn-secondary shrink-0 !text-xs"
                  >
                    Confirm
                  </button>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          {settledResult && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                Payment Verified &amp; Verdict Delivered!
              </div>
              <pre className="overflow-x-auto max-h-48 font-mono text-[11px] text-emerald-100">
                {JSON.stringify(settledResult, null, 2)}
              </pre>
            </div>
          )}

          {challenge && (
            <div className="border-t border-[#1F2344] pt-3">
              <button
                type="button"
                onClick={() => setShowTechPayload((v) => !v)}
                className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                {showTechPayload ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
                Inspect raw HTTP 402 header payload (Developers)
              </button>
              {showTechPayload && (
                <pre className="mt-2 panel-muted p-3 font-mono text-[11px] text-slate-300 overflow-x-auto max-h-48">
                  {JSON.stringify(challenge, null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
