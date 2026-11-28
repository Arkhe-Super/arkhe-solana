import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  buildUnsignedMemoTransaction,
  buildUnsignedSolTransferTransaction,
  bytesToBase64,
  devnetRpc,
} from "./devnet";

interface SolanaWalletProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  isBackpack?: boolean;
  publicKey?: { toBase58(): string; toString(): string } | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<{
    publicKey: { toBase58(): string; toString(): string };
  }>;
  disconnect(): Promise<void>;
  signTransaction?: (tx: unknown) => Promise<{ serialize(): Uint8Array }>;
  signAndSendTransaction?: (
    tx: unknown,
    opts?: Record<string, unknown>,
  ) => Promise<{ signature: string } | string>;
  request?: (args: { method: string; params?: unknown }) => Promise<unknown>;
  on?: (event: string, cb: (...args: unknown[]) => void) => void;
}

interface WalletContextValue {
  address: string | null;
  providerName: string | null;
  balanceSol: number | null;
  connecting: boolean;
  error: string | null;
  hasWallet: boolean;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  refreshBalance: () => Promise<void>;
  sendDevnetMemo: (memoJson: string) => Promise<string>;
  sendDevnetSol: (toAddress: string, lamports: bigint) => Promise<string>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

function detectProvider(): {
  provider: SolanaWalletProvider | null;
  name: string | null;
} {
  if (typeof window === "undefined") return { provider: null, name: null };
  const w = window as unknown as Record<string, unknown>;
  const phantom = (w.phantom as { solana?: SolanaWalletProvider } | undefined)
    ?.solana;
  if (phantom?.isPhantom) return { provider: phantom, name: "Phantom" };
  const solflare = w.solflare as SolanaWalletProvider | undefined;
  if (solflare?.isSolflare) return { provider: solflare, name: "Solflare" };
  const backpack = w.backpack as { solana?: SolanaWalletProvider } | undefined;
  if (backpack?.solana) return { provider: backpack.solana, name: "Backpack" };
  const sol = w.solana as SolanaWalletProvider | undefined;
  if (sol) return { provider: sol, name: sol.isPhantom ? "Phantom" : "Solana Wallet" };
  return { provider: null, name: null };
}

async function waitForConfirmation(signature: string): Promise<void> {
  for (let i = 0; i < 35; i++) {
    const status = (await devnetRpc("getSignatureStatuses", [
      [signature],
      { searchTransactionHistory: true },
    ])) as {
      value: Array<{ err: unknown; confirmationStatus?: string } | null>;
    };
    const item = status?.value?.[0];
    if (item?.err) {
      throw new Error(`Devnet tx failed: ${JSON.stringify(item.err)}`);
    }
    if (
      item?.confirmationStatus === "confirmed" ||
      item?.confirmationStatus === "finalized"
    ) {
      return;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
}

async function signAndBroadcastRawWireTx(
  provider: SolanaWalletProvider,
  wireTx: Uint8Array,
): Promise<string> {
  // Phantom/Solflare/Backpack support Wallet Standard or legacy `.request({ method: "signAndSendTransaction" })`
  // with base58/base64 or web3-like object `{ serializeMessage(), serialize() }`.
  const wireBase64 = bytesToBase64(wireTx);

  // Build minimal Transaction-like adapter for wallets expecting `.serialize()` / `.serializeMessage()`
  const messageBytes = wireTx.slice(65); // 1 byte sig count + 64 byte empty sig
  const txLike = {
    serialize: () => wireTx,
    serializeMessage: () => messageBytes,
  };

  if (typeof provider.signTransaction === "function") {
    const signed = await provider.signTransaction(txLike);
    const signedBytes = signed.serialize();
    const sig = (await devnetRpc("sendTransaction", [
      bytesToBase64(signedBytes),
      { encoding: "base64", preflightCommitment: "confirmed" },
    ])) as string;
    await waitForConfirmation(sig);
    return sig;
  }

  if (typeof provider.signAndSendTransaction === "function") {
    const res = await provider.signAndSendTransaction(txLike, {
      preflightCommitment: "confirmed",
    });
    const sig = typeof res === "string" ? res : res.signature;
    await waitForConfirmation(sig);
    return sig;
  }

  if (typeof provider.request === "function") {
    const res = (await provider.request({
      method: "signAndSendTransaction",
      params: { message: wireBase64 },
    })) as { signature?: string } | string;
    const sig = typeof res === "string" ? res : res?.signature || "";
    if (!sig) throw new Error("Wallet did not return a signature");
    await waitForConfirmation(sig);
    return sig;
  }

  throw new Error("Connected wallet does not expose signTransaction");
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [providerName, setProviderName] = useState<string | null>(null);
  const [balanceSol, setBalanceSol] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasWallet, setHasWallet] = useState(false);

  const refreshBalance = useCallback(async (addr?: string | null) => {
    const target = addr ?? address;
    if (!target) {
      setBalanceSol(null);
      return;
    }
    try {
      const res = (await devnetRpc("getBalance", [
        target,
        { commitment: "confirmed" },
      ])) as { value: number };
      setBalanceSol(Number((res.value / 1_000_000_000).toFixed(6)));
    } catch {
      // Keep previous balance on transient RPC hiccup
    }
  }, [address]);

  useEffect(() => {
    const detected = detectProvider();
    setHasWallet(Boolean(detected.provider));
    setProviderName(detected.name);
    if (detected.provider?.publicKey) {
      const addr = detected.provider.publicKey.toBase58();
      setAddress(addr);
      refreshBalance(addr);
    }
  }, [refreshBalance]);

  const connect = useCallback(async () => {
    setError(null);
    const { provider, name } = detectProvider();
    if (!provider) {
      setError("No Solana wallet detected. Install Phantom, Solflare, or Backpack (set to Devnet).");
      return;
    }
    setConnecting(true);
    try {
      const resp = await provider.connect();
      const addr = resp.publicKey.toBase58();
      setAddress(addr);
      setProviderName(name);
      await refreshBalance(addr);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Wallet connection cancelled");
    } finally {
      setConnecting(false);
    }
  }, [refreshBalance]);

  const disconnect = useCallback(async () => {
    const { provider } = detectProvider();
    try {
      await provider?.disconnect();
    } catch {
      // ignore
    }
    setAddress(null);
    setBalanceSol(null);
  }, []);

  const sendDevnetMemo = useCallback(
    async (memoJson: string): Promise<string> => {
      const { provider } = detectProvider();
      if (!provider || !address) {
        throw new Error("Connect a Solana Devnet wallet (Phantom/Solflare) first.");
      }
      const bh = (await devnetRpc("getLatestBlockhash", [
        { commitment: "confirmed" },
      ])) as { value: { blockhash: string } };
      const wireTx = buildUnsignedMemoTransaction(
        address,
        bh.value.blockhash,
        memoJson,
      );
      const sig = await signAndBroadcastRawWireTx(provider, wireTx);
      await refreshBalance(address);
      return sig;
    },
    [address, refreshBalance],
  );

  const sendDevnetSol = useCallback(
    async (toAddress: string, lamports: bigint): Promise<string> => {
      const { provider } = detectProvider();
      if (!provider || !address) {
        throw new Error("Connect a Solana Devnet wallet first.");
      }
      const bh = (await devnetRpc("getLatestBlockhash", [
        { commitment: "confirmed" },
      ])) as { value: { blockhash: string } };
      const wireTx = buildUnsignedSolTransferTransaction(
        address,
        toAddress,
        lamports,
        bh.value.blockhash,
      );
      const sig = await signAndBroadcastRawWireTx(provider, wireTx);
      await refreshBalance(address);
      return sig;
    },
    [address, refreshBalance],
  );

  return (
    <WalletContext.Provider
      value={{
        address,
        providerName,
        balanceSol,
        connecting,
        error,
        hasWallet,
        connect,
        disconnect,
        refreshBalance: () => refreshBalance(address),
        sendDevnetMemo,
        sendDevnetSol,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}
