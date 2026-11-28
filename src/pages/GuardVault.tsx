import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import {
  DEFAULT_VAULT_OWNER,
  DEFAULT_VAULT_PDA,
  DEVNET_USDC_MINT,
  encodeMandatePreimageAndId,
  truncateAddress,
} from "../lib/devnet";

interface VaultApiResponse {
  programId: string;
  owner: string;
  vaultPda: {
    address: string;
    initialized: boolean;
    explorerUrl: string;
  };
  vaultSolPda: {
    address: string;
    sol: number;
    explorerUrl: string;
  };
  mandate: {
    address: string;
    exists: boolean;
    state: { spent: string; callCount: string; revoked: boolean } | null;
  } | null;
  checkpoint: {
    address: string;
    exists: boolean;
    state: {
      checkpoint: { root_hex: string; leaf_count: number; issued_at: string };
    } | null;
  } | null;
}

export default function GuardVault() {
  const [owner, setOwner] = useState(DEFAULT_VAULT_OWNER);
  const [mandateIdQuery, setMandateIdQuery] = useState("");
  const [logIdQuery, setLogIdQuery] = useState("");
  const [vaultData, setVaultData] = useState<VaultApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Plain-English AI Allowance Rule Builder
  const [assetKind, setAssetKind] = useState<"sol" | "spl">("sol");
  const [agentAddr, setAgentAddr] = useState(DEFAULT_VAULT_OWNER);
  const [receiverAddr, setReceiverAddr] = useState(DEFAULT_VAULT_OWNER);
  const [maxPerCallSol, setMaxPerCallSol] = useState("0.005");
  const [maxTotalSol, setMaxTotalSol] = useState("0.05");
  const [ttlHours, setTtlHours] = useState("24");
  const [policyName, setPolicyName] = useState("research-assistant-budget");

  const fetchVault = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ owner: owner.trim() });
      if (mandateIdQuery.trim()) qs.set("mandateId", mandateIdQuery.trim());
      if (logIdQuery.trim()) qs.set("logId", logIdQuery.trim());
      const res = await fetch(`/api/vault?${qs.toString()}`);
      if (res.ok) setVaultData(await res.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchVault();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rulePreview = useMemo(() => {
    try {
      const nowSec = BigInt(Math.floor(Date.now() / 1000));
      const mult = assetKind === "sol" ? 1_000_000_000 : 1_000_000;
      const maxTotal = BigInt(Math.max(1, Math.round(Number(maxTotalSol) * mult)));
      const maxPerCall = BigInt(
        Math.max(1, Math.round(Number(maxPerCallSol) * mult)),
      );
      const ttlSec = BigInt(Math.max(1, Math.round(Number(ttlHours) * 3600)));
      const encoded = encodeMandatePreimageAndId({
        vaultAddress: vaultData?.vaultPda.address || DEFAULT_VAULT_PDA,
        agentAddress: agentAddr.trim(),
        assetKind,
        mintAddress: DEVNET_USDC_MINT,
        allowedReceivers: [receiverAddr.trim()],
        maxTotal,
        maxPerCall,
        notBeforeUnix: nowSec - 60n,
        expiresAtUnix: nowSec + ttlSec,
        nonce: 1n,
        policyId: policyName.trim() || "ai-allowance",
      });
      return { ok: true as const, ...encoded };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Enter valid wallet addresses",
      };
    }
  }, [
    vaultData?.vaultPda.address,
    agentAddr,
    assetKind,
    receiverAddr,
    maxTotalSol,
    maxPerCallSol,
    policyName,
    ttlHours,
  ]);

  return (
    <div className="space-y-6">
      <div className="max-w-3xl">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
          AI Safety Vault
        </h1>
        <p className="mt-1.5 text-sm text-slate-300 leading-relaxed">
          Give AI assistants a strict spending allowance instead of your main
          wallet. Even if an AI gets tricked by a malicious webpage or prompt,
          the Solana vault automatically blocks unauthorized transfers.
        </p>
      </div>

      {/* Live Status Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="panel p-5 space-y-1.5">
          <div className="text-xs text-slate-400">Vault Protection</div>
          <div className="flex items-center gap-2">
            <span className={vaultData?.vaultPda.initialized ? "badge-pass" : "badge-muted"}>
              {vaultData?.vaultPda.initialized ? "Active on Solana" : "Checking…"}
            </span>
          </div>
          <p className="text-xs text-slate-400 pt-1">
            Rules are enforced directly by the network, not by the AI itself.
          </p>
        </div>

        <div className="panel p-5 space-y-1.5">
          <div className="text-xs text-slate-400">Protected Test Balance</div>
          <div className="text-2xl font-bold text-white">
            {vaultData ? `${vaultData.vaultSolPda.sol.toFixed(4)} SOL` : "—"}
          </div>
          <p className="text-xs text-slate-400">
            Held in an isolated vault account (free test SOL).
          </p>
        </div>

        <div className="panel p-5 space-y-1.5">
          <div className="text-xs text-slate-400">Emergency Kill Switch</div>
          <div className="text-base font-semibold text-emerald-300 flex items-center gap-1.5">
            <ShieldCheck className="h-5 w-5" /> Instant Owner Freeze
          </div>
          <p className="text-xs text-slate-400">
            Cancel any AI allowance permanently with one owner signature.
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Plain-English Allowance Designer */}
        <div className="lg:col-span-7 panel p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Sliders className="h-4 w-4 text-[#C4B5FD]" />
                Design an AI Allowance Rule
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure exactly how much an AI assistant is allowed to spend,
                who it can pay, and when its permission expires.
              </p>
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Currency
              </label>
              <select
                value={assetKind}
                onChange={(e) => setAssetKind(e.target.value as "sol" | "spl")}
                className="input-field"
              >
                <option value="sol">Solana (Test SOL)</option>
                <option value="spl">Test USDC</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Rule Name
              </label>
              <input
                type="text"
                value={policyName}
                onChange={(e) => setPolicyName(e.target.value)}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Max Per Action ({assetKind === "sol" ? "SOL" : "USDC"})
              </label>
              <input
                type="number"
                step="0.001"
                value={maxPerCallSol}
                onChange={(e) => setMaxPerCallSol(e.target.value)}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Total Budget Limit ({assetKind === "sol" ? "SOL" : "USDC"})
              </label>
              <input
                type="number"
                step="0.01"
                value={maxTotalSol}
                onChange={(e) => setMaxTotalSol(e.target.value)}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Expires After (hours)
              </label>
              <input
                type="number"
                value={ttlHours}
                onChange={(e) => setTtlHours(e.target.value)}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Approved Recipient Address
              </label>
              <input
                type="text"
                value={receiverAddr}
                onChange={(e) => setReceiverAddr(e.target.value)}
                className="input-field font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1">
                AI Assistant Key (Who can trigger payments under this rule)
              </label>
              <input
                type="text"
                value={agentAddr}
                onChange={(e) => setAgentAddr(e.target.value)}
                className="input-field font-mono text-xs"
              />
            </div>
          </div>

          {rulePreview.ok ? (
            <div className="panel-muted p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                Rule Summary Ready
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                This AI assistant may spend up to{" "}
                <strong>
                  {maxPerCallSol} {assetKind.toUpperCase()}
                </strong>{" "}
                per action and{" "}
                <strong>
                  {maxTotalSol} {assetKind.toUpperCase()}
                </strong>{" "}
                total for the next <strong>{ttlHours} hours</strong>, strictly to{" "}
                <span className="font-mono text-[#D8C7FF]">
                  {truncateAddress(receiverAddr, 6, 6)}
                </span>
                . Any other recipient is rejected automatically.
              </p>
              <div className="text-[11px] font-mono text-slate-400 break-all pt-1">
                Rule Fingerprint: {rulePreview.mandateIdHex}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
              {rulePreview.error}
            </div>
          )}
        </div>

        {/* Plain-English Safety Guarantees */}
        <div className="lg:col-span-5 panel p-6 space-y-4">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[#C4B5FD]" />
            Why AI agents can&apos;t bypass this
          </h2>

          <div className="space-y-3 text-xs leading-relaxed">
            <div className="panel-muted p-4 space-y-1">
              <div className="font-semibold text-white">
                1. Blocks Prompt-Injection Attacks
              </div>
              <p className="text-slate-400">
                If a hidden prompt tells an AI &ldquo;send all funds to my wallet,&rdquo;
                the vault refuses the transfer because that destination is not on
                your approved recipient list.
              </p>
            </div>

            <div className="panel-muted p-4 space-y-1">
              <div className="font-semibold text-white">
                2. Spending Caps Are Hard-Locked
              </div>
              <p className="text-slate-400">
                The vault tracks cumulative spending itself. Once an agent hits
                its daily or total budget, further payments stop automatically.
              </p>
            </div>

            <div className="panel-muted p-4 space-y-1">
              <div className="font-semibold text-white">
                3. Instant Revocation &amp; Public Audit Trail
              </div>
              <p className="text-slate-400">
                Freeze any permission in one click, and audit every approved
                action against tamper-proof checkpoints stored on Solana.
              </p>
            </div>
          </div>

          {/* Collapsible Advanced On-Chain Inspector */}
          <div className="border-t border-[#1F2344] pt-3">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between text-xs text-slate-400 hover:text-slate-200"
            >
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                Inspect live on-chain vault accounts (Developers)
              </span>
              {showAdvanced ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3 text-xs">
                <div className="space-y-2">
                  <input
                    type="text"
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    placeholder="Owner address"
                    className="input-field font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={mandateIdQuery}
                    onChange={(e) => setMandateIdQuery(e.target.value)}
                    placeholder="Optional rule fingerprint (64 hex)"
                    className="input-field font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={logIdQuery}
                    onChange={(e) => setLogIdQuery(e.target.value)}
                    placeholder="Optional audit log ID"
                    className="input-field font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={fetchVault}
                    disabled={loading}
                    className="btn-secondary w-full !py-1.5 !text-xs"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                    Refresh On-Chain State
                  </button>
                </div>

                {vaultData && (
                  <div className="panel-muted p-3 font-mono text-[11px] space-y-1.5 break-all text-slate-300">
                    <div>Program: {vaultData.programId}</div>
                    <div>
                      Vault PDA:{" "}
                      <a
                        href={vaultData.vaultPda.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#C4B5FD] hover:underline inline-flex items-center gap-1"
                      >
                        {truncateAddress(vaultData.vaultPda.address, 8, 8)}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    <div>
                      Escrow PDA: {truncateAddress(vaultData.vaultSolPda.address, 8, 8)} (
                      {vaultData.vaultSolPda.sol} SOL)
                    </div>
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
