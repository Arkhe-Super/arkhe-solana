import React, { useEffect, useMemo, useState } from "react";
import {
  ExternalLink,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  ARKHE_GUARD_PROGRAM_ID,
  DEFAULT_VAULT_OWNER,
  DEFAULT_VAULT_PDA,
  DEVNET_USDC_MINT,
  encodeMandatePreimageAndId,
  truncateAddress,
} from "../lib/devnet";

interface VaultApiResponse {
  network: string;
  programId: string;
  owner: string;
  vaultPda: {
    address: string;
    bump: number;
    initialized: boolean;
    lamports: number;
    explorerUrl: string;
    state: {
      discriminator: string;
      owner: string;
      ownerKeyHex: string;
      vaultBump: number;
      solBump: number;
    } | null;
  };
  vaultSolPda: {
    address: string;
    bump: number;
    lamports: number;
    sol: number;
    explorerUrl: string;
  };
  mandate: {
    address: string;
    exists: boolean;
    explorerUrl: string;
    state: {
      spent: string;
      callCount: string;
      revoked: boolean;
    } | null;
  } | null;
  checkpoint: {
    address: string;
    exists: boolean;
    explorerUrl: string;
    state: {
      checkpoint: {
        profile: string;
        log_id: string;
        root_hex: string;
        leaf_count: number;
        issued_at: string;
      };
    } | null;
  } | null;
}

export default function GuardVault() {
  const [owner, setOwner] = useState(DEFAULT_VAULT_OWNER);
  const [mandateIdQuery, setMandateIdQuery] = useState("");
  const [logIdQuery, setLogIdQuery] = useState("");
  const [vaultData, setVaultData] = useState<VaultApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Interactive SolanaMandate Ed25519 Policy Builder
  const [agentAddr, setAgentAddr] = useState(DEFAULT_VAULT_OWNER);
  const [assetKind, setAssetKind] = useState<"sol" | "spl">("sol");
  const [receiverAddr, setReceiverAddr] = useState(DEFAULT_VAULT_OWNER);
  const [maxTotalSol, setMaxTotalSol] = useState("0.05");
  const [maxPerCallSol, setMaxPerCallSol] = useState("0.005");
  const [policyId, setPolicyId] = useState("agent-x402-verify-devnet-v1");
  const [ttlHours, setTtlHours] = useState("24");

  const fetchVault = async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ owner: owner.trim() });
      if (mandateIdQuery.trim()) qs.set("mandateId", mandateIdQuery.trim());
      if (logIdQuery.trim()) qs.set("logId", logIdQuery.trim());
      const res = await fetch(`/api/vault?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || json?.detail || "Vault lookup error");
      setVaultData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to inspect Vault PDA");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchVault();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mandateComputation = useMemo(() => {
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
        policyId: policyId.trim() || "default-policy",
      });
      return { ok: true as const, ...encoded };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Invalid mandate inputs",
      };
    }
  }, [
    vaultData?.vaultPda.address,
    agentAddr,
    assetKind,
    receiverAddr,
    maxTotalSol,
    maxPerCallSol,
    policyId,
    ttlHours,
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Arkhe Guard PDA Vault (Solana Devnet)
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          On-chain custody &amp; prompt-injection defense enforced by{" "}
          <code className="text-[#65F7C2]">{ARKHE_GUARD_PROGRAM_ID}</code>.
          Agents spend only under owner-signed Ed25519 mandates verified via
          Solana&apos;s native <code>Ed25519SigVerify</code> precompile.
        </p>
      </div>

      {/* Live PDA Inspector */}
      <div className="panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Lock className="h-4 w-4 text-[#65F7C2]" />
            Live On-Chain PDA Inspector (/api/vault)
          </h2>
          <button
            type="button"
            onClick={fetchVault}
            disabled={loading}
            className="btn-secondary !py-1 !px-3 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Query Devnet
          </button>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Vault Owner Pubkey
            </label>
            <input
              type="text"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              className="input-field font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Optional Mandate ID (64 hex)
            </label>
            <input
              type="text"
              value={mandateIdQuery}
              onChange={(e) => setMandateIdQuery(e.target.value)}
              placeholder="Paste mandate_id to inspect spent/revoked"
              className="input-field font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Optional Checkpoint Log ID
            </label>
            <input
              type="text"
              value={logIdQuery}
              onChange={(e) => setLogIdQuery(e.target.value)}
              placeholder="e.g. arkhe-anchor-176..."
              className="input-field font-mono text-xs"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {vaultData && (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="panel-muted p-4 space-y-2 text-xs font-mono">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">VaultConfig PDA (AKGVLT01)</span>
                <span
                  className={
                    vaultData.vaultPda.initialized ? "badge-pass" : "badge-warn"
                  }
                >
                  {vaultData.vaultPda.initialized ? "INITIALIZED" : "NOT INIT"}
                </span>
              </div>
              <a
                href={vaultData.vaultPda.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#65F7C2] hover:underline break-all"
              >
                {vaultData.vaultPda.address}
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
              <div className="text-slate-300">
                Bump: {vaultData.vaultPda.bump} · Rent:{" "}
                {vaultData.vaultPda.lamports.toLocaleString()} lamports
              </div>
              {vaultData.vaultPda.state && (
                <div className="text-slate-400 break-all">
                  owner_key_hex: {vaultData.vaultPda.state.ownerKeyHex}
                </div>
              )}
            </div>

            <div className="panel-muted p-4 space-y-2 text-xs font-mono">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Vault SOL Escrow PDA</span>
                <span className="badge-pass">
                  {vaultData.vaultSolPda.sol.toFixed(6)} SOL
                </span>
              </div>
              <a
                href={vaultData.vaultSolPda.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#65F7C2] hover:underline break-all"
              >
                {vaultData.vaultSolPda.address}
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
              <div className="text-slate-300">
                Lamports: {vaultData.vaultSolPda.lamports.toLocaleString()} · Bump:{" "}
                {vaultData.vaultSolPda.bump}
              </div>
              <div className="text-slate-400">
                Funds move ONLY via verified <code>ExecuteSol</code> mandate
              </div>
            </div>

            {vaultData.mandate && (
              <div className="panel-muted p-4 space-y-1.5 text-xs font-mono">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">MandateState PDA (AKGMND01)</span>
                  <span
                    className={
                      vaultData.mandate.state?.revoked
                        ? "badge-fail"
                        : vaultData.mandate.exists
                          ? "badge-pass"
                          : "badge-muted"
                    }
                  >
                    {vaultData.mandate.state?.revoked
                      ? "REVOKED (0xa00d)"
                      : vaultData.mandate.exists
                        ? "ACTIVE"
                        : "UNSPENT / NOT CREATED"}
                  </span>
                </div>
                <div>PDA: {truncateAddress(vaultData.mandate.address, 10, 8)}</div>
                {vaultData.mandate.state && (
                  <div>
                    Spent: {vaultData.mandate.state.spent} · Calls:{" "}
                    {vaultData.mandate.state.callCount}
                  </div>
                )}
              </div>
            )}

            {vaultData.checkpoint && (
              <div className="panel-muted p-4 space-y-1.5 text-xs font-mono">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">
                    CheckpointState PDA (AKGCKP01)
                  </span>
                  <span
                    className={
                      vaultData.checkpoint.exists ? "badge-pass" : "badge-muted"
                    }
                  >
                    {vaultData.checkpoint.exists ? "ANCHORED" : "NOT FOUND"}
                  </span>
                </div>
                <div>
                  PDA: {truncateAddress(vaultData.checkpoint.address, 10, 8)}
                </div>
                {vaultData.checkpoint.state && (
                  <>
                    <div className="break-all text-emerald-300">
                      root_hex: {vaultData.checkpoint.state.checkpoint.root_hex}
                    </div>
                    <div>
                      leaf_count: {vaultData.checkpoint.state.checkpoint.leaf_count}{" "}
                      · issued_at: {vaultData.checkpoint.state.checkpoint.issued_at}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Interactive SolanaMandate Builder + Security Model */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="panel p-5 space-y-4">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#65F7C2]" />
            Deterministic SolanaMandate Policy Builder
          </h2>
          <p className="text-xs text-slate-400">
            Serializes the exact Borsh preimage{" "}
            <code>AKG:SOLANA:MANDATE:v1\0 || borsh(SolanaMandate)</code> matching{" "}
            <code>mandate.rs</code> byte-for-byte.
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Asset Class
              </label>
              <select
                value={assetKind}
                onChange={(e) => setAssetKind(e.target.value as "sol" | "spl")}
                className="input-field"
              >
                <option value="sol">Native SOL (lamports)</option>
                <option value="spl">Devnet USDC (SPL / Token-2022)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Policy ID
              </label>
              <input
                type="text"
                value={policyId}
                onChange={(e) => setPolicyId(e.target.value)}
                className="input-field font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">
                Authorized Agent Pubkey
              </label>
              <input
                type="text"
                value={agentAddr}
                onChange={(e) => setAgentAddr(e.target.value)}
                className="input-field font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">
                Allowlisted Receiver Pubkey
              </label>
              <input
                type="text"
                value={receiverAddr}
                onChange={(e) => setReceiverAddr(e.target.value)}
                className="input-field font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Max Per Call ({assetKind === "sol" ? "SOL" : "USDC"})
              </label>
              <input
                type="number"
                step="0.001"
                value={maxPerCallSol}
                onChange={(e) => setMaxPerCallSol(e.target.value)}
                className="input-field font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Max Cumulative ({assetKind === "sol" ? "SOL" : "USDC"})
              </label>
              <input
                type="number"
                step="0.01"
                value={maxTotalSol}
                onChange={(e) => setMaxTotalSol(e.target.value)}
                className="input-field font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Validity Window (hours)
              </label>
              <input
                type="number"
                value={ttlHours}
                onChange={(e) => setTtlHours(e.target.value)}
                className="input-field font-mono text-xs"
              />
            </div>
          </div>

          {mandateComputation.ok ? (
            <div className="panel-muted p-3 space-y-2 font-mono text-xs">
              <div>
                <div className="text-slate-400">
                  mandate_id (SHA-256 of preimage, {mandateComputation.byteLength} bytes)
                </div>
                <div className="break-all text-[#65F7C2]">
                  {mandateComputation.mandateIdHex}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMandateIdQuery(mandateComputation.mandateIdHex);
                }}
                className="text-[11px] text-emerald-300 hover:underline"
              >
                Use this mandate_id in Inspector ↑
              </button>
            </div>
          ) : (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              {mandateComputation.error}
            </div>
          )}
        </div>

        <div className="panel p-5 space-y-4">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-rose-400" />
            On-Chain Prompt Injection &amp; Revocation Guarantees
          </h2>
          <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
            <div className="panel-muted p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-100">
                  Attacker Receiver Blocked On-Chain
                </span>
                <span className="badge-fail">0xa010 ReceiverNotAllowed</span>
              </div>
              <p className="text-slate-400">
                Even if an autonomous agent is prompt-injected via an HTTP 402
                response, email, or web page to redirect funds to an attacker
                wallet, Solana rejects the transaction in 39,540 CUs because the
                destination is outside the owner-signed <code>allowed_receivers</code>.
              </p>
            </div>

            <div className="panel-muted p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-100">
                  Instant Kill Switch (RevokeMandate)
                </span>
                <span className="badge-fail">0xa00d MandateRevoked</span>
              </div>
              <p className="text-slate-400">
                The vault owner can permanently revoke any active{" "}
                <code>mandate_id</code> on-chain. Subsequent execution attempts
                fail atomically even with a valid historical Ed25519 signature.
              </p>
            </div>

            <div className="panel-muted p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-100">
                  Monotonic MMR CheckpointState PDA
                </span>
                <span className="badge-pass">arkhe-mmr-checkpoint@1</span>
              </div>
              <p className="text-slate-400">
                <code>AnchorCheckpoint</code> enforces strict monotonicity on{" "}
                <code>leaf_count</code> and UTC <code>issued_at</code> and stores
                the root on-chain so <code>solana:checkpoint-pda/v1</code> receipts
                verify offline and on-chain with zero trusted intermediary.
              </p>
            </div>

            <div className="flex items-center gap-2 text-emerald-300 pt-1">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>
                All 9 SBF checks verified on Agave 4.3.0 localnet AND live public
                Solana Devnet.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
