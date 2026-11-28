import React, { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import {
  CheckCircle2,
  Coins,
  FilePlus2,
  LayoutDashboard,
  Moon,
  ShieldCheck,
  Sun,
  Wallet,
  X,
} from "lucide-react";
import { truncateAddress } from "./lib/devnet";
import { useWallet } from "./lib/wallet";
import Overview from "./pages/Overview";
import RegisterWork from "./pages/RegisterWork";
import VerifyHub from "./pages/VerifyHub";
import GuardVault from "./pages/GuardVault";
import X402Royalties from "./pages/X402Royalties";

const NAV_ITEMS = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/register", label: "Register Work", icon: FilePlus2 },
  { to: "/verify", label: "Verify Hub", icon: CheckCircle2 },
  { to: "/guard", label: "Guard Vault", icon: ShieldCheck },
  { to: "/x402", label: "x402 & Royalties", icon: Coins },
];

export default function App() {
  const wallet = useWallet();
  const [lightMode, setLightMode] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (lightMode) root.classList.add("light");
    else root.classList.remove("light");
  }, [lightMode]);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Bar aligned with arkhe.computer */}
      <header className="sticky top-0 z-30 border-b border-[#1A2430] bg-[#070A0D]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <NavLink to="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#65F7C2]/40 bg-[#65F7C2]/10 font-mono text-sm font-bold text-[#65F7C2]">
                A
              </span>
              <div className="leading-tight">
                <div className="text-sm font-semibold tracking-tight">
                  arkhe.computer
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  Make the work verifiable.
                </div>
              </div>
            </NavLink>
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Solana Devnet Live
            </span>
          </div>

          <nav className="flex flex-wrap items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      isActive
                        ? "bg-[#65F7C2]/15 text-[#65F7C2] border border-[#65F7C2]/30"
                        : "text-slate-400 hover:text-slate-200 hover:bg-white/5 border border-transparent"
                    }`
                  }
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </NavLink>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLightMode((v) => !v)}
              title="Toggle dark/light theme"
              className="btn-secondary !px-2.5 !py-1.5"
            >
              {lightMode ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>

            {wallet.address ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono font-medium text-emerald-200">
                  {truncateAddress(wallet.address, 4, 4)}
                </span>
                {wallet.balanceSol !== null && (
                  <span className="font-mono text-slate-300">
                    {wallet.balanceSol.toFixed(3)} SOL
                  </span>
                )}
                <button
                  type="button"
                  onClick={wallet.disconnect}
                  title="Disconnect wallet"
                  className="ml-1 text-slate-400 hover:text-rose-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={wallet.connect}
                disabled={wallet.connecting}
                className="btn-primary !py-1.5 !px-3 !text-xs"
              >
                <Wallet className="h-3.5 w-3.5" />
                {wallet.connecting ? "Connecting…" : "Connect Devnet Wallet"}
              </button>
            )}
          </div>
        </div>

        {wallet.error && (
          <div className="border-t border-amber-500/20 bg-amber-500/10 px-4 py-1.5 text-center text-xs text-amber-200">
            {wallet.error}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/register" element={<RegisterWork />} />
          <Route path="/registrar" element={<RegisterWork />} />
          <Route path="/verify" element={<VerifyHub />} />
          <Route path="/verificar" element={<VerifyHub />} />
          <Route path="/guard" element={<GuardVault />} />
          <Route path="/x402" element={<X402Royalties />} />
          <Route path="/royalties" element={<X402Royalties />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      {/* Honest Scope Footer (Arkhe I1-I9) */}
      <footer className="border-t border-[#1A2430] bg-[#06090C] py-5 text-xs text-slate-400">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <span className="font-semibold text-slate-200">Arkhe</span> · Solana
            Devnet (<code className="text-emerald-300">7QC5jYYP…YTtwB</code>) ·
            Verification recomputes cryptographic facts only (I1). PASS never
            authorizes external effects or proves legal copyright ownership (I2).
          </div>
          <div className="flex items-center gap-4 font-mono">
            <a
              href="/api/status"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#65F7C2]"
            >
              /api/status
            </a>
            <a
              href="/.well-known/x402.json"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#65F7C2]"
            >
              /.well-known/x402.json
            </a>
            <a
              href="https://explorer.solana.com/address/7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB?cluster=devnet"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#65F7C2]"
            >
              Devnet Explorer
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
