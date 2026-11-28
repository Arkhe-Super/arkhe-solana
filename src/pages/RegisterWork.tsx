import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileUp,
  HelpCircle,
  Lock,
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
  const [category, setCategory] = useState("creative-work");
  const [splits, setSplits] = useState<SplitEntry[]>([
    { id: "1", label: "Primary Creator", wallet: "", percent: 100 },
  ]);

  const [showTechnical, setShowTechnical] = useState(false);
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
      setError(err instanceof Error ? err.message : "Could not read file");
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

  const proofBundle = useMemo(() => {
    if (!blake3Hex) return null;
    return {
      schema: "arkhe-proof/v1",
      algo: "BLAKE3",
      fingerprint: blake3Hex,
      sha256: sha256Hex,
      title: (title || fileName || "Untitled Work").slice(0, 64),
      category,
      wallet: wallet.address || undefined,
      splits: splits.map((s) => ({
        label: s.label.slice(0, 24),
        wallet: s.wallet || wallet.address || "unassigned",
        pct: Number(s.percent) || 0,
      })),
      ts: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    };
  }, [blake3Hex, sha256Hex, title, fileName, category, wallet.address, splits]);

  const handlePublishPublicTimestamp = async () => {
    setError(null);
    if (!proofBundle) {
      setError("Choose a file first so Arkhe can create its digital fingerprint.");
      return;
    }
    if (totalPercent !== 100) {
      setError(`Revenue shares must add up to 100% (currently ${totalPercent}%).`);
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
        fingerprint: proofBundle.fingerprint,
        title: proofBundle.title,
        category: proofBundle.category,
        wallet: wallet.address,
        ts: proofBundle.ts,
      });
      const sig = await wallet.sendDevnetMemo(compactMemo);
      setTxSig(sig);

      const verifyRes = await fetch(
        `/api/verify?signature=${encodeURIComponent(sig)}&fingerprint=${encodeURIComponent(proofBundle.fingerprint)}`,
      );
      const verifyJson = await verifyRes.json();
      setVerifyResult(verifyJson);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not save public timestamp. Make sure your wallet is set to Solana Devnet.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const downloadCertificate = () => {
    if (!proofBundle) return;
    const bundle = {
      ...proofBundle,
      network: "Solana Devnet",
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
    a.download = `arkhe-certificate-${proofBundle.fingerprint.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="max-w-3xl">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
          Protect &amp; Timestamp a File
        </h1>
        <p className="mt-1.5 text-sm text-slate-300 leading-relaxed">
          Create a permanent digital proof that your document, image, music, code,
          or dataset existed in its exact form today.{" "}
          <strong className="text-white">Your file is never uploaded</strong> —
          everything happens privately inside your browser.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-5">
          {/* Step 1: Pick file */}
          <div className="panel p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Step 1 · Choose your file</h2>
              <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                <Lock className="h-3.5 w-3.5" /> Stays on your device
              </span>
            </div>

            <label
              className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#2C3159] bg-[#090B1A] p-8 text-center cursor-pointer transition hover:border-[#9366FF]/70 hover:bg-[#0D1026]"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onFileSelect(e.dataTransfer.files?.[0] ?? null);
              }}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#9366FF]/15 text-[#C4B5FD] mb-3">
                <FileUp className="h-6 w-6" />
              </div>
              <span className="text-sm font-semibold">
                {hashing
                  ? "Creating digital fingerprint…"
                  : fileName
                    ? `${fileName} (${(fileSize / 1024).toFixed(1)} KB)`
                    : "Drop any file here, or click to browse"}
              </span>
              <span className="mt-1 text-xs text-slate-400">
                Works with PDFs, images, audio, video, code, or datasets
              </span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => onFileSelect(e.target.files?.[0] ?? null)}
              />
            </label>

            {blake3Hex && (
              <div className="panel-muted p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" />
                    Unique Digital Fingerprint Ready ({hashMs} ms)
                  </span>
                </div>
                <div className="font-mono text-xs text-[#D8C7FF] break-all">
                  {blake3Hex}
                </div>
                <p className="text-[11px] text-slate-400">
                  Even changing a single comma or pixel in this file would produce
                  a completely different fingerprint.
                </p>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Title of your work
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Brand Guide v2 or Track Master"
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Type of work
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="input-field"
                >
                  <option value="creative-work">Design / Art / Media</option>
                  <option value="document">Document / Contract / Research</option>
                  <option value="ai-artifact">AI Output / Report</option>
                  <option value="code">Software / Source Code</option>
                  <option value="dataset">Dataset</option>
                </select>
              </div>
            </div>
          </div>

          {/* Step 2: Credit & revenue splits */}
          <div className="panel p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">
                  Step 2 · Credit &amp; Revenue Shares (Optional)
                </h2>
                <p className="text-xs text-slate-400">
                  List who contributed to this work so shares are recorded in your certificate.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={totalPercent === 100 ? "badge-pass" : "badge-fail"}>
                  Total: {totalPercent}%
                </span>
                <button
                  type="button"
                  onClick={addSplit}
                  className="btn-secondary !py-1.5 !px-2.5 !text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Person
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
                    placeholder="Name or Role"
                    className="input-field col-span-5"
                  />
                  <input
                    type="text"
                    value={s.wallet}
                    onChange={(e) => updateSplit(s.id, { wallet: e.target.value })}
                    placeholder="Optional payout address"
                    className="input-field col-span-4 text-xs"
                  />
                  <div className="col-span-2 relative">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={s.percent}
                      onChange={(e) =>
                        updateSplit(s.id, { percent: Number(e.target.value) })
                      }
                      className="input-field text-right pr-6"
                    />
                    <span className="pointer-events-none absolute right-2.5 top-2.5 text-xs text-slate-400">
                      %
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeSplit(s.id)}
                    className="col-span-1 flex justify-center text-slate-500 hover:text-rose-400"
                    title="Remove contributor"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Step 3: Save proof */}
        <div className="lg:col-span-5 space-y-4">
          <div className="panel p-5 space-y-4">
            <h2 className="text-sm font-semibold">Step 3 · Save your proof</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              You can download a free proof certificate immediately without any
              wallet, or anchor a permanent public timestamp on Solana&apos;s test
              network using Phantom or Solflare.
            </p>

            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                {error}
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handlePublishPublicTimestamp}
                disabled={!blake3Hex || submitting || totalPercent !== 100}
                className="btn-primary w-full"
              >
                <Send className="h-4 w-4" />
                {submitting
                  ? "Saving Public Timestamp…"
                  : wallet.address
                    ? "Save Public Timestamp on Solana"
                    : "Connect Wallet for Public Timestamp"}
              </button>

              <button
                type="button"
                onClick={downloadCertificate}
                disabled={!blake3Hex}
                className="btn-secondary w-full"
              >
                <Download className="h-4 w-4" />
                Download Free Proof Certificate (No Wallet Needed)
              </button>
            </div>

            {!wallet.address && (
              <div className="panel-muted p-3 flex items-start gap-2 text-xs text-slate-400">
                <HelpCircle className="h-4 w-4 text-[#C4B5FD] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-200">New to wallets?</strong> A
                  wallet works like a digital signature pen. Install{" "}
                  <a
                    href="https://phantom.app/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#C4B5FD] hover:underline"
                  >
                    Phantom
                  </a>{" "}
                  and switch to Testnet/Devnet mode to try public timestamps for free.
                </span>
              </div>
            )}

            {txSig && (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  Public Timestamp Confirmed!
                </div>
                <p className="text-slate-200">
                  Your file&apos;s fingerprint is now permanently recorded and
                  independently verifiable.
                </p>
                <a
                  href={`https://explorer.solana.com/tx/${txSig}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[#C4B5FD] hover:underline"
                >
                  View receipt {truncateAddress(txSig, 10, 8)}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                {verifyResult && (
                  <div className="text-[11px] text-emerald-200">
                    Automatic check: <strong>{String(verifyResult.verdict)}</strong>
                  </div>
                )}
              </div>
            )}

            {/* Collapsible Technical Details */}
            <div className="border-t border-[#1F2344] pt-3">
              <button
                type="button"
                onClick={() => setShowTechnical((v) => !v)}
                className="flex w-full items-center justify-between text-xs text-slate-400 hover:text-slate-200"
              >
                <span>Technical details (developers)</span>
                {showTechnical ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
              {showTechnical && (
                <div className="mt-3 space-y-2">
                  {sha256Hex && (
                    <div className="panel-muted p-2.5 font-mono text-[11px] break-all text-slate-300">
                      <span className="text-slate-400">SHA-256: </span>
                      {sha256Hex}
                    </div>
                  )}
                  <pre className="panel-muted p-3 font-mono text-[11px] text-slate-300 overflow-x-auto max-h-52">
                    {proofBundle
                      ? JSON.stringify(proofBundle, null, 2)
                      : "// Choose a file to inspect the arkhe-proof/v1 record"}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
