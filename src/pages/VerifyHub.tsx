import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { hashFileLocally } from "../lib/devnet";
import { RECEIPT_PRESETS, VERIFIED_DEVNET_EVIDENCE } from "../lib/fixtures";

type TabKey = "solana-tx" | "receipt-v1";

interface TxVerifyResponse {
  verified: boolean;
  verdict: string;
  network: string;
  signature: string;
  explorerUrl: string;
  slot: number;
  blockTimeIso: string | null;
  feePayer: string | null;
  txStatus: string;
  computeUnitsConsumed: number | null;
  checks: Record<string, string>;
  proof: Record<string, unknown> | null;
  arkheGuard: {
    programId: string;
    invoked: boolean;
    events: unknown[];
  };
  notes?: string[];
  error?: string;
}

interface ReceiptVerdict {
  schema: string;
  receipt_id: string;
  kind: string;
  overall: "PASS" | "INCONCLUSIVE" | "FAIL";
  components: Record<string, string>;
  persistence: string;
  notes?: string[];
}

function badgeClass(val: string): string {
  if (val === "PASS" || val === "CONFIRMED") return "badge-pass";
  if (val === "FAIL") return "badge-fail";
  if (val === "INCONCLUSIVE") return "badge-warn";
  return "badge-muted";
}

export default function VerifyHub() {
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<TabKey>("solana-tx");

  // Tab A: Solana Devnet tx + file fingerprint
  const [signature, setSignature] = useState(
    searchParams.get("sig") || VERIFIED_DEVNET_EVIDENCE[2].signature,
  );
  const [expectedHash, setExpectedHash] = useState("");
  const [txLoading, setTxLoading] = useState(false);
  const [txResult, setTxResult] = useState<TxVerifyResponse | null>(null);
  const [txError, setTxError] = useState<string | null>(null);

  // Tab B: arkhe-receipt/v1 verifier
  const [presetKey, setPresetKey] =
    useState<keyof typeof RECEIPT_PRESETS>("agentActionDischarged");
  const [receiptJson, setReceiptJson] = useState(() =>
    JSON.stringify(RECEIPT_PRESETS.agentActionDischarged.payload, null, 2),
  );
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [verdict, setVerdict] = useState<ReceiptVerdict | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [tampered, setTampered] = useState(false);

  const runTxVerify = async (sigToCheck?: string, hashToCheck?: string) => {
    const s = (sigToCheck ?? signature).trim();
    const h = (hashToCheck ?? expectedHash).trim();
    if (!s) return;
    setTxLoading(true);
    setTxError(null);
    setTxResult(null);
    try {
      const qs = new URLSearchParams({ signature: s });
      if (h) qs.set("fingerprint", h);
      const res = await fetch(`/api/verify?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || json?.detail || "Verify failed");
      setTxResult(json);
    } catch (err) {
      setTxError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setTxLoading(false);
    }
  };

  useEffect(() => {
    const urlSig = searchParams.get("sig");
    if (urlSig) {
      setSignature(urlSig);
      setTab("solana-tx");
      runTxVerify(urlSig);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const onDropFileForHash = async (file: File | null) => {
    if (!file) return;
    const h = await hashFileLocally(file);
    setExpectedHash(h.blake3Hex);
  };

  const selectPreset = (key: keyof typeof RECEIPT_PRESETS) => {
    setPresetKey(key);
    setTampered(false);
    setVerdict(null);
    setReceiptError(null);
    setReceiptJson(JSON.stringify(RECEIPT_PRESETS[key].payload, null, 2));
  };

  const runReceiptVerify = async (rawJson?: string) => {
    setReceiptLoading(true);
    setReceiptError(null);
    try {
      const parsed = JSON.parse(rawJson ?? receiptJson);
      const res = await fetch("/api/receipt-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail || json?.error || "Verify error");
      setVerdict(json.verdict);
    } catch (err) {
      setReceiptError(err instanceof Error ? err.message : "Invalid JSON or error");
    } finally {
      setReceiptLoading(false);
    }
  };

  const tamperOneByte = async () => {
    try {
      const parsed = JSON.parse(receiptJson);
      if (typeof parsed.output_sha256 === "string") {
        const flipped =
          (parsed.output_sha256.startsWith("0") ? "1" : "0") +
          parsed.output_sha256.slice(1);
        parsed.output_sha256 = flipped;
      } else if (typeof parsed.subject_sha256 === "string") {
        const flipped =
          (parsed.subject_sha256.startsWith("0") ? "1" : "0") +
          parsed.subject_sha256.slice(1);
        parsed.subject_sha256 = flipped;
      } else if (typeof parsed.commit_id === "string") {
        const flipped =
          (parsed.commit_id.startsWith("0") ? "1" : "0") +
          parsed.commit_id.slice(1);
        parsed.commit_id = flipped;
      }
      const next = JSON.stringify(parsed, null, 2);
      setReceiptJson(next);
      setTampered(true);
      await runReceiptVerify(next);
    } catch {
      setReceiptError("Could not parse JSON to tamper");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Verify Hub</h1>
          <p className="mt-1 text-sm text-slate-400">
            Verify live Solana Devnet transactions (Memo <code>arkhe-proof/v1</code>{" "}
            &amp; Guard Vault events) or recompute full 19-component{" "}
            <code>arkhe-receipt/v1</code> verdicts.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[#1E2A38] bg-[#0B1016] p-1">
          <button
            type="button"
            onClick={() => setTab("solana-tx")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
              tab === "solana-tx"
                ? "bg-[#65F7C2] text-[#06110D]"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Solana Devnet Tx / File
          </button>
          <button
            type="button"
            onClick={() => setTab("receipt-v1")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
              tab === "receipt-v1"
                ? "bg-[#65F7C2] text-[#06110D]"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            arkhe-receipt/v1 Verifier
          </button>
        </div>
      </div>

      {tab === "solana-tx" ? (
        <div className="space-y-5">
          <div className="panel p-5 space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="md:col-span-2">
                <label className="block text-xs text-slate-400 mb-1">
                  Solana Devnet Transaction Signature
                </label>
                <input
                  type="text"
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                  placeholder="Paste confirmed Solana Devnet signature…"
                  className="input-field font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Optional File Fingerprint (BLAKE3 / SHA-256)
                </label>
                <input
                  type="text"
                  value={expectedHash}
                  onChange={(e) => setExpectedHash(e.target.value)}
                  placeholder="64-char hex or drop file below"
                  className="input-field font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400">Live Devnet examples:</span>
                {VERIFIED_DEVNET_EVIDENCE.slice(2, 6).map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      setSignature(ev.signature);
                      runTxVerify(ev.signature);
                    }}
                    className="rounded-md border border-[#243242] bg-[#0B1118] px-2.5 py-1 text-[11px] text-slate-300 hover:border-[#65F7C2]/50 hover:text-[#65F7C2]"
                  >
                    {ev.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label className="btn-secondary !py-1.5 !px-3 !text-xs cursor-pointer">
                  <FileCheck2 className="h-3.5 w-3.5" />
                  Hash Local File
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => onDropFileForHash(e.target.files?.[0] ?? null)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => runTxVerify()}
                  disabled={txLoading || !signature.trim()}
                  className="btn-primary !py-1.5"
                >
                  <Search className="h-4 w-4" />
                  {txLoading ? "Querying Devnet…" : "Verify on Devnet"}
                </button>
              </div>
            </div>
          </div>

          {txError && (
            <div className="panel border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
              {txError}
            </div>
          )}

          {txResult && (
            <div className="panel p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1A2430] pb-3">
                <div className="flex items-center gap-3">
                  <span className={badgeClass(txResult.verdict)}>
                    VERDICT: {txResult.verdict}
                  </span>
                  <span className="font-mono text-xs text-slate-400">
                    Slot {txResult.slot?.toLocaleString()} ·{" "}
                    {txResult.blockTimeIso || "confirmed"}
                  </span>
                </div>
                <a
                  href={txResult.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-[#65F7C2] hover:underline"
                >
                  Solana Explorer <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {Object.entries(txResult.checks).map(([k, v]) => (
                  <div key={k} className="panel-muted p-2.5 space-y-1">
                    <div className="font-mono text-[10px] uppercase text-slate-400">
                      {k}
                    </div>
                    <span className={badgeClass(v)}>{v}</span>
                  </div>
                ))}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="panel-muted p-3 space-y-1 text-xs font-mono">
                  <div className="text-slate-400">Transaction Metadata</div>
                  <div>Fee Payer: {txResult.feePayer || "—"}</div>
                  <div>Status: {txResult.txStatus}</div>
                  <div>
                    Compute Units:{" "}
                    {txResult.computeUnitsConsumed?.toLocaleString() ?? "—"}
                  </div>
                  <div>
                    Arkhe Guard Invoked:{" "}
                    {txResult.arkheGuard?.invoked ? "YES (7QC5jYYP…)" : "NO"}
                  </div>
                </div>

                <div className="panel-muted p-3 space-y-1 text-xs font-mono">
                  <div className="text-slate-400">
                    {txResult.arkheGuard?.events?.length
                      ? "Arkhe Guard On-Chain Events"
                      : "Parsed Memo Proof (arkhe-proof/v1)"}
                  </div>
                  <pre className="overflow-x-auto max-h-40 text-[11px] text-emerald-200">
                    {JSON.stringify(
                      txResult.arkheGuard?.events?.length
                        ? txResult.arkheGuard.events
                        : txResult.proof || { note: "No arkhe-proof/v1 memo in tx" },
                      null,
                      2,
                    )}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="panel p-5 space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Real Gate 0 Cryptographic Fixtures
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {(Object.keys(RECEIPT_PRESETS) as Array<keyof typeof RECEIPT_PRESETS>).map(
                  (key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => selectPreset(key)}
                      className={`rounded-lg border p-2.5 text-left text-xs transition ${
                        presetKey === key
                          ? "border-[#65F7C2]/60 bg-[#65F7C2]/10 text-slate-100"
                          : "border-[#1E2A38] bg-[#090E14] text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      <div className="font-semibold">{RECEIPT_PRESETS[key].label}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {RECEIPT_PRESETS[key].description}
                      </div>
                    </button>
                  ),
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Verification Request JSON (POST /api/receipt-verify)
              </label>
              <textarea
                rows={14}
                value={receiptJson}
                onChange={(e) => {
                  setReceiptJson(e.target.value);
                  setTampered(false);
                }}
                className="input-field font-mono text-[11px]"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => runReceiptVerify()}
                disabled={receiptLoading}
                className="btn-primary"
              >
                <Sparkles className="h-4 w-4" />
                {receiptLoading ? "Recomputing…" : "Verify arkhe-receipt/v1"}
              </button>
              <button
                type="button"
                onClick={tamperOneByte}
                disabled={receiptLoading}
                className="btn-secondary !border-rose-500/40 !text-rose-300 hover:!bg-rose-500/10"
              >
                <ShieldAlert className="h-4 w-4" />
                Tamper 1 Byte &amp; Re-verify
              </button>
            </div>

            {receiptError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                {receiptError}
              </div>
            )}
          </div>

          <div className="panel p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#1A2430] pb-3">
              <h2 className="text-sm font-semibold">
                19-Component Verdict (arkhe-verdict/v1)
              </h2>
              {verdict && (
                <span className={badgeClass(verdict.overall)}>
                  OVERALL: {verdict.overall}
                </span>
              )}
            </div>

            {tampered && verdict && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  1-byte tamper detected: the Ed25519 <code>signature</code> stays{" "}
                  <strong>PASS</strong> (receipt is authentic), while the bound
                  digest component flips to <strong>FAIL</strong> — proving Arkhe
                  never blindly trusts signatures without byte recomputation.
                </span>
              </div>
            )}

            {verdict ? (
              <div className="space-y-4">
                <div className="panel-muted p-3 font-mono text-xs space-y-1">
                  <div>
                    kind: <span className="text-[#65F7C2]">{verdict.kind}</span>
                  </div>
                  <div className="break-all">
                    receipt_id:{" "}
                    <span className="text-slate-300">{verdict.receipt_id}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {Object.entries(verdict.components).map(([comp, state]) => (
                    <div
                      key={comp}
                      className="panel-muted px-2.5 py-2 flex items-center justify-between gap-1"
                    >
                      <span className="font-mono text-[11px] text-slate-300">
                        {comp}
                      </span>
                      <span className={badgeClass(state)}>{state}</span>
                    </div>
                  ))}
                </div>

                {verdict.notes && verdict.notes.length > 0 && (
                  <div className="panel-muted p-3 space-y-1">
                    <div className="text-xs font-semibold text-slate-300">
                      Notes
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-slate-400">
                      {verdict.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-sm text-slate-400 space-y-2">
                <CheckCircle2 className="h-8 w-8 mx-auto text-slate-600" />
                <p>
                  Select any fixture on the left and click{" "}
                  <strong>Verify arkhe-receipt/v1</strong> to inspect the full
                  19-component verdict.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
