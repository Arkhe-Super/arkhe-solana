import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import { hashFileLocally, truncateAddress } from "../lib/devnet";
import { useWallet } from "../lib/wallet";

interface SplitEntry {
  id: string;
  label: string;
  wallet: string;
  percent: number;
}

export default function RegisterWork() {
  const wallet = useWallet();
  const [fileName, setFileName] = useState<string>("");
  const [fileSize, setFileSize] = useState<number>(0);
  const [blake3Hex, setBlake3Hex] = useState<string>("");
  const [sha256Hex, setSha256Hex] = useState<string>("");
  const [hashMs, setHashMs] = useState<number>(0);
  const [hashing, setHashing] = useState(false);

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("ai-artifact");
  const [splits, setSplits] = useState<SplitEntry[]>([
    { id: "1", label: "Primary Author", wallet: "", percent: 100 },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<Record<string, unknown> | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const totalPercent = useMemo(
    () => splits.reduce((sum, s) => sum + (Number(s.percent) || 0), 0),
    [splits],
  );

  const onFileSelect = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setHashing(true);
    setTxSig(null);
    setVerifyResult(null);
    try {
      const res = await hashFileLocally(file);
      setFileName(file.name);
      setFileSize(res.sizeBytes);
      setBlake3Hex(res.blake3Hex);
      setSha256Hex(res.sha256Hex);
      setHashMs(res.durationMs);
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, ""));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Hashing failed");
    } finally {
      setHashing(false);
    }
  };

  const addSplit = () => {
    setSplits((prev) => [
      ...prev,
      { id: String(Date.now()), label: "Collaborator", wallet: "", percent: 0 },
    ]);
  };

  const updateSplit = (id: string, patch: Partial<SplitEntry>) => {
    setSplits((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const removeSplit = (id: string) => {
    setSplits((prev) => (prev.length > 1 ? prev.filter((s) => s.id !== id) : prev));
  };

  const memoPayload = useMemo(() => {
    if (!blake3Hex) return null;
    return {
      schema: "arkhe-proof/v1",
      algo: "BLAKE3",
      fingerprint: blake3Hex,
      sha256: sha256Hex,
      title: (title || fileName || "Untitled").slice(0, 64),
      category,
      wallet: wallet.address || undefined,
      splits: splits.map((s) => ({
        label: s.label.slice(0, 24),
        wallet: s.wallet || wallet.address || "",
        pct: Number(s.percent) || 0,
      })),
      ts: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    };
  }, [blake3Hex, sha256Hex, title, fileName, category, wallet.address, splits]);

  const handlePublishDevnet = async () => {
    setError(null);
    if (!memoPayload) {
      setError("Select a file first to compute its BLAKE3 + SHA-256 fingerprints.");
      return;
    }
    if (totalPercent !== 100) {
      setError(`Royalty splits must sum to exactly 100% (currently ${totalPercent}%).`);
      return;
    }
    if (!wallet.address) {
      await wallet.connect();
      return;
    }

    setSubmitting(true);
    try {
      const compactMemo = JSON.stringify({
        schema: "arkhe-proof/v1",
        algo: "BLAKE3",
        fingerprint: memoPayload.fingerprint,
        title: memoPayload.title,
        category: memoPayload.category,
        wallet: wallet.address,
        ts: memoPayload.ts,
      });
      const sig = await wallet.sendDevnetMemo(compactMemo);
      setTxSig(sig);

      // Immediately read back and verify via /api/verify!
      const verifyRes = await fetch(
        `/api/verify?signature=${encodeURIComponent(sig)}&fingerprint=${encodeURIComponent(memoPayload.fingerprint)}`,
      );
      const verifyJson = await verifyRes.json();
      setVerifyResult(verifyJson);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Devnet Memo transaction failed");
    } finally {
      setSubmitting(false);
    }
  };

  const downloadReceipt = () => {
    if (!memoPayload) return;
    const bundle = {
      ...memoPayload,
      network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      txSignature: txSig,
      explorerUrl: txSig
        ? `https://explorer.solana.com/tx/${txSig}?cluster=devnet`
        : null,
      verificationReadback: verifyResult,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `arkhe-proof-${memoPayload.fingerprint.slice(0, 12)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Register Work on Solana Devnet
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Files are hashed 100% locally in your browser using{" "}
          <code className="text-[#65F7C2]">BLAKE3</code> and{" "}
          <code className="text-[#65F7C2]">SHA-256</code>. Your bytes never leave
          your device — only the signed <code>arkhe-proof/v1</code> Memo record is
          anchored on Solana Devnet.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Left column: file drop & metadata */}
        <div className="lg:col-span-3 space-y-5">
          <div className="panel p-5 space-y-4">
            <label
              className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#243242] bg-[#080C11] p-8 text-center cursor-pointer transition hover:border-[#65F7C2]/60"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onFileSelect(e.dataTransfer.files?.[0] ?? null);
              }}
            >
              <FileUp className="h-8 w-8 text-[#65F7C2] mb-2" />
              <span className="text-sm font-medium">
                {hashing
                  ? "Computing BLAKE3 + SHA-256 locally…"
                  : fileName
                    ? `${fileName} (${fileSize.toLocaleString()} bytes · ${hashMs} ms)`
                    : "Drop any file here or click to select"}
              </span>
              <span className="mt-1 text-xs text-slate-400">
                Zero upload · Zero custody · Deterministic cryptographic fingerprint
              </span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => onFileSelect(e.target.files?.[0] ?? null)}
              />
            </label>

            {blake3Hex && (
              <div className="space-y-2 font-mono text-xs">
                <div className="panel-muted p-3">
                  <div className="text-slate-400 mb-1">BLAKE3 (Primary arkhe-proof/v1)</div>
                  <div className="break-all text-[#65F7C2]">{blake3Hex}</div>
                </div>
                <div className="panel-muted p-3">
                  <div className="text-slate-400 mb-1">SHA-256 (arkhe-receipt/v1 compat)</div>
                  <div className="break-all text-slate-200">{sha256Hex}</div>
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Work Title
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Dataset Release v1.0"
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="input-field"
                >
                  <option value="ai-artifact">AI Artifact / Model Output</option>
                  <option value="code">Source Code / Program</option>
                  <option value="media">Audio / Visual / Design</option>
                  <option value="document">Research / Legal / Spec</option>
                  <option value="dataset">Dataset</option>
                </select>
              </div>
            </div>
          </div>

          {/* Royalty Splits */}
          <div className="panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold">Beneficiary Splits</h2>
                <p className="text-xs text-slate-400">
                  Embedded in your portable JSON receipt. Total must equal 100%.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={totalPercent === 100 ? "badge-pass" : "badge-fail"}
                >
                  Sum: {totalPercent}%
                </span>
                <button
                  type="button"
                  onClick={addSplit}
                  className="btn-secondary !py-1 !px-2.5 !text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {splits.map((s) => (
                <div key={s.id} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    value={s.label}
                    onChange={(e) => updateSplit(s.id, { label: e.target.value })}
                    placeholder="Role / Name"
                    className="input-field col-span-4"
                  />
                  <input
                    type="text"
                    value={s.wallet}
                    onChange={(e) => updateSplit(s.id, { wallet: e.target.value })}
                    placeholder={wallet.address || "Solana Devnet wallet"}
                    className="input-field col-span-5 font-mono text-xs"
                  />
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={s.percent}
                    onChange={(e) =>
                      updateSplit(s.id, { percent: Number(e.target.value) })
                    }
                    className="input-field col-span-2 text-right font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => removeSplit(s.id)}
                    className="col-span-1 flex justify-center text-slate-500 hover:text-rose-400"
                    title="Remove split"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right column: On-chain publish & receipt preview */}
        <div className="lg:col-span-2 space-y-4">
          <div className="panel p-5 space-y-4">
            <h2 className="text-sm font-semibold">Solana Devnet Memo Record</h2>
            <pre className="panel-muted p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-60">
              {memoPayload
                ? JSON.stringify(memoPayload, null, 2)
                : "// Select a local file to generate arkhe-proof/v1 payload"}
            </pre>

            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={handlePublishDevnet}
                disabled={!blake3Hex || submitting || totalPercent !== 100}
                className="btn-primary w-full"
              >
                <Send className="h-4 w-4" />
                {submitting
                  ? "Signing & Confirming on Devnet…"
                  : wallet.address
                    ? "Sign & Anchor Memo on Devnet"
                    : "Connect Wallet to Anchor on Devnet"}
              </button>

              <button
                type="button"
                onClick={downloadReceipt}
                disabled={!blake3Hex}
                className="btn-secondary w-full"
              >
                <Download className="h-4 w-4" />
                Download Portable Proof JSON
              </button>
            </div>

            {txSig && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  Confirmed on Solana Devnet
                </div>
                <a
                  href={`https://explorer.solana.com/tx/${txSig}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[#65F7C2] hover:underline break-all"
                >
                  {truncateAddress(txSig, 12, 10)}
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                </a>
                {verifyResult && (
                  <div className="font-mono text-[11px] text-emerald-200">
                    /api/verify readback: verdict ={" "}
                    <strong>{String(verifyResult.verdict)}</strong> · slot{" "}
                    {String(verifyResult.slot)}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
