import React, { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import {
  BookOpen,
  CheckCircle2,
  Coins,
  FilePlus2,
  Home,
  Moon,
  ShieldCheck,
  Sun,
  Wallet,
  X,
} from "lucide-react";
import ArkheLogo from "./components/ArkheLogo";
import { truncateAddress } from "./lib/devnet";
import { useWallet } from "./lib/wallet";
import Overview from "./pages/Overview";
import RegisterWork from "./pages/RegisterWork";
import VerifyHub from "./pages/VerifyHub";
import GuardVault from "./pages/GuardVault";
import X402Royalties from "./pages/X402Royalties";
import Docs from "./pages/Docs";

const NAV_ITEMS = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/register", label: "Protect a File", icon: FilePlus2 },
  { to: "/verify", label: "Verify", icon: CheckCircle2 },
  { to: "/guard", label: "AI Safety Vault", icon: ShieldCheck },
  { to: "/x402", label: "Splits & Pay", icon: Coins },
  { to: "/docs", label: "Docs", icon: BookOpen },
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
      <header className="sticky top-0 z-30 border-b border-[#1E2140] bg-[#080A18]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <NavLink to="/" className="hover:opacity-95 transition">
              <ArkheLogo size={38} />
            </NavLink>
            <span className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-[#9366FF]/35 bg-[#9366FF]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#C4B5FD]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Solana Test Network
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
                    `inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                      isActive
                        ? "bg-[#9366FF]/20 text-[#D8C7FF] border border-[#9366FF]/40"
                        : "text-slate-300 hover:text-white hover:bg-white/5 border border-transparent"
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
              title="Switch light or dark appearance"
              className="btn-secondary !px-2.5 !py-2"
            >
              {lightMode ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>

            {wallet.address ? (
              <div className="flex items-center gap-2 rounded-xl border border-[#9366FF]/40 bg-[#9366FF]/15 px-3 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono font-medium text-[#E5DBFF]">
                  {truncateAddress(wallet.address, 4, 4)}
                </span>
                {wallet.balanceSol !== null && (
                  <span className="text-slate-300">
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
                className="btn-primary !py-2 !px-3.5 !text-xs"
              >
                <Wallet className="h-3.5 w-3.5" />
                {wallet.connecting ? "Connecting…" : "Connect Wallet"}
              </button>
            )}
          </div>
        </div>

        {wallet.error && (
          <div className="border-t border-amber-500/20 bg-amber-500/10 px-4 py-2 text-center text-xs text-amber-200">
            {wallet.error} — You can still explore Verify, AI Safety Vault, Splits, and Docs without a wallet.
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-7 sm:px-6 sm:py-10">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/register" element={<RegisterWork />} />
          <Route path="/registrar" element={<RegisterWork />} />
          <Route path="/verify" element={<VerifyHub />} />
          <Route path="/verificar" element={<VerifyHub />} />
          <Route path="/guard" element={<GuardVault />} />
          <Route path="/x402" element={<X402Royalties />} />
          <Route path="/royalties" element={<X402Royalties />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      <footer className="border-t border-[#1E2140] bg-[#060814] py-6 text-xs text-slate-400">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3">
            <ArkheLogo size={26} showWordmark={false} />
            <span>
              <strong className="text-slate-200">Arkhe</strong> — Prove your work
              is unchanged and keep AI agents inside safe spending limits. Running
              live on Solana Test Network (Devnet).
            </span>
          </div>
          <div className="flex items-center gap-4">
            <NavLink to="/docs" className="text-[#C4B5FD] hover:underline">
              Documentation
            </NavLink>
            <NavLink to="/verify" className="hover:text-white">
              Verify a Proof
            </NavLink>
            <a
              href="https://explorer.solana.com/address/7QC5jYYPHqr19sdiCaMqfTmGBzstJfP8Jp4HJpvYTtwB?cluster=devnet"
              target="_blank"
              rel="noreferrer"
              className="hover:text-white"
            >
              Public Ledger
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
