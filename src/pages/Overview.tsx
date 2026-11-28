import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Coins,
  ExternalLink,
  FileCheck2,
  Fingerprint,
  Lock,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import ArkheLogo from "../components/ArkheLogo";
import { VERIFIED_DEVNET_EVIDENCE } from "../lib/fixtures";

interface StatusSummary {
  verified: boolean;
  slot: number;
  program?: { executable: boolean };
  vault?: { vaultSolBalanceSol: number; initialized: boolean };
}

export default function Overview() {
  const [status, setStatus] = useState<StatusSummary | null>(null);

  useEffect(() => {
    fetch("/api/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setStatus(data);
      })
      .catch(() => null);
  }, []);

  return (
    <div className="space-y-10">
      {/* Hero Section */}
      <section className="panel relative overflow-hidden p-7 sm:p-11">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#9366FF]/15 blur-3xl" />
        <div className="relative grid gap-8 lg:grid-cols-12 items-center">
          <div className="lg:col-span-8 space-y-5">
            <div className="inline-flex items-center gap-2 badge-brand">
              <Sparkles className="h-3.5 w-3.5" />
              No crypto knowledge needed to start
            </div>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.1]">
              Prove your work is yours — and keep AI agents safe.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
              Arkhe lets anyone create a tamper-proof digital timestamp for a
              file without uploading it, verify whether an AI output was actually
              checked, and give AI assistants a strict spending allowance instead
              of your main wallet.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link to="/register" className="btn-primary">
                Protect a File <ArrowRight className="h-4 w-4" />
              </Link>
              <Link to="/verify" className="btn-secondary">
                Verify Authenticity
              </Link>
              <Link to="/guard" className="btn-secondary">
                Explore AI Safety Vault
              </Link>
              <Link to="/docs" className="btn-secondary">
                <BookOpen className="h-4 w-4" /> Read the Guide
              </Link>
            </div>
          </div>

          <div className="lg:col-span-4 flex flex-col items-center justify-center gap-4 panel-muted p-6 text-center">
            <ArkheLogo size={88} showWordmark={false} />
            <div className="space-y-1">
              <div className="text-sm font-bold tracking-[0.22em] uppercase">
                ARKHE
              </div>
              <div className="text-xs text-slate-400">
                Provenance · Royalties · AI Safety
              </div>
            </div>
            <div className="w-full border-t border-[#1F2344] pt-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Network Status</span>
                <span className={status?.verified ? "badge-pass" : "badge-muted"}>
                  {status?.verified ? "Live & Verified" : "Connecting…"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Safety Vault</span>
                <span className="font-medium text-slate-200">
                  {status?.vault?.initialized
                    ? `${status.vault.vaultSolBalanceSol.toFixed(3)} test SOL protected`
                    : "Active"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Plain-English Value Cards */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              What you can do with Arkhe
            </h2>
            <p className="text-sm text-slate-400">
              Built for creators, teams, and developers — try every tool in seconds.
            </p>
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          <Link
            to="/register"
            className="panel p-5 space-y-3 transition hover:border-[#9366FF]/60 group"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#9366FF]/15 text-[#C4B5FD]">
              <Fingerprint className="h-5 w-5" />
            </div>
            <h3 className="text-base font-semibold group-hover:text-[#C4B5FD] transition">
              1. Protect a File
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Generate a unique digital fingerprint right inside your browser.
              Your file stays private on your computer while its proof is locked
              in time.
            </p>
            <div className="text-xs font-medium text-[#C4B5FD] inline-flex items-center gap-1 pt-1">
              Timestamp a file <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </Link>

          <Link
            to="/verify"
            className="panel p-5 space-y-3 transition hover:border-[#9366FF]/60 group"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
              <FileCheck2 className="h-5 w-5" />
            </div>
            <h3 className="text-base font-semibold group-hover:text-[#C4B5FD] transition">
              2. Verify Anything
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Check if a document or AI-generated result matches its original
              proof. Change even a single letter and Arkhe catches it instantly.
            </p>
            <div className="text-xs font-medium text-[#C4B5FD] inline-flex items-center gap-1 pt-1">
              Run a live check <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </Link>

          <Link
            to="/guard"
            className="panel p-5 space-y-3 transition hover:border-[#9366FF]/60 group"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#9366FF]/15 text-[#C4B5FD]">
              <Lock className="h-5 w-5" />
            </div>
            <h3 className="text-base font-semibold group-hover:text-[#C4B5FD] transition">
              3. AI Safety Vault
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Stop AI assistants from being tricked into draining funds. Set
              approved recipients, spending caps, and an instant emergency freeze.
            </p>
            <div className="text-xs font-medium text-[#C4B5FD] inline-flex items-center gap-1 pt-1">
              Open Safety Vault <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </Link>

          <Link
            to="/x402"
            className="panel p-5 space-y-3 transition hover:border-[#9366FF]/60 group"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
              <Coins className="h-5 w-5" />
            </div>
            <h3 className="text-base font-semibold group-hover:text-[#C4B5FD] transition">
              4. Splits &amp; Automated Pay
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Plan fair revenue splits for collaborators and test pay-per-check
              verification designed for automated software and AI tools.
            </p>
            <div className="text-xs font-medium text-[#C4B5FD] inline-flex items-center gap-1 pt-1">
              Open Calculator <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </Link>
        </div>
      </section>

      {/* Simple 3-Step Walkthrough */}
      <section className="panel p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              How it works in plain English
            </h2>
            <p className="text-xs text-slate-400">
              Think of Arkhe as a digital notary combined with a spending-limit
              card for AI assistants.
            </p>
          </div>
          <Link to="/docs" className="btn-secondary !py-1.5 !px-3 !text-xs">
            Full Conceptual &amp; Technical Docs →
          </Link>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="panel-muted p-4 space-y-2">
            <span className="badge-brand">Step 1 · Private by default</span>
            <h3 className="text-sm font-semibold">Your files never leave your device</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              When you drop a photo, document, or dataset into Arkhe, your browser
              creates a short mathematical fingerprint. Only that fingerprint is
              saved — never the file itself.
            </p>
          </div>

          <div className="panel-muted p-4 space-y-2">
            <span className="badge-brand">Step 2 · Independent proof</span>
            <h3 className="text-sm font-semibold">Anyone can check it anytime</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Instead of asking people to trust a screenshot or a company server,
              anyone can drop the same file later and confirm mathematically that
              it existed at that time and was not altered.
            </p>
          </div>

          <div className="panel-muted p-4 space-y-2">
            <span className="badge-brand">Step 3 · Hard rules for AI</span>
            <h3 className="text-sm font-semibold">AI assistants cannot break limits</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Even if an AI agent reads a malicious prompt trying to steal funds,
              the Solana Safety Vault automatically rejects any transfer that
              violates your signed rules.
            </p>
          </div>
        </div>
      </section>

      {/* Live Verified Activity (Human-Readable Cards) */}
      <section className="panel p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              Real Verified Examples on Solana Test Network
            </h2>
            <p className="text-xs text-slate-400">
              No wallet needed — click any real record below to verify it live right now.
            </p>
          </div>
          <Link to="/verify" className="text-xs font-medium text-[#C4B5FD] hover:underline">
            Open Verify Hub →
          </Link>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {VERIFIED_DEVNET_EVIDENCE.slice(2, 5).map((ev) => (
            <div key={ev.id} className="panel-muted p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <span className="badge-pass">Confirmed</span>
                <div className="text-sm font-semibold text-slate-100">
                  {ev.id === "execute-sol"
                    ? "AI Agent Safe Payment"
                    : ev.id === "anchor-checkpoint"
                      ? "Tamper-Proof Audit Seal"
                      : "Verified AI Action Check"}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {ev.id === "execute-sol"
                    ? "An AI agent paid 0.005 test SOL inside its owner-approved spending limit."
                    : ev.id === "anchor-checkpoint"
                      ? "A permanent audit fingerprint was locked into the public Solana ledger."
                      : "An AI output passed an independent verification check after settling its fee."}
                </p>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#1D2142] text-xs">
                <Link
                  to={`/verify?sig=${encodeURIComponent(ev.signature)}`}
                  className="font-medium text-[#C4B5FD] hover:underline"
                >
                  Inspect Proof →
                </Link>
                <a
                  href={`https://explorer.solana.com/tx/${ev.signature}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200"
                >
                  Explorer <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Clear Honesty Banner */}
      <section className="panel-muted p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="h-4 w-4 text-[#C4B5FD] shrink-0 mt-0.5" />
          <span>
            <strong className="text-slate-200">Clear boundaries:</strong> Arkhe
            proves mathematical integrity and timestamps — it does not replace a
            legal copyright office, and this app runs on Solana&apos;s free test
            network (Devnet), not real money.
          </span>
        </div>
        <Link to="/docs" className="text-[#C4B5FD] hover:underline shrink-0 font-medium">
          Learn more in Docs →
        </Link>
      </section>
    </div>
  );
}
