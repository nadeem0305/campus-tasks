"use client";

import { useMemo } from "react";
import { Adapter, WalletAdapterNetwork, WalletError, WalletNotReadyError } from "@solana/wallet-adapter-base";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { CoinbaseWalletAdapter } from "@solana/wallet-adapter-coinbase";
import { TrustWalletAdapter } from "@solana/wallet-adapter-trust";
import { ExodusWalletAdapter } from "@solana/wallet-adapter-exodus";
import { Coin98WalletAdapter } from "@solana/wallet-adapter-coin98";
import { NightlyWalletAdapter } from "@solana/wallet-adapter-nightly";
import { LedgerWalletAdapter } from "@solana/wallet-adapter-ledger";
import "@solana/wallet-adapter-react-ui/styles.css";
import { RPC_URL, WALLET_ERROR_EVENT, friendlyError } from "@/lib/program";
import { demoWallets } from "@/lib/demoWallet";

// Any wallet that supports the Wallet Standard (Phantom, Solflare, Backpack, OKX, Glow, ...) is
// detected automatically. The adapters below add wallets that only support the older connection
// method, and make the wallet picker list popular wallets with install links even when none is
// installed. If a wallet is detected both ways, the library keeps only one entry.
export default function Providers({ children }: { children: React.ReactNode }) {
  const wallets = useMemo(
    () => [
      new PhantomWalletAdapter(),
      new SolflareWalletAdapter({ network: WalletAdapterNetwork.Devnet }),
      new CoinbaseWalletAdapter(),
      new TrustWalletAdapter(),
      new ExodusWalletAdapter(),
      new Coin98WalletAdapter(),
      new NightlyWalletAdapter(),
      new LedgerWalletAdapter(),
      ...demoWallets(), // localhost demo recording only, see src/lib/demoWallet.ts
    ],
    [],
  );

  return (
    <ConnectionProvider endpoint={RPC_URL}>
      <WalletProvider
        wallets={wallets}
        autoConnect
        onError={(e: WalletError, adapter?: Adapter) => {
          console.warn(`[wallet] ${e.name}: ${e.message}`);
          // Picking a wallet that isn't installed: open its install page (the library's default).
          if (e instanceof WalletNotReadyError && adapter) window.open(adapter.url, "_blank", "noopener");
          // Board listens for this and shows the message on screen.
          window.dispatchEvent(new CustomEvent(WALLET_ERROR_EVENT, { detail: friendlyError(e) }));
        }}
      >
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
