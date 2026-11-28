// LOCAL DEMO ONLY: a wallet that signs with a fixed test keypair, so demo screenshots and videos can
// be recorded without a browser extension. It only turns on when ALL of these are true:
//   - the site runs on localhost
//   - NEXT_PUBLIC_DEMO_KEYS is set (in app/.env.local only, never on Vercel)
//   - the URL has ?demo=poster or ?demo=worker
// The keys are devnet test keys with test SOL. Never put a real wallet's key here.

import {
  BaseSignerWalletAdapter,
  WalletName,
  WalletNotConnectedError,
  WalletReadyState,
} from "@solana/wallet-adapter-base";
import { Keypair, PublicKey, Transaction, TransactionVersion, VersionedTransaction } from "@solana/web3.js";

const ROLES = { poster: { index: 0, label: "Ama (poster)" }, worker: { index: 1, label: "Kofi (helper)" } } as const;

const ICON =
  "data:image/svg+xml;base64," +
  btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#2ebd7a"/><path d="M32 12l5.9 12.6 13.6 1.6-10 9.4 2.7 13.5L32 42.3l-12.2 6.8 2.7-13.5-10-9.4 13.6-1.6z" fill="#0b0c0e"/></svg>',
  );

class DemoWalletAdapter extends BaseSignerWalletAdapter {
  name: WalletName<string>;
  url = "https://github.com/nadeem0305/campus-tasks";
  icon = ICON;
  readyState = WalletReadyState.Installed;
  supportedTransactionVersions: ReadonlySet<TransactionVersion> = new Set<TransactionVersion>(["legacy", 0]);
  private keypair: Keypair | null = null;

  constructor(
    private readonly secret: Uint8Array,
    label: string,
  ) {
    super();
    this.name = `Demo: ${label}` as WalletName<string>;
  }

  get publicKey(): PublicKey | null {
    return this.keypair?.publicKey ?? null;
  }

  get connecting() {
    return false;
  }

  async connect() {
    this.keypair = Keypair.fromSecretKey(this.secret);
    this.emit("connect", this.keypair.publicKey);
  }

  async disconnect() {
    this.keypair = null;
    this.emit("disconnect");
  }

  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    if (!this.keypair) throw new WalletNotConnectedError();
    if (tx instanceof VersionedTransaction) tx.sign([this.keypair]);
    else tx.partialSign(this.keypair);
    return tx;
  }
}

/** The demo wallet for this page, or nothing (which is always the case outside localhost). */
export function demoWallets(): DemoWalletAdapter[] {
  if (typeof window === "undefined" || window.location.hostname !== "localhost") return [];
  const keys = process.env.NEXT_PUBLIC_DEMO_KEYS?.split(",");
  const role = new URLSearchParams(window.location.search).get("demo") as keyof typeof ROLES | null;
  if (!keys || !role || !(role in ROLES)) return [];
  const { index, label } = ROLES[role];
  const secret = Uint8Array.from(atob(keys[index]), (c) => c.charCodeAt(0));
  return [new DemoWalletAdapter(secret, label)];
}
