import React, { useState } from "react";
import {
  BookOpen,
  Code2,
  Cpu,
  ExternalLink,
  HelpCircle,
  ShieldCheck,
} from "lucide-react";
import {
  ARKHE_GUARD_PROGRAM_ID,
  DEFAULT_VAULT_OWNER,
  DEFAULT_VAULT_PDA,
  DEFAULT_VAULT_SOL_PDA,
  DEVNET_GENESIS,
  MEMO_PROGRAM_ID,
} from "../lib/devnet";
import { VERIFIED_DEVNET_EVIDENCE } from "../lib/fixtures";

type DocSection = "guide" | "architecture" | "api";

export default function Docs() {
  const [section, setSection] = useState<DocSection>("guide");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            Arkhe Documentation
          </h1>
          <p className="mt-1.5 text-sm text-slate-300">
            Start with the plain-English guide if you are new to Web3, or jump
            straight into the Solana architecture, cryptographic invariants, and
            live API reference.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-[#24284D] bg-[#0B0E20] p-1 gap-1">
          <button
            type="button"
            onClick={() => setSection("guide")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              section === "guide"
                ? "bg-[#9366FF] text-white"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" /> Plain-English Guide
          </button>
          <button
            type="button"
            onClick={() => setSection("architecture")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              section === "architecture"
                ? "bg-[#9366FF] text-white"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" /> Architecture &amp; Security
          </button>
          <button
            type="button"
            onClick={() => setSection("api")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              section === "api"
                ? "bg-[#9366FF] text-white"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" /> API &amp; Devnet Reference
          </button>
        </div>
      </div>

      {section === "guide" && (
        <div className="space-y-6">
          <div className="panel p-6 space-y-4">
            <h2 className="text-lg font-semibold">
              What is Arkhe? (Zero Jargon Version)
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Today it is trivially easy to fake screenshots, alter documents,
              claim someone else&apos;s work, or trick an AI assistant into
              sending money to the wrong place. Arkhe solves both problems with
              simple mathematical proofs stored on a public ledger (Solana):
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="panel-muted p-4 space-y-1.5">
                <h3 className="text-sm font-semibold text-[#D8C7FF]">
                  1. Digital Fingerprints (Privacy First)
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Every file has a unique mathematical fingerprint (a hash).
                  Arkhe computes this inside your browser so your file is never
                  uploaded to any server. Changing even one pixel or letter
                  creates a completely different fingerprint.
                </p>
              </div>
              <div className="panel-muted p-4 space-y-1.5">
                <h3 className="text-sm font-semibold text-[#D8C7FF]">
                  2. Public Timestamps
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Recording that fingerprint on Solana proves the file existed
                  in that exact state at that exact moment. Anyone in the world
                  can independently verify it years later without asking Arkhe
                  for permission.
                </p>
              </div>
              <div className="panel-muted p-4 space-y-1.5">
                <h3 className="text-sm font-semibold text-[#D8C7FF]">
                  3. AI Safety Vaults (Allowance Cards for AI)
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Instead of handing an AI agent your personal wallet, you put a
                  small budget inside a Safety Vault with signed rules: approved
                  recipients, per-action limit, total cap, and expiration date.
                  The network enforces these rules automatically.
                </p>
              </div>
              <div className="panel-muted p-4 space-y-1.5">
                <h3 className="text-sm font-semibold text-[#D8C7FF]">
                  4. Independent AI Checks
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  An AI saying &ldquo;I checked my own work&rdquo; is not proof.
                  In Arkhe, every AI output stays marked as unverified until a
                  separate, independent checker signs off on the exact bytes.
                </p>
              </div>
            </div>
          </div>

          <div className="panel p-6 space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <HelpCircle className="h-5 w-5 text-[#C4B5FD]" />
              Frequently Asked Questions
            </h2>
            <div className="space-y-3 text-xs leading-relaxed">
              <div className="panel-muted p-4 space-y-1">
                <div className="font-semibold text-white">
                  Do I need a crypto wallet or real money to use Arkhe?
                </div>
                <p className="text-slate-300">
                  No. You can download offline proof certificates, verify public
                  proofs, run AI tamper tests, inspect the live Safety Vault,
                  and calculate royalty splits without any wallet. Public
                  timestamps use Solana&apos;s free Test Network (Devnet).
                </p>
              </div>
              <div className="panel-muted p-4 space-y-1">
                <div className="font-semibold text-white">
                  Does Arkhe store my private files?
                </div>
                <p className="text-slate-300">
                  Never. Hashing runs locally in your browser memory. Only the
                  64-character fingerprint and optional title/splits appear in
                  the proof record.
                </p>
              </div>
              <div className="panel-muted p-4 space-y-1">
                <div className="font-semibold text-white">
                  Does a &ldquo;Verified&rdquo; badge equal legal copyright ownership?
                </div>
                <p className="text-slate-300">
                  No. A verified result proves mathematical integrity and
                  inclusion at a specific timestamp (Arkhe Invariant I1). It
                  provides strong technical evidence, not a government copyright
                  registration or automated legal authority (Invariant I2).
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {section === "architecture" && (
        <div className="space-y-6">
          <div className="panel p-6 space-y-4">
            <h2 className="text-lg font-semibold">
              Four-Layer Cryptographic Architecture on Solana Devnet
            </h2>
            <div className="grid gap-4 md:grid-cols-2 text-xs leading-relaxed">
              <div className="panel-muted p-4 space-y-2">
                <div className="font-semibold text-[#D8C7FF]">
                  Layer 1 · Arkhe Guard PDA Vault (Rust SBF)
                </div>
                <p className="text-slate-300">
                  Native Rust <code>solana-program</code> deployed live on
                  Devnet at <code>{ARKHE_GUARD_PROGRAM_ID}</code>. Uses
                  deterministic PDAs for <code>VaultConfig</code> (<code>AKGVLT01</code>),{" "}
                  <code>vault_sol</code>, <code>MandateState</code> (<code>AKGMND01</code>),{" "}
                  <code>LogKeyState</code> (<code>AKGLKY01</code>), and{" "}
                  <code>CheckpointState</code> (<code>AKGCKP01</code>).
                </p>
                <p className="text-slate-400">
                  Owner-signed mandates use preimage{" "}
                  <code>AKG:SOLANA:MANDATE:v1\0 || borsh(SolanaMandate)</code>{" "}
                  verified atomically via <code>Sysvar::Instructions</code> +{" "}
                  <code>Ed25519SigVerify</code>. Prompt-injected destinations fail
                  with <code>0xa010</code> (<code>ReceiverNotAllowed</code>);
                  revoked mandates fail with <code>0xa00d</code> (<code>MandateRevoked</code>).
                </p>
              </div>

              <div className="panel-muted p-4 space-y-2">
                <div className="font-semibold text-[#D8C7FF]">
                  Layer 2 · Local-First Provenance (arkhe-proof/v1)
                </div>
                <p className="text-slate-300">
                  Client-side <code>BLAKE3</code> + <code>SHA-256</code> hashing
                  paired with SPL Memo anchoring (<code>{MEMO_PROGRAM_ID}</code>).
                  <code>/api/verify</code> checks confirmed Devnet inclusion,
                  matches <code>feePayer == wallet</code>, and optionally
                  recomputes file fingerprint binding.
                </p>
              </div>

              <div className="panel-muted p-4 space-y-2">
                <div className="font-semibold text-[#D8C7FF]">
                  Layer 3 · Portable Receipts (arkhe-receipt/v1 + solana:checkpoint-pda/v1)
                </div>
                <p className="text-slate-300">
                  Stateless 19-component verifier implementing all 6 closed
                  receipt kinds (<code>admission</code>, <code>commit</code>,{" "}
                  <code>anchor</code>, <code>artifact</code>,{" "}
                  <code>agent-action</code>, <code>invariant</code>). Supports
                  RFC 6962 inclusion verification directly against on-chain{" "}
                  <code>CheckpointState</code> PDAs signed with{" "}
                  <code>AKG:MMR:CHECKPOINT:v1\0 || JCS(checkpoint)</code>.
                </p>
              </div>

              <div className="panel-muted p-4 space-y-2">
                <div className="font-semibold text-[#D8C7FF]">
                  Layer 4 · HTTP x402 v2 Metered Verification
                </div>
                <p className="text-slate-300">
                  <code>POST /api/x402-verify</code> issues stateless
                  HMAC-signed HTTP <code>402 Payment Required</code> challenges
                  (<code>0.005 SOL</code> Devnet) and verifies real on-chain
                  settlement via Solana RPC <code>getTransaction</code> before
                  returning the verdict + <code>PAYMENT-RESPONSE</code> header.
                </p>
              </div>
            </div>
          </div>

          <div className="panel p-6 space-y-3">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
              Non-Negotiable Arkhe Invariants (I1–I9)
            </h2>
            <div className="grid gap-2 sm:grid-cols-2 text-xs text-slate-300">
              <div className="panel-muted p-3">
                <strong>I1:</strong> Verdict is cryptographic recomputation only — never proof of external truth or copyright.
              </div>
              <div className="panel-muted p-3">
                <strong>I2:</strong> PASS never authorizes an external effect; x402 payment settles verification fee only.
              </div>
              <div className="panel-muted p-3">
                <strong>I3–I5:</strong> Never trust caller-supplied result fields; closed field sets; canonical receipt IDs.
              </div>
              <div className="panel-muted p-3">
                <strong>I6–I7:</strong> Every <code>agent-action</code> carries <code>llm_output_unverified</code> until discharged by a separate <code>invariant</code> signer.
              </div>
              <div className="panel-muted p-3">
                <strong>I8:</strong> <code>INCONCLUSIVE</code> and <code>NOT_PERFORMED</code> are never equal to <code>PASS</code>.
              </div>
              <div className="panel-muted p-3">
                <strong>I9:</strong> The verifier never receives private keys or seeds; fail-closed against Solana Mainnet.
              </div>
            </div>
          </div>
        </div>
      )}

      {section === "api" && (
        <div className="space-y-6">
          <div className="panel p-6 space-y-4">
            <h2 className="text-lg font-semibold">
              Live Solana Devnet Addresses
            </h2>
            <div className="grid gap-3 md:grid-cols-2 font-mono text-xs">
              <div className="panel-muted p-3.5 space-y-1 break-all">
                <div className="text-slate-400">Arkhe Guard Program ID (Devnet)</div>
                <div className="text-[#D8C7FF]">{ARKHE_GUARD_PROGRAM_ID}</div>
              </div>
              <div className="panel-muted p-3.5 space-y-1 break-all">
                <div className="text-slate-400">Verified Devnet Genesis Hash</div>
                <div className="text-emerald-300">{DEVNET_GENESIS}</div>
              </div>
              <div className="panel-muted p-3.5 space-y-1 break-all">
                <div className="text-slate-400">VaultConfig PDA (AKGVLT01)</div>
                <div className="text-slate-200">{DEFAULT_VAULT_PDA}</div>
              </div>
              <div className="panel-muted p-3.5 space-y-1 break-all">
                <div className="text-slate-400">Vault SOL Escrow PDA · Owner</div>
                <div className="text-slate-200">
                  {DEFAULT_VAULT_SOL_PDA} · {DEFAULT_VAULT_OWNER}
                </div>
              </div>
            </div>
          </div>

          <div className="panel p-6 space-y-4">
            <h2 className="text-lg font-semibold">
              Live HTTP API Endpoints (https://arkhe.computer)
            </h2>
            <div className="space-y-2.5 font-mono text-xs">
              {[
                {
                  method: "GET",
                  path: "/api/status",
                  desc: "Live Devnet genesis, slot, executable SBF program check, and Vault SOL balance.",
                },
                {
                  method: "GET / POST",
                  path: "/api/verify?signature=<SIG>&fingerprint=<HEX>",
                  desc: "Verifies confirmed Solana Devnet Memo (arkhe-proof/v1) and Arkhe Guard transactions.",
                },
                {
                  method: "GET",
                  path: "/api/vault?owner=<PUBKEY>&mandateId=<HEX>&logId=<ID>",
                  desc: "Reads live VaultConfig, vault_sol, MandateState, LogKeyState, and CheckpointState PDAs.",
                },
                {
                  method: "POST",
                  path: "/api/receipt-verify",
                  desc: "Stateless 19-component arkhe-receipt/v1 verifier with optional live Solana PDA cross-check.",
                },
                {
                  method: "GET",
                  path: "/.well-known/x402.json",
                  desc: "Machine-readable x402 v2 & pay.sh catalog descriptor for autonomous agents.",
                },
                {
                  method: "POST",
                  path: "/api/x402-verify",
                  desc: "HTTP 402 metered receipt verification (0.005 SOL Devnet) verified via getTransaction.",
                },
                {
                  method: "POST",
                  path: "/api/rpc",
                  desc: "Allowlisted Solana Devnet JSON-RPC proxy (blocks Mainnet).",
                },
              ].map((ep) => (
                <div
                  key={ep.path}
                  className="panel-muted p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <span className="badge-brand mr-2">{ep.method}</span>
                    <span className="text-white">{ep.path}</span>
                  </div>
                  <span className="font-sans text-slate-400">{ep.desc}</span>
                </div>
              ))}
            </div>

            <div className="panel-muted p-4 space-y-2">
              <div className="text-xs font-semibold text-slate-200">
                Quick curl test
              </div>
              <pre className="font-mono text-[11px] text-[#D8C7FF] overflow-x-auto">{`curl https://arkhe.computer/api/status
curl https://arkhe.computer/.well-known/x402.json
curl -i -X POST https://arkhe.computer/api/x402-verify -H "Content-Type: application/json" -d "{}"`}</pre>
            </div>
          </div>

          <div className="panel p-6 space-y-3">
            <h2 className="text-base font-semibold">
              Confirmed Solana Devnet Transactions
            </h2>
            <div className="space-y-2 text-xs">
              {VERIFIED_DEVNET_EVIDENCE.map((ev) => (
                <div
                  key={ev.id}
                  className="panel-muted p-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-slate-100">{ev.label}</span>
                    <span className="text-slate-400"> — {ev.summary}</span>
                  </div>
                  <a
                    href={`https://explorer.solana.com/tx/${ev.signature}?cluster=devnet`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[#C4B5FD] hover:underline shrink-0"
                  >
                    Explorer <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
