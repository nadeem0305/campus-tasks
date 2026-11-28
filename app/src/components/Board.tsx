"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  ARBITER,
  MAX_DESCRIPTION,
  MAX_NOTE,
  MAX_TITLE,
  NoteKind,
  POSTING_COST_SOL,
  PROGRAM_CONFIGURED,
  WALLET_ERROR_EVENT,
  REVIEW_PERIOD_SECS,
  Status,
  Task,
  TaskNotes,
  acceptTaskIx,
  approveTaskIx,
  byteLength,
  cancelTaskIx,
  claimPaymentIx,
  createTaskIx,
  disputeTaskIx,
  explorerTx,
  fetchTaskNotes,
  fetchTasks,
  friendlyError,
  lamportsToSol,
  markDoneIx,
  memoIx,
  reclaimTaskIx,
  resolveDisputeIx,
  sendIx,
  short,
  solToLamports,
  withdrawTaskIx,
} from "@/lib/program";
import { formatGhs, formatSol, useGhsPerSol } from "@/lib/price";

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false },
);

type Tab = "open" | "posted" | "jobs" | "disputes";
type Run = (
  key: string,
  success: string,
  makeIxs: (me: PublicKey) => TransactionInstruction[],
  needsSol?: number,
) => Promise<boolean>;

const HOW_IT_WORKS = [
  { n: 1, title: "Post & lock", text: "Your payment is locked on Solana, not sent." },
  { n: 2, title: "A student takes it", text: "They must finish before your deadline." },
  { n: 3, title: "They show proof", text: "They mark it done and say what they did." },
  { n: 4, title: "You approve or dispute", text: "Wrong? A campus moderator decides." },
];

const DEADLINES = [
  { label: "10 min", secs: 10 * 60 },
  { label: "1 hour", secs: 3600 },
  { label: "3 hours", secs: 3 * 3600 },
  { label: "1 day", secs: 86400 },
  { label: "3 days", secs: 3 * 86400 },
];

const nowSecs = () => Math.floor(Date.now() / 1000);

// Current time in seconds, ticking every second (drives the countdowns). 0 while prerendering.
const subscribeToClock = (tick: () => void) => {
  const id = setInterval(tick, 1000);
  return () => clearInterval(id);
};
const useNow = () => useSyncExternalStore(subscribeToClock, nowSecs, () => 0);

function duration(secs: number) {
  const s = Math.max(0, Math.round(secs));
  if (s >= 86400) return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}

export default function Board() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, signTransaction } = useWallet();
  const ghsPerSol = useGhsPerSol();
  const now = useNow();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Record<string, TaskNotes>>({});
  const [balance, setBalance] = useState<number | null>(null);
  const [loading, setLoading] = useState(PROGRAM_CONFIGURED);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; sig?: string; error?: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>("open");
  const [loadError, setLoadError] = useState<string | null>(null);

  const isArbiter = !!publicKey && !!ARBITER?.equals(publicKey);

  const refresh = useCallback(async () => {
    try {
      const all = await fetchTasks(connection);
      setTasks(all);
      setLoadError(null);
      if (publicKey) {
        setBalance((await connection.getBalance(publicKey)) / 1e9);
        // Notes are only shown to the people involved in a job (and the moderator for disputes).
        const relevant = all.filter(
          (t) =>
            t.status !== Status.Open &&
            (t.poster.equals(publicKey) ||
              t.worker?.equals(publicKey) ||
              (t.status === Status.Disputed && ARBITER?.equals(publicKey))),
        );
        const entries = await Promise.all(
          relevant.map(async (t) => [t.address.toBase58(), await fetchTaskNotes(connection, t)] as const),
        );
        setNotes(Object.fromEntries(entries));
      }
    } catch (e) {
      // Shown as its own banner so it doesn't wipe out the result of something the user just did.
      setLoadError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }, [connection, publicKey]);

  // Wallet problems (connect failed, wallet not installed, ...) are raised in Providers.
  useEffect(() => {
    const show = (e: Event) => setNotice({ text: (e as CustomEvent<string>).detail, error: true });
    window.addEventListener(WALLET_ERROR_EVENT, show);
    return () => window.removeEventListener(WALLET_ERROR_EVENT, show);
  }, []);

  // Load now, then poll every 10s while the tab is visible (plain HTTP: venue networks often block WebSockets).
  useEffect(() => {
    if (!PROGRAM_CONFIGURED) return;
    const first = setTimeout(refresh, 0);
    const id = setInterval(() => !document.hidden && refresh(), 10_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [refresh]);

  const run: Run = async (key, success, makeIxs, needsSol = 0.0001) => {
    if (!publicKey) {
      setNotice({ text: "Connect your wallet first.", error: true });
      return false;
    }
    // Catch "not enough SOL" before the wallet opens, instead of a confusing wallet error.
    if (balance !== null && balance < needsSol) {
      setNotice({
        text: `This needs about ${formatSol(needsSol)} but your wallet has ${formatSol(balance)} on Devnet. Get free test SOL at faucet.solana.com.`,
        error: true,
      });
      return false;
    }
    setBusy(key);
    setNotice(null);
    try {
      const sig = await sendIx(connection, publicKey, { signTransaction, sendTransaction }, ...makeIxs(publicKey));
      setNotice({ text: success, sig });
      await refresh();
      return true;
    } catch (e) {
      setNotice({ text: friendlyError(e), error: true });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const lists: Record<Tab, Task[]> = {
    open: tasks.filter((t) => t.status === Status.Open && t.deadline > now),
    posted: publicKey ? tasks.filter((t) => t.poster.equals(publicKey)) : [],
    jobs: publicKey ? tasks.filter((t) => t.worker?.equals(publicKey)) : [],
    disputes: tasks.filter((t) => t.status === Status.Disputed),
  };
  const tabs: [Tab, string][] = [
    ["open", "Open jobs"],
    ["posted", "My posts"],
    ["jobs", "Jobs I took"],
    ...(isArbiter ? ([["disputes", "⚖️ Disputes"]] as [Tab, string][]) : []),
  ];
  // A shared link (/?job=<address>) shows that one job at the top.
  const sharedId = useSyncExternalStore(subscribeNever, readSharedJobId, () => null);
  const shared = sharedId ? tasks.find((t) => t.address.toBase58() === sharedId) : undefined;
  const visible = lists[tab].filter((t) => t.address.toBase58() !== sharedId);

  const card = (t: Task, highlight = false) => (
    <TaskCard
      key={t.address.toBase58()}
      task={t}
      notes={notes[t.address.toBase58()] ?? {}}
      me={publicKey}
      isArbiter={isArbiter}
      now={now}
      ghsPerSol={ghsPerSol}
      busy={busy}
      run={run}
      highlight={highlight}
    />
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6 sm:pt-10">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3 sm:mb-8 sm:gap-4">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-2xl bg-gold text-xl text-paper sm:size-12 sm:text-2xl">
            ★
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Campus Tasks</h1>
            <p className="text-sm text-muted">Small jobs. Guaranteed pay.</p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <WalletMultiButton />
          {publicKey && balance !== null && (
            <span className="text-xs text-muted">
              {isArbiter && <span className="mr-1 font-semibold text-gold">Moderator ·</span>}
              {formatSol(balance)} · ≈ {formatGhs(balance * ghsPerSol)} ·{" "}
              <a className="underline hover:text-ink" href="https://faucet.solana.com" target="_blank" rel="noreferrer">
                get test SOL
              </a>
            </span>
          )}
        </div>
      </header>

      {/* Phones: one compact scrollable row so the jobs stay near the top. Larger screens: 4 cards. */}
      <ol className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:mb-8 sm:grid sm:grid-cols-4 sm:gap-px sm:overflow-hidden sm:rounded-2xl sm:border sm:border-line sm:bg-line sm:p-0">
        {HOW_IT_WORKS.map((s) => (
          <li
            key={s.n}
            className="shrink-0 rounded-full border border-line bg-card px-3 py-1.5 sm:rounded-none sm:border-0 sm:p-4"
          >
            <div className="hidden text-xs font-semibold text-brand sm:block">STEP {s.n}</div>
            <div className="whitespace-nowrap text-xs font-semibold sm:mt-1 sm:whitespace-normal sm:text-sm">
              <span className="text-brand sm:hidden">{s.n}. </span>
              {s.title}
            </div>
            <div className="mt-0.5 hidden text-xs leading-relaxed text-muted sm:block">{s.text}</div>
          </li>
        ))}
      </ol>

      {!PROGRAM_CONFIGURED && (
        <div className="mb-6 rounded-2xl border border-gold/40 bg-gold/10 p-4 text-sm">
          The escrow program is not connected yet. Put its program ID in <code>app/.env.local</code> as{" "}
          <code>NEXT_PUBLIC_PROGRAM_ID=...</code> and restart the dev server.
        </div>
      )}

      {loadError && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold/40 bg-gold/10 p-4 text-sm">
          <span>
            <strong>Couldn&apos;t load the latest jobs.</strong> {loadError} Retrying automatically.
          </span>
          <button onClick={refresh} className="rounded-full border border-gold/60 px-3 py-1 font-medium hover:bg-gold/20">
            Retry now
          </button>
        </div>
      )}

      {publicKey && balance !== null && balance < 0.01 && (
        <div className="mb-6 rounded-2xl border border-gold/40 bg-gold/10 p-4 text-sm">
          <strong>Your wallet has {formatSol(balance)} on Devnet.</strong> You need a little SOL for network fees. Make
          sure your wallet is switched to <strong>Devnet</strong>, then get free test SOL at{" "}
          <a className="underline" href="https://faucet.solana.com" target="_blank" rel="noreferrer">
            faucet.solana.com
          </a>{" "}
          using this address: <code className="break-all text-xs">{publicKey.toBase58()}</code>
        </div>
      )}

      {notice && (
        <div
          role={notice.error ? "alert" : "status"}
          className={`mb-6 flex items-start justify-between gap-3 rounded-2xl border p-4 text-sm ${notice.error ? "border-flag-red/30 bg-flag-red/10 text-flag-red" : "border-brand/30 bg-brand/10 text-brand"}`}
        >
          <span>
            {notice.text}{" "}
            {notice.sig && (
              <a className="font-medium underline" href={explorerTx(notice.sig)} target="_blank" rel="noreferrer">
                See it on Solana Explorer
              </a>
            )}
          </span>
          <button aria-label="Dismiss" onClick={() => setNotice(null)} className="opacity-60 hover:opacity-100">
            ✕
          </button>
        </div>
      )}

      {publicKey ? (
        <PostTaskForm
          ghsPerSol={ghsPerSol}
          disabled={!PROGRAM_CONFIGURED || busy !== null}
          posting={busy === "post"}
          onPost={(title, details, sol, ghs, deadlineSecs) =>
            run(
              "post",
              `Posted "${title}". ${formatGhs(ghs)} is locked in escrow until you approve.`,
              (me) => [createTaskIx(me, BigInt(Date.now()), solToLamports(sol), nowSecs() + deadlineSecs, title, details)],
              sol + POSTING_COST_SOL,
            )
          }
        />
      ) : (
        <ConnectHelp />
      )}

      {sharedId && !loading && (
        <section className="mb-6">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-semibold">🔗 Job shared with you</span>
            <button onClick={() => (window.location.search = "")} className="text-muted underline hover:text-ink">
              See all jobs
            </button>
          </div>
          {shared ? (
            <ul>{card(shared, true)}</ul>
          ) : (
            <p className="rounded-2xl border border-dashed border-line p-5 text-sm text-muted">
              This job isn&apos;t available anymore. It was probably completed or cancelled. Check the open jobs below.
            </p>
          )}
        </section>
      )}

      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${tab === key ? "bg-ink text-paper" : "border border-line bg-card text-muted hover:text-ink"}`}
          >
            {label}
            {lists[key].length > 0 && <span className="ml-1.5 opacity-60">{lists[key].length}</span>}
          </button>
        ))}
      </nav>

      {loading ? (
        <ul className="flex flex-col gap-3" aria-label="Loading jobs">
          {[0, 1, 2].map((i) => (
            <li key={i} className="animate-pulse rounded-2xl border border-line bg-card p-5">
              <div className="flex justify-between gap-4">
                <div className="h-5 w-2/3 rounded bg-raised" />
                <div className="h-5 w-16 rounded bg-raised" />
              </div>
              <div className="mt-3 h-3 w-1/2 rounded bg-raised" />
              <div className="mt-5 grid grid-cols-4 gap-1.5">
                {[0, 1, 2, 3].map((j) => (
                  <div key={j} className="h-1.5 rounded-full bg-raised" />
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : visible.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line p-8 text-center text-muted">
          {tab !== "open" && !publicKey
            ? "Connect your wallet to see your jobs."
            : {
                open: "No open jobs right now. Post the first one!",
                posted: "You haven't posted any jobs yet.",
                jobs: "You haven't taken any jobs yet. Check Open jobs.",
                disputes: "No disputes to settle. 🎉",
              }[tab]}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">{visible.map((t) => card(t))}</ul>
      )}

      <footer className="mt-12 text-center text-xs text-muted">
        Solana devnet · test money only · payments held by an on-chain escrow program
      </footer>
    </div>
  );
}

// Shown before a wallet is connected: which wallets this browser has, and what to do if none.
function ConnectHelp() {
  const { wallets } = useWallet();
  // Wallet extensions only exist in the browser, so wait until after hydration to look for them.
  const mounted = useSyncExternalStore(subscribeNever, () => true, () => false);
  if (!mounted) return <div className="mb-6 h-16 rounded-2xl border border-dashed border-line bg-card" />;
  const installed = wallets.filter((w) => w.readyState === WalletReadyState.Installed).map((w) => w.adapter.name);
  const isBrave = typeof navigator !== "undefined" && "brave" in navigator;

  return (
    <div className="mb-6 rounded-2xl border border-dashed border-line bg-card p-4 text-sm sm:p-5">
      <p>
        <strong>Connect a Solana wallet to post or take jobs.</strong>{" "}
        <span className="text-muted">
          {installed.length > 0 ? (
            <>
              Found: <span className="text-ink">{installed.join(", ")}</span>. Set it to Devnet (test money).
            </>
          ) : (
            "No wallet found in this browser yet. Any Solana wallet works, set to Devnet (test money)."
          )}
        </span>
      </p>
      <details className="mt-2 text-muted">
        <summary className="cursor-pointer text-ink">Help connecting a wallet</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            No wallet yet? Install Phantom, Solflare or Backpack, then <span className="text-ink">refresh this page</span>.
            Extensions only appear after a refresh.
          </li>
          <li>On your phone? Open this site inside your wallet app&apos;s built-in browser.</li>
          <li>Not detected? Check the extension is enabled and you&apos;re not in an incognito window.</li>
          <li>Clicked your wallet but nothing happened? Unlock the wallet extension with your password and try again.</li>
          <li>Look for a wallet popup hiding behind this window, and click Connect / Approve in it.</li>
          <li>
            Wallet says <span className="text-ink">&quot;Request blocked&quot;</span> or{" "}
            <span className="text-ink">&quot;This dApp could be malicious&quot;</span>? It&apos;s almost always set to
            Mainnet, where this app doesn&apos;t exist. Switch it to <span className="text-ink">Devnet</span> (Phantom:
            Settings → Developer Settings → Testnet Mode → Solana Devnet) and try again.
          </li>
          {isBrave && (
            <li>
              <span className="text-ink">You&apos;re using Brave.</span> Its built-in wallet can block other wallets. Open{" "}
              <code className="text-ink">brave://settings/wallet</code> and set{" "}
              <span className="text-ink">Default Solana wallet</span> to{" "}
              <span className="text-ink">Extensions (no fallback)</span>, then refresh this page.
            </li>
          )}
          <li>Still stuck? A red message above will say what your wallet reported.</li>
        </ul>
      </details>
    </div>
  );
}

const subscribeNever = () => () => {};
const readSharedJobId = () => new URLSearchParams(window.location.search).get("job");

function PostTaskForm({
  ghsPerSol,
  disabled,
  posting,
  onPost,
}: {
  ghsPerSol: number;
  disabled: boolean;
  posting: boolean;
  onPost: (title: string, details: string, sol: number, ghs: number, deadlineSecs: number) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [ghs, setGhs] = useState("20");
  const [deadline, setDeadline] = useState(3 * 3600);

  const cedis = Number(ghs);
  const sol = Number((cedis / ghsPerSol).toFixed(6));
  // The first thing stopping the post, in plain words (null = ready to post).
  const problem = !title.trim()
    ? "Add a title to post your job."
    : byteLength(title) > MAX_TITLE
      ? "The title is too long. Keep it under 64 characters."
      : byteLength(details) > MAX_DESCRIPTION
        ? "The details are too long. Keep them under 256 characters."
        : !Number.isFinite(cedis) || cedis <= 0
          ? "Enter how much you'll pay, in cedis."
          : cedis > 10_000
            ? "That's a lot for a campus job. Keep it under GH₵ 10,000."
            : null;
  const valid = problem === null && sol > 0;

  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-sm transition ${active ? "border-ink bg-ink text-paper" : "border-line text-muted hover:text-ink"}`;

  return (
    <form
      className="mb-8 flex flex-col gap-4 rounded-2xl border border-line bg-card p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        if (await onPost(title.trim(), details.trim(), sol, cedis, deadline)) {
          setTitle("");
          setDetails("");
        }
      }}
    >
      <h2 className="text-lg font-semibold">Post a job</h2>
      <input
        className="rounded-xl border border-line bg-paper px-4 py-3 outline-none placeholder:text-muted/70 focus:border-brand"
        placeholder='What do you need? e.g. "Print my assignment and bring it to Hall 3"'
        maxLength={MAX_TITLE}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className="rounded-xl border border-line bg-paper px-4 py-3 outline-none placeholder:text-muted/70 focus:border-brand"
        placeholder="Details: where, when, what counts as done. Don't put phone numbers here, it's public."
        maxLength={MAX_DESCRIPTION}
        rows={2}
        value={details}
        onChange={(e) => setDetails(e.target.value)}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className="w-20 text-sm text-muted">Pay</span>
        <label className="flex items-center gap-2 rounded-xl border border-line bg-paper px-3 py-1.5 focus-within:border-brand">
          <span className="text-sm text-muted">GH₵</span>
          <input
            className="w-16 bg-transparent text-lg font-semibold outline-none"
            type="number"
            min="1"
            step="1"
            value={ghs}
            onChange={(e) => setGhs(e.target.value)}
          />
        </label>
        {[10, 20, 50, 100].map((v) => (
          <button type="button" key={v} onClick={() => setGhs(String(v))} className={chip(ghs === String(v))}>
            {v}
          </button>
        ))}
        <span className="text-xs text-muted">= {formatSol(sol || 0)}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="w-20 text-sm text-muted">Done within</span>
        {DEADLINES.map((d) => (
          <button type="button" key={d.secs} onClick={() => setDeadline(d.secs)} className={chip(deadline === d.secs)}>
            {d.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className={`text-xs ${problem && title ? "text-gold" : "text-muted"}`}>
          {problem && title
            ? problem
            : "If nobody finishes in time, you get your money back. Cancel any time before someone takes it."}
        </p>
        <button
          type="submit"
          disabled={disabled || !valid}
          className="rounded-full bg-brand px-5 py-2.5 font-semibold text-paper transition hover:bg-brand-dark disabled:opacity-40"
        >
          {posting ? "Waiting for wallet…" : "🔒 Post & lock payment"}
        </button>
      </div>
    </form>
  );
}

type Action = { label: string; kind?: "primary" | "secondary" | "danger"; note?: NoteKind; ixs: (me: PublicKey) => TransactionInstruction[]; success: string };

const NOTE_PROMPT: Record<NoteKind, { label: string; placeholder: string; required: boolean }> = {
  contact: {
    label: "Leave a note for the poster (optional)",
    placeholder: 'e.g. "On my way, I\'ll be at Hall 3 by 4pm. Telegram: @kofi"',
    required: false,
  },
  proof: {
    label: "What did you do? This is your proof if there's a dispute.",
    placeholder: 'e.g. "Left it with the Hall 3 porter at 3:40pm" or a link to a photo',
    required: true,
  },
  dispute: {
    label: "What's wrong? The moderator will read this.",
    placeholder: 'e.g. "Nothing was delivered to Hall 3, the porter has nothing"',
    required: true,
  },
};

function TaskCard({
  task: t,
  notes,
  me,
  isArbiter,
  now,
  ghsPerSol,
  busy,
  run,
  highlight = false,
}: {
  task: Task;
  notes: TaskNotes;
  me: PublicKey | null;
  isArbiter: boolean;
  now: number;
  ghsPerSol: number;
  busy: string | null;
  run: Run;
  highlight?: boolean;
}) {
  const [pending, setPending] = useState<Action | null>(null);
  const [note, setNote] = useState("");
  const [shareLabel, setShareLabel] = useState("🔗 Share");

  // Phones: the share sheet (WhatsApp, Telegram, ...). Computers: copy the link.
  const share = async () => {
    const url = `${window.location.origin}/?job=${t.address.toBase58()}`;
    const ghsText = formatGhs(lamportsToSol(t.lamports) * ghsPerSol);
    const text = `${t.title} (${ghsText}, payment already locked) on Campus Tasks`;
    try {
      if (navigator.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
        await navigator.share({ title: t.title, text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text}: ${url}`);
      setShareLabel("✓ Link copied");
    } catch {
      setShareLabel("Couldn't copy");
    }
    setTimeout(() => setShareLabel("🔗 Share"), 2000);
  };

  const key = t.address.toBase58();
  const isPoster = !!me && t.poster.equals(me);
  const isWorker = !!me && !!t.worker?.equals(me);
  const ghs = formatGhs(lamportsToSol(t.lamports) * ghsPerSol);
  const helper = isWorker ? "you" : t.worker ? short(t.worker) : "";
  const toDeadline = t.deadline - now;
  const reviewLeft = t.doneAt + REVIEW_PERIOD_SECS - now;

  // What this person can do right now, and what the card should tell them.
  let hint = "";
  const actions: Action[] = [];
  const approve: Action = {
    label: `💸 Approve & pay ${ghs}`,
    ixs: () => [approveTaskIx(t)],
    success: `Approved. ${ghs} was sent to ${helper}. Job closed.`,
  };

  if (t.status === Status.Open) {
    if (isPoster) {
      hint = "Waiting for a helper. You can cancel any time for a full refund.";
      actions.push({ label: "Cancel & refund", kind: "danger", ixs: () => [cancelTaskIx(t)], success: `Cancelled. ${ghs} was refunded to you.` });
    } else if (toDeadline <= 0) {
      hint = "This job's deadline has passed.";
    } else {
      hint = "The payment is already locked, so you're guaranteed to be paid for doing the job.";
      if (me)
        actions.push({
          label: "🙋 Take this job",
          note: "contact",
          ixs: (m) => [acceptTaskIx(t, m)],
          success: `You took "${t.title}". Finish it within ${duration(toDeadline)}, then mark it done.`,
        });
    }
  } else if (t.status === Status.Taken) {
    if (isWorker) {
      hint =
        toDeadline > 0
          ? `Finish within ${duration(toDeadline)}, then mark it done with proof. Can't make it? Give it back so someone else can.`
          : "The deadline has passed. Mark it done now if you finished, or the poster can take a refund.";
      actions.push({
        label: "✅ Mark as done",
        note: "proof",
        ixs: (m) => [markDoneIx(t, m)],
        success: "Marked as done. The poster will review your work.",
      });
      actions.push({
        label: "Give it back",
        kind: "secondary",
        ixs: (m) => [withdrawTaskIx(t, m)],
        success: "You gave the job back. It's open for someone else.",
      });
    } else if (isPoster) {
      if (toDeadline > 0) {
        hint = `${helper} is working on it. Due in ${duration(toDeadline)}.`;
        actions.push({ ...approve, kind: "secondary" });
      } else {
        hint = `${helper} missed the deadline. You can take your money back, or approve if they actually did it.`;
        actions.push({
          label: `↩️ Get my ${ghs} back`,
          kind: "danger",
          ixs: () => [reclaimTaskIx(t)],
          success: `Refunded. ${ghs} is back in your wallet.`,
        });
        actions.push({ ...approve, kind: "secondary" });
      }
    } else hint = "Someone is working on this.";
  } else if (t.status === Status.Done) {
    if (isPoster) {
      if (reviewLeft > 0) {
        hint = `${helper} says it's done. Check the proof below. If you do nothing, they can collect the payment themselves in ${duration(reviewLeft)}.`;
        actions.push(approve);
        actions.push({
          label: "⚠️ It's not done",
          kind: "danger",
          note: "dispute",
          ixs: () => [disputeTaskIx(t)],
          success: "Dispute opened. The campus moderator will review it. The money stays locked until then.",
        });
      } else {
        hint = "Your review time is over, so the helper can now collect the payment.";
        actions.push(approve);
      }
    } else if (isWorker) {
      if (reviewLeft > 0) hint = `The poster is reviewing your work. If they don't respond, you can collect in ${duration(reviewLeft)}.`;
      else {
        hint = "The poster didn't respond in time. The payment is yours to collect.";
        actions.push({
          label: `💸 Collect ${ghs}`,
          ixs: () => [claimPaymentIx(t)],
          success: `Collected. ${ghs} is in your wallet.`,
        });
      }
    } else hint = "Waiting for the poster to review.";
  } else if (t.status === Status.Disputed) {
    if (isArbiter) {
      hint = "Read both sides below, then decide who gets the money.";
      actions.push({
        label: `Pay the helper ${ghs}`,
        ixs: (m) => [resolveDisputeIx(t, m, true)],
        success: `Settled: ${ghs} paid to the helper.`,
      });
      actions.push({
        label: "Refund the poster",
        kind: "danger",
        ixs: (m) => [resolveDisputeIx(t, m, false)],
        success: `Settled: ${ghs} refunded to the poster.`,
      });
    } else hint = "A campus moderator is reviewing this job. The money stays locked until they decide.";
  }

  const confirm = async (a: Action) => {
    const text = note.trim();
    const ok = await run(key, a.success, (m) => {
      const ixs = a.ixs(m);
      return a.note && text ? [...ixs, memoIx(m, a.note, text)] : ixs;
    });
    if (ok) {
      setPending(null);
      setNote("");
    }
  };

  const steps = ["Posted", "Taken", "Done", "Paid"];
  const reached = t.status === Status.Disputed ? 3 : t.status + 1;
  const disputed = t.status === Status.Disputed;

  const button = (kind: Action["kind"] = "primary") =>
    `rounded-full px-4 py-2 text-sm font-semibold transition disabled:opacity-40 ${
      kind === "danger"
        ? "border border-flag-red/50 text-flag-red hover:bg-flag-red/10"
        : kind === "secondary"
          ? "border border-line text-ink hover:bg-raised"
          : "bg-brand text-paper hover:bg-brand-dark"
    }`;

  return (
    <li
      className={`rounded-2xl border bg-card p-5 ${disputed ? "border-flag-red/40" : highlight ? "border-gold/60 ring-1 ring-gold/30" : "border-line"}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold leading-snug">{t.title}</h3>
          {t.description && <p className="mt-1 text-sm text-muted">{t.description}</p>}
        </div>
        <div className="shrink-0 text-right">
          <div className="text-xl font-bold text-brand">{ghs}</div>
          <div className="text-xs text-muted">🔒 {formatSol(lamportsToSol(t.lamports))}</div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-1.5">
        {steps.map((label, i) => {
          const on = i < reached;
          const red = disputed && i === 2;
          return (
            <div key={label}>
              <div className={`h-1.5 rounded-full ${red ? "bg-flag-red" : on ? "bg-brand" : "bg-line"}`} />
              <div className={`mt-1 text-[11px] ${red ? "font-medium text-flag-red" : on ? "text-ink" : "text-muted"}`}>
                {red ? "Disputed" : label}
              </div>
            </div>
          );
        })}
      </div>

      {hint && <p className="mt-3 text-sm">{hint}</p>}

      {(notes.contact || notes.proof || notes.dispute) && (
        <div className="mt-3 flex flex-col gap-2 text-sm">
          {notes.contact && <Note label="👋 Helper's note" text={notes.contact} />}
          {notes.proof && <Note label="✅ Helper's proof" text={notes.proof} tone="brand" />}
          {notes.dispute && <Note label="⚠️ Poster's complaint" text={notes.dispute} tone="red" />}
        </div>
      )}

      {pending ? (
        <div className="mt-4 flex flex-col gap-2 rounded-xl border border-line bg-paper p-3">
          <label className="text-sm font-medium">{NOTE_PROMPT[pending.note!].label}</label>
          <input
            autoFocus
            className="rounded-lg border border-line bg-card px-3 py-2 text-sm outline-none placeholder:text-muted/70 focus:border-brand"
            placeholder={NOTE_PROMPT[pending.note!].placeholder}
            maxLength={MAX_NOTE}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <p className="text-xs text-muted">Notes are public on the blockchain. Don&apos;t share phone numbers.</p>
          <div className="flex gap-2">
            <button
              disabled={busy !== null || (NOTE_PROMPT[pending.note!].required && !note.trim())}
              onClick={() => confirm(pending)}
              className={button(pending.kind)}
            >
              {busy === key ? "Waiting for wallet…" : pending.label}
            </button>
            <button onClick={() => setPending(null)} className="px-3 text-sm text-muted hover:text-ink">
              Back
            </button>
          </div>
        </div>
      ) : (
        actions.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {actions.map((a) => (
              <button
                key={a.label}
                disabled={busy !== null}
                onClick={() => (a.note ? setPending(a) : confirm(a))}
                className={button(a.kind)}
              >
                {busy === key ? "Waiting for wallet…" : a.label}
              </button>
            ))}
          </div>
        )
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <p>
          Posted by {isPoster ? "you" : short(t.poster)}
          {t.worker && <> · taken by {helper}</>}
          {t.status !== Status.Disputed && (
            <> · {toDeadline > 0 ? `due in ${duration(toDeadline)}` : "deadline passed"}</>
          )}
        </p>
        {t.status === Status.Open && toDeadline > 0 && (
          <button onClick={share} className="rounded-full border border-line px-3 py-1 font-medium text-ink hover:bg-raised">
            {shareLabel}
          </button>
        )}
      </div>
    </li>
  );
}

function Note({ label, text, tone }: { label: string; text: string; tone?: "brand" | "red" }) {
  const style =
    tone === "brand" ? "border-brand/30 bg-brand/10" : tone === "red" ? "border-flag-red/30 bg-flag-red/10" : "border-line bg-paper";
  return (
    <div className={`rounded-xl border px-3 py-2 ${style}`}>
      <span className="font-medium">{label}:</span> <Linkify text={text} />
    </div>
  );
}

// Turns links in a note (e.g. a photo link as proof) into clickable links.
function Linkify({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/\S+)/g).map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a key={i} href={part} target="_blank" rel="noreferrer noopener" className="underline">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}
