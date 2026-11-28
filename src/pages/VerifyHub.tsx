import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCheck2,
  Search,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import { hashFileLocally, truncateAddress } from "../lib/devnet";
import { RECEIPT_PRESETS, VERIFIED_DEVNET_EVIDENCE } from "../lib/fixtures";

type TabKey = "proof-check" | "ai-check";

interface TxVerifyResponse {
  verified: boolean;
  verdict: string;
  signature: string;
  explorerUrl: string;
  slot: number;
  blockTimeIso: string | null;
  feePayer: string | null;
  txStatus: string;
  checks: Record<string, string>;
  proof: Record<string, unknown> | null;
  arkheGuard: {
    invoked: boolean;
    events: unknown[];
  };
}

interface ReceiptVerdict {
  receipt_id: string;
  kind: string;
  overall: "PASS" | "INCONCLUSIVE" | "FAIL";
  components: Record<string, string>;
  notes?: string[];
}

const HUMAN_PRESET_INFO: Record<
  keyof typeof RECEIPT_PRESETS,
  { title: string; subtitle: string; badge: string }
> = {
  agentActionDischarged: {
    title: "Verified AI Output",
    subtitle: "An AI created a result and an independent checker confirmed it.",
    badge: "Expected: Authentic",
  },
  agentActionInconclusive: {
    title: "Unchecked AI Output",
    subtitle: "The AI signed its output, but nobody independently checked it yet.",
    badge: "Expected: Needs Review",
  },
  admissionPass: {
    title: "Timestamped Document",
    subtitle: "A record whose file and rules match their original fingerprints.",
    badge: "Expected: Authentic",
  },
  anchorPending: {
    title: "Pending Public Seal",
    subtitle: "Created locally, still waiting for a confirmed public ledger anchor.",
    badge: "Expected: Pending",
  },
};

function verdictLabel(overall: string) {
  if (overall === "PASS") return "Authentic & Verified";
  if (overall === "FAIL") return "Mismatch / Tampered";
  return "Incomplete — Needs Review";
}

function badgeClass(val: string): string {
  if (val === "PASS" || val === "CONFIRMED") return "badge-pass";
  if (val === "FAIL") return "badge-fail";
  if (val === "INCONCLUSIVE") return "badge-warn";
  return "badge-muted";
}

export default function VerifyHub() {
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<TabKey>("proof-check");

  // Tab A: Proof ID / File verification
  const [signature, setSignature] = useState(
    searchParams.get("sig") || VERIFIED_DEVNET_EVIDENCE[2].signature,
  );
  const [expectedHash, setExpectedHash] = useState("");
  const [checkedFileName, setCheckedFileName] = useState("");
  const [txLoading, setTxLoading] = useState(false);
  const [txResult, setTxResult] = useState<TxVerifyResponse | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [showTxTech, setShowTxTech] = useState(false);

  // Tab B: AI Action & Receipt Verification
  const [presetKey, setPresetKey] =
    useState<keyof typeof RECEIPT_PRESETS>("agentActionDischarged");
  const [receiptJson, setReceiptJson] = useState(() =>
    JSON.stringify(RECEIPT_PRESETS.agentActionDischarged.payload, null, 2),
  );
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [verdict, setVerdict] = useState<ReceiptVerdict | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [tampered, setTampered] = useState(false);
  const [showReceiptTech, setShowReceiptTech] = useState(false);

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
      if (!res.ok) throw new Error(json?.error || "Could not verify that receipt ID");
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
      setTab("proof-check");
      runTxVerify(urlSig);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const onDropFileForHash = async (file: File | null) => {
    if (!file) return;
    const h = await hashFileLocally(file);
    setExpectedHash(h.blake3Hex);
    setCheckedFileName(file.name);
  };

  const selectPreset = async (key: keyof typeof RECEIPT_PRESETS) => {
    setPresetKey(key);
    setTampered(false);
    setReceiptError(null);
    const nextJson = JSON.stringify(RECEIPT_PRESETS[key].payload, null, 2);
    setReceiptJson(nextJson);
    await runReceiptVerify(nextJson);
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
      if (!res.ok) throw new Error(json?.detail || json?.error || "Check failed");
      setVerdict(json.verdict);
    } catch (err) {
      setReceiptError(err instanceof Error ? err.message : "Could not check receipt");
    } finally {
      setReceiptLoading(false);
    }
  };

  const tamperOneByte = async () => {
    try {
      const parsed = JSON.parse(receiptJson);
      if (typeof parsed.output_sha256 === "string") {
        parsed.output_sha256 =
          (parsed.output_sha256.startsWith("0") ? "1" : "0") +
          parsed.output_sha256.slice(1);
      } else if (typeof parsed.subject_sha256 === "string") {
        parsed.subject_sha256 =
          (parsed.subject_sha256.startsWith("0") ? "1" : "0") +
          parsed.subject_sha256.slice(1);
      } else if (typeof parsed.commit_id === "string") {
        parsed.commit_id =
          (parsed.commit_id.startsWith("0") ? "1" : "0") +
          parsed.commit_id.slice(1);
      }
      const next = JSON.stringify(parsed, null, 2);
      setReceiptJson(next);
      setTampered(true);
      await runReceiptVerify(next);
    } catch {
      setReceiptError("Could not simulate tampering on this JSON");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            Verify Authenticity
          </h1>
          <p className="mt-1.5 text-sm text-slate-300">
            Check any public timestamp or test how Arkhe catches altered files
            and unverified AI outputs — no wallet or account required.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-[#24284D] bg-[#0B0E20] p-1">
          <button
            type="button"
            onClick={() => setTab("proof-check")}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === "proof-check"
                ? "bg-[#9366FF] text-white"
                : "text-slate-300 hover:text-white"
            }`}
          >
            Check a Public Proof
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("ai-check");
              if (!verdict) runReceiptVerify();
            }}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === "ai-check"
                ? "bg-[#9366FF] text-white"
                : "text-slate-300 hover:text-white"
            }`}
          >
            Check an AI Output
          </button>
        </div>
      </div>

      {tab === "proof-check" ? (
        <div className="space-y-5">
          <div className="panel p-5 space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Public Proof ID (Solana Receipt Signature)
                </label>
                <input
                  type="text"
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                  placeholder="Paste any Solana proof ID…"
                  className="input-field font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Optional: Compare Against a Local File
                </label>
                <label className="btn-secondary w-full cursor-pointer !justify-start">
                  <FileCheck2 className="h-4 w-4 text-[#C4B5FD]" />
                  <span className="truncate text-xs">
                    {checkedFileName || "Choose file to compare…"}
                  </span>
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => onDropFileForHash(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400">Try a real live record:</span>
                {[
                  { label: "AI Safe Payment", ev: VERIFIED_DEVNET_EVIDENCE[2] },
                  { label: "Audit Seal", ev: VERIFIED_DEVNET_EVIDENCE[3] },
                  { label: "Verified AI Action", ev: VERIFIED_DEVNET_EVIDENCE[4] },
                ].map((item) => (
                  <button
                    key={item.ev.id}
                    type="button"
                    onClick={() => {
                      setSignature(item.ev.signature);
                      runTxVerify(item.ev.signature);
                    }}
                    className="rounded-lg border border-[#2B2F59] bg-[#10142D] px-3 py-1.5 text-xs text-slate-200 hover:border-[#9366FF] hover:text-[#D8C7FF] transition"
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => runTxVerify()}
                disabled={txLoading || !signature.trim()}
                className="btn-primary"
              >
                <Search className="h-4 w-4" />
                {txLoading ? "Checking Public Ledger…" : "Verify Now"}
              </button>
            </div>
          </div>

          {txError && (
            <div className="panel border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
              {txError}
            </div>
          )}

          {txResult && (
            <div className="panel p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {txResult.verified ? (
                    <CheckCircle2 className="h-8 w-8 text-emerald-400" />
                  ) : (
                    <XCircle className="h-8 w-8 text-rose-400" />
                  )}
                  <div>
                    <div className="text-lg font-bold">
                      {verdictLabel(txResult.verdict)}
                    </div>
                    <div className="text-xs text-slate-400">
                      Confirmed on Solana Test Network
                      {txResult.blockTimeIso
                        ? ` · ${new Date(txResult.blockTimeIso).toLocaleString()}`
                        : ""}
                    </div>
                  </div>
                </div>
                <a
                  href={txResult.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-secondary !py-1.5 !px-3 !text-xs"
                >
                  Open Public Ledger <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="panel-muted p-3.5 space-y-1">
                  <div className="text-xs text-slate-400">Record Status</div>
                  <div className="text-sm font-semibold text-emerald-300">
                    {txResult.txStatus === "CONFIRMED"
                      ? "Confirmed & Permanent"
                      : "Failed"}
                  </div>
                </div>
                <div className="panel-muted p-3.5 space-y-1">
                  <div className="text-xs text-slate-400">Signed By</div>
                  <div className="font-mono text-xs text-slate-200">
                    {txResult.feePayer ? truncateAddress(txResult.feePayer, 8, 8) : "—"}
                  </div>
                </div>
                <div className="panel-muted p-3.5 space-y-1">
                  <div className="text-xs text-slate-400">Protection Type</div>
                  <div className="text-sm font-semibold text-[#D8C7FF]">
                    {txResult.arkheGuard?.invoked
                      ? "Arkhe AI Safety Vault"
                      : txResult.proof
                        ? "File Timestamp Proof"
                        : "Public Ledger Record"}
                  </div>
                </div>
              </div>

              <div className="border-t border-[#1F2344] pt-3">
                <button
                  type="button"
                  onClick={() => setShowTxTech((v) => !v)}
                  className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
                >
                  {showTxTech ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                  Show technical breakdown
                </button>
                {showTxTech && (
                  <pre className="mt-3 panel-muted p-3 font-mono text-[11px] text-slate-300 overflow-x-auto max-h-64">
                    {JSON.stringify(txResult, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Scenarios */}
          <div className="lg:col-span-5 space-y-4">
            <div className="panel p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold">
                  Pick a scenario to test
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  See how Arkhe distinguishes verified work from unchecked AI
                  claims or tampered data.
                </p>
              </div>

              <div className="space-y-2.5">
                {(Object.keys(RECEIPT_PRESETS) as Array<keyof typeof RECEIPT_PRESETS>).map(
                  (key) => {
                    const info = HUMAN_PRESET_INFO[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => selectPreset(key)}
                        className={`w-full rounded-xl border p-3.5 text-left transition ${
                          presetKey === key
                            ? "border-[#9366FF] bg-[#9366FF]/15"
                            : "border-[#21254A] bg-[#0A0C1D] hover:border-[#3A3F73]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-white">
                            {info.title}
                          </span>
                          <span className="badge-muted text-[11px]">
                            {info.badge}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">
                          {info.subtitle}
                        </p>
                      </button>
                    );
                  },
                )}
              </div>

              <div className="flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => runReceiptVerify()}
                  disabled={receiptLoading}
                  className="btn-primary w-full"
                >
                  <Sparkles className="h-4 w-4" />
                  {receiptLoading ? "Checking…" : "Run Verification"}
                </button>
                <button
                  type="button"
                  onClick={tamperOneByte}
                  disabled={receiptLoading}
                  className="btn-secondary w-full !border-rose-500/40 !text-rose-200 hover:!bg-rose-500/15"
                >
                  <ShieldAlert className="h-4 w-4" />
                  Simulate Tampering (Change 1 Character)
                </button>
              </div>

              {receiptError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                  {receiptError}
                </div>
              )}
            </div>
          </div>

          {/* Human Verdict Card */}
          <div className="lg:col-span-7 space-y-4">
            <div className="panel p-6 space-y-5">
              {verdict ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1F2344] pb-4">
                    <div className="flex items-center gap-3">
                      {verdict.overall === "PASS" ? (
                        <CheckCircle2 className="h-9 w-9 text-emerald-400" />
                      ) : verdict.overall === "FAIL" ? (
                        <XCircle className="h-9 w-9 text-rose-400" />
                      ) : (
                        <AlertTriangle className="h-9 w-9 text-amber-300" />
                      )}
                      <div>
                        <div className="text-xl font-bold">
                          {verdictLabel(verdict.overall)}
                        </div>
                        <div className="text-xs text-slate-400">
                          {verdict.overall === "PASS"
                            ? "All signatures, files, and independent checks match."
                            : verdict.overall === "FAIL"
                              ? "Something was altered after signing — do not trust this file."
                              : "Signed, but an independent check or public seal is still missing."}
                        </div>
                      </div>
                    </div>
                    <span className={badgeClass(verdict.overall)}>
                      {verdict.overall}
                    </span>
                  </div>

                  {tampered && (
                    <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-100 leading-relaxed">
                      <strong>Tamper caught immediately:</strong> Even though the
                      original signature is genuine, Arkhe compared the actual
                      file fingerprint and caught the 1-character change right away.
                    </div>
                  )}

                  {/* Plain summary of key checks */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[
                      { key: "signature", label: "Digital Signature" },
                      { key: "signer", label: "Trusted Issuer" },
                      { key: "output", label: "Output Integrity" },
                      { key: "llm_output", label: "Independent AI Check" },
                      { key: "subject", label: "Document Integrity" },
                      { key: "anchor", label: "Public Ledger Seal" },
                    ]
                      .filter(
                        (item) =>
                          verdict.components[item.key] &&
                          verdict.components[item.key] !== "NOT_APPLICABLE",
                      )
                      .map((item) => (
                        <div
                          key={item.key}
                          className="panel-muted p-3.5 flex items-center justify-between gap-2"
                        >
                          <span className="text-xs font-medium text-slate-200">
                            {item.label}
                          </span>
                          <span className={badgeClass(verdict.components[item.key])}>
                            {verdict.components[item.key]}
                          </span>
                        </div>
                      ))}
                  </div>

                  {verdict.notes && verdict.notes.length > 0 && (
                    <div className="panel-muted p-4 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-200">
                        Explanation
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-slate-300">
                        {verdict.notes.map((n, i) => (
                          <li key={i}>{n}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Technical drawer */}
                  <div className="border-t border-[#1F2344] pt-3 space-y-3">
                    <button
                      type="button"
                      onClick={() => setShowReceiptTech((v) => !v)}
                      className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
                    >
                      {showReceiptTech ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                      Inspect raw JSON receipt &amp; all 19 technical components
                    </button>

                    {showReceiptTech && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {Object.entries(verdict.components).map(([c, st]) => (
                            <div
                              key={c}
                              className="panel-muted px-2.5 py-1.5 flex items-center justify-between text-[11px] font-mono"
                            >
                              <span className="text-slate-400">{c}</span>
                              <span className={badgeClass(st)}>{st}</span>
                            </div>
                          ))}
                        </div>
                        <textarea
                          rows={10}
                          value={receiptJson}
                          onChange={(e) => {
                            setReceiptJson(e.target.value);
                            setTampered(false);
                          }}
                          className="input-field font-mono text-[11px]"
                        />
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="py-12 text-center text-sm text-slate-400">
                  Choose any scenario on the left to see a live verification result.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
