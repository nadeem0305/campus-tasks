"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  MAX_DESCRIPTION,
  MAX_NOTE,
  MAX_TITLE,
  PROGRAM_CONFIGURED,
  Status,
  Task,
  TaskNotes,
  acceptTaskIx,
  approveTaskIx,
  byteLength,
  cancelTaskIx,
  createTaskIx,
  explorerTx,
  fetchTaskNotes,
  fetchTasks,
  friendlyError,
  lamportsToSol,
  markDoneIx,
  memoIx,
  sendIx,
  short,
  solToLamports,
  watchTasks,
} from "@/lib/program";
import { CATEGORIES, CategoryId, splitCategory, withCategory } from "@/lib/categories";
import { formatGhs, formatSol, useGhsPerSol } from "@/lib/price";

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false },
);

type Tab = "open" | "posted" | "jobs";
type Run = (key: string, success: string, makeIxs: (me: PublicKey) => TransactionInstruction[]) => Promise<boolean>;

const HOW_IT_WORKS = [
  { icon: "🔒", title: "Post & lock", text: "Your payment is locked on Solana. Not sent yet." },
  { icon: "🙋", title: "Someone takes it", text: "A student picks up the job." },
  { icon: "✅", title: "They do the job", text: "They mark it done and leave proof." },
  { icon: "💸", title: "You approve, they get paid", text: "Nobody took it? Cancel for a full refund." },
];

export default function Board() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const ghsPerSol = useGhsPerSol();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Record<string, TaskNotes>>({});
  const [balance, setBalance] = useState<number | null>(null);
  const [loading, setLoading] = useState(PROGRAM_CONFIGURED);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; sig?: string; error?: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>("open");
  const [filter, setFilter] = useState<CategoryId | "all">("all");

  const refresh = useCallback(async () => {
    try {
      const all = await fetchTasks(connection);
      setTasks(all);
      if (publicKey) {
        setBalance((await connection.getBalance(publicKey)) / 1e9);
        // Notes only matter to the two people on a job that's in progress.
        const mine = all.filter(
          (t) => t.status !== Status.Open && (t.poster.equals(publicKey) || t.worker?.equals(publicKey)),
        );
        const entries = await Promise.all(
          mine.map(async (t) => [t.address.toBase58(), await fetchTaskNotes(connection, t.address)] as const),
        );
        setNotes(Object.fromEntries(entries));
      }
    } catch (e) {
      setNotice({ text: `Could not load jobs: ${friendlyError(e)}`, error: true });
    } finally {
      setLoading(false);
    }
  }, [connection, publicKey]);

  // Load now, reload when any job changes on-chain (live), and every 15s as a fallback.
  useEffect(() => {
    if (!PROGRAM_CONFIGURED) return;
    let timer = setTimeout(refresh, 0);
    const unwatch = watchTasks(connection, () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 800);
    });
    const id = setInterval(refresh, 15_000);
    return () => {
      unwatch();
      clearTimeout(timer);
      clearInterval(id);
    };
  }, [connection, refresh]);

  const run: Run = async (key, success, makeIxs) => {
    if (!publicKey) {
      setNotice({ text: "Connect your wallet first.", error: true });
      return false;
    }
    setBusy(key);
    setNotice(null);
    try {
      const sig = await sendIx(connection, publicKey, sendTransaction, ...makeIxs(publicKey));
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

  const isMine = (t: Task) => !!publicKey && t.poster.equals(publicKey);
  const isMyJob = (t: Task) => !!publicKey && !!t.worker?.equals(publicKey);
  const lists: Record<Tab, Task[]> = {
    open: tasks.filter((t) => t.status === Status.Open),
    posted: tasks.filter(isMine),
    jobs: tasks.filter(isMyJob),
  };
  const visible = lists[tab].filter(
    (t) => tab !== "open" || filter === "all" || splitCategory(t.description).category.id === filter,
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6 sm:pt-10">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="grid size-12 place-items-center rounded-2xl bg-ink text-2xl text-gold">★</div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Campus Tasks</h1>
            <p className="text-sm text-muted">Small jobs. Guaranteed pay.</p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <WalletMultiButton />
          {publicKey && balance !== null && (
            <span className="text-xs text-muted">
              {formatSol(balance)} · ≈ {formatGhs(balance * ghsPerSol)} ·{" "}
              <a className="underline" href="https://faucet.solana.com" target="_blank" rel="noreferrer">
                get test SOL
              </a>
            </span>
          )}
        </div>
      </header>

      <ol className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {HOW_IT_WORKS.map((s, i) => (
          <li key={s.title} className="rounded-2xl border border-line bg-card p-3">
            <div className="text-xl">{s.icon}</div>
            <div className="mt-1 text-sm font-semibold">
              {i + 1}. {s.title}
            </div>
            <div className="text-xs text-muted">{s.text}</div>
          </li>
        ))}
      </ol>

      {!PROGRAM_CONFIGURED && (
        <div className="mb-6 rounded-2xl border border-gold bg-gold-soft p-4 text-sm">
          The escrow program is not connected yet. Put its program ID in <code>app/.env.local</code> as{" "}
          <code>NEXT_PUBLIC_PROGRAM_ID=...</code> and restart the dev server.
        </div>
      )}

      {notice && (
        <div
          className={`mb-6 flex items-start justify-between gap-3 rounded-2xl p-4 text-sm ${notice.error ? "bg-red-50 text-flag-red" : "bg-emerald-50 text-brand-dark"}`}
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
          onPost={(title, description, sol, ghs) =>
            run("post", `Posted "${title}". ${formatGhs(ghs)} is locked in escrow until you approve.`, (me) => [
              createTaskIx(me, BigInt(Date.now()), solToLamports(sol), title, description),
            ])
          }
        />
      ) : (
        <div className="mb-8 rounded-2xl border border-dashed border-line bg-card p-5 text-sm">
          <strong>Connect a wallet to post or take jobs.</strong>{" "}
          <span className="text-muted">Use Phantom set to Devnet. It&apos;s test money, nothing real is spent.</span>
        </div>
      )}

      <nav className="mb-4 flex flex-wrap gap-2">
        {(
          [
            ["open", "Open jobs"],
            ["posted", "My posts"],
            ["jobs", "Jobs I took"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${tab === key ? "bg-ink text-paper" : "border border-line bg-card hover:border-ink"}`}
          >
            {label}
            {lists[key].length > 0 && <span className="ml-1.5 opacity-60">{lists[key].length}</span>}
          </button>
        ))}
      </nav>

      {tab === "open" && (
        <div className="mb-4 flex flex-wrap gap-2">
          {[{ id: "all" as const, label: "All", emoji: "" }, ...CATEGORIES].map((c) => (
            <button
              key={c.id}
              onClick={() => setFilter(c.id)}
              className={`rounded-full px-3 py-1 text-xs font-medium ${filter === c.id ? "bg-gold text-ink" : "bg-card text-muted hover:text-ink"}`}
            >
              {c.emoji} {c.label}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <p className="text-muted">Loading jobs…</p>
      ) : visible.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line p-8 text-center text-muted">
          {tab !== "open" && !publicKey
            ? "Connect your wallet to see your jobs."
            : tab === "open"
              ? "No open jobs right now. Post the first one!"
              : tab === "posted"
                ? "You haven't posted any jobs yet."
                : "You haven't taken any jobs yet. Check Open jobs."}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((t) => (
            <TaskCard
              key={t.address.toBase58()}
              task={t}
              notes={notes[t.address.toBase58()] ?? {}}
              me={publicKey}
              ghsPerSol={ghsPerSol}
              busy={busy}
              run={run}
            />
          ))}
        </ul>
      )}

      <footer className="mt-12 text-center text-xs text-muted">
        Running on Solana devnet · test money only · payments held by an on-chain escrow program
      </footer>
    </div>
  );
}

function PostTaskForm({
  ghsPerSol,
  disabled,
  posting,
  onPost,
}: {
  ghsPerSol: number;
  disabled: boolean;
  posting: boolean;
  onPost: (title: string, description: string, sol: number, ghs: number) => Promise<boolean>;
}) {
  const [category, setCategory] = useState<CategoryId>("print");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [ghs, setGhs] = useState("20");

  const cedis = Number(ghs);
  const sol = Number((cedis / ghsPerSol).toFixed(6));
  const description = withCategory(category, details.trim());
  const valid =
    title.trim().length > 0 && byteLength(title) <= MAX_TITLE && byteLength(description) <= MAX_DESCRIPTION && sol > 0;

  return (
    <form
      className="mb-8 flex flex-col gap-4 rounded-2xl border border-line bg-card p-5 shadow-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        if (await onPost(title.trim(), description, sol, cedis)) {
          setTitle("");
          setDetails("");
        }
      }}
    >
      <h2 className="text-lg font-semibold">Post a job</h2>

      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <button
            type="button"
            key={c.id}
            onClick={() => setCategory(c.id)}
            className={`rounded-full border px-3 py-1.5 text-sm ${category === c.id ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
          >
            {c.emoji} {c.label}
          </button>
        ))}
      </div>

      <input
        className="rounded-xl border border-line bg-paper px-4 py-3 outline-none focus:border-brand"
        placeholder='What do you need? e.g. "Print my assignment and bring it to Hall 3"'
        maxLength={MAX_TITLE}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className="rounded-xl border border-line bg-paper px-4 py-3 outline-none focus:border-brand"
        placeholder="Details: where, when, anything the helper needs to know. Don't put phone numbers here, it's public."
        maxLength={MAX_DESCRIPTION - 12}
        rows={2}
        value={details}
        onChange={(e) => setDetails(e.target.value)}
      />

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 rounded-xl border border-line bg-paper px-3 py-2 focus-within:border-brand">
          <span className="text-sm font-medium">GH₵</span>
          <input
            className="w-20 bg-transparent text-lg font-semibold outline-none"
            type="number"
            min="1"
            step="1"
            value={ghs}
            onChange={(e) => setGhs(e.target.value)}
          />
        </label>
        {[10, 20, 50, 100].map((v) => (
          <button
            type="button"
            key={v}
            onClick={() => setGhs(String(v))}
            className="rounded-full border border-line px-3 py-1 text-sm hover:border-ink"
          >
            {v}
          </button>
        ))}
        <span className="text-xs text-muted">= {formatSol(sol || 0)} locked</span>
        <button
          type="submit"
          disabled={disabled || !valid}
          className="ml-auto rounded-full bg-brand px-5 py-2.5 font-semibold text-white transition hover:bg-brand-dark disabled:opacity-40"
        >
          {posting ? "Waiting for wallet…" : "🔒 Post & lock payment"}
        </button>
      </div>
    </form>
  );
}

function hintFor(t: Task, isPoster: boolean, isWorker: boolean) {
  const worker = t.worker ? short(t.worker) : "";
  if (t.status === Status.Open)
    return isPoster
      ? "Waiting for someone to take it. You can cancel any time for a full refund."
      : "The payment is already locked, so you're guaranteed to get paid once the poster approves.";
  if (t.status === Status.Taken)
    return isWorker
      ? "You're on it. When you're finished, mark it done and say what you did."
      : isPoster
        ? `${worker} is working on it. You'll be asked to approve once they mark it done.`
        : "Someone is already working on this.";
  return isPoster
    ? `${worker} says it's done. Check the work first, then approve to release the payment.`
    : isWorker
      ? "Waiting for the poster to check and approve. The payment stays locked for you."
      : "Waiting for approval.";
}

function timeAgo(unix: number) {
  const s = Math.max(0, Date.now() / 1000 - unix);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function TaskCard({
  task: t,
  notes,
  me,
  ghsPerSol,
  busy,
  run,
}: {
  task: Task;
  notes: TaskNotes;
  me: PublicKey | null;
  ghsPerSol: number;
  busy: string | null;
  run: Run;
}) {
  const [noteFor, setNoteFor] = useState<"accept" | "done" | null>(null);
  const [note, setNote] = useState("");

  const key = t.address.toBase58();
  const isPoster = !!me && t.poster.equals(me);
  const isWorker = !!me && !!t.worker?.equals(me);
  const sol = lamportsToSol(t.lamports);
  const ghs = formatGhs(sol * ghsPerSol);
  const { category, details } = splitCategory(t.description);
  const step = t.status + 1; // Posted=1, Taken=2, Done=3 (Paid=4 closes the job)

  const withNote = (kind: "contact" | "proof", m: PublicKey, ix: TransactionInstruction) =>
    note.trim() ? [ix, memoIx(m, kind, note.trim())] : [ix];

  const submitNote = async () => {
    const ok =
      noteFor === "accept"
        ? await run(key, `You took "${t.title}". Do the job, then mark it done.`, (m) =>
            withNote("contact", m, acceptTaskIx(t.address, m)),
          )
        : await run(key, "Marked as done. The poster will check and approve.", (m) =>
            withNote("proof", m, markDoneIx(t.address, m)),
          );
    if (ok) {
      setNoteFor(null);
      setNote("");
    }
  };

  const actions: { label: string; onClick: () => void; danger?: boolean }[] = [];
  if (me && t.status === Status.Open && !isPoster) actions.push({ label: "🙋 Take this job", onClick: () => setNoteFor("accept") });
  if (t.status === Status.Open && isPoster)
    actions.push({
      label: "Cancel & refund",
      danger: true,
      onClick: () => run(key, `Cancelled. ${ghs} was refunded to you.`, (m) => [cancelTaskIx(t.address, m)]),
    });
  if (t.status === Status.Taken && isWorker) actions.push({ label: "✅ Mark as done", onClick: () => setNoteFor("done") });
  if ((t.status === Status.Taken || t.status === Status.Done) && isPoster && t.worker)
    actions.push({
      label: `💸 Approve & pay ${ghs}`,
      onClick: () =>
        run(key, `Approved. ${ghs} was sent to ${short(t.worker!)}. Job closed.`, (m) => [
          approveTaskIx(t.address, m, t.worker!),
        ]),
    });

  return (
    <li className="rounded-2xl border border-line bg-card p-5 shadow-sm">
      <div className="flex gap-4">
        <div className="grid size-12 shrink-0 place-items-center rounded-xl bg-gold-soft text-2xl">{category.emoji}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">{category.label}</p>
              <h3 className="text-lg font-semibold leading-snug">{t.title}</h3>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-xl font-bold text-brand">{ghs}</div>
              <div className="text-xs text-muted">{formatSol(sol)} locked</div>
            </div>
          </div>
          {details && <p className="mt-1 text-sm text-muted">{details}</p>}

          <div className="mt-4 grid grid-cols-4 gap-1.5">
            {["Posted", "Taken", "Done", "Paid"].map((label, i) => (
              <div key={label}>
                <div className={`h-1.5 rounded-full ${i < step ? "bg-brand" : "bg-line"}`} />
                <div className={`mt-1 text-[11px] ${i < step ? "font-medium text-ink" : "text-muted"}`}>{label}</div>
              </div>
            ))}
          </div>

          <p className="mt-3 text-sm">{hintFor(t, isPoster, isWorker)}</p>

          {(notes.contact || notes.proof) && (
            <div className="mt-3 flex flex-col gap-2 text-sm">
              {notes.contact && (
                <div className="rounded-xl bg-paper px-3 py-2">
                  <span className="font-medium">👋 Helper&apos;s note:</span> {notes.contact}
                </div>
              )}
              {notes.proof && (
                <div className="rounded-xl bg-gold-soft px-3 py-2">
                  <span className="font-medium">✅ Proof of work:</span> <Linkify text={notes.proof} />
                </div>
              )}
            </div>
          )}

          {noteFor ? (
            <div className="mt-4 flex flex-col gap-2 rounded-xl border border-line bg-paper p-3">
              <label className="text-sm font-medium">
                {noteFor === "accept"
                  ? "Leave a note for the poster (optional)"
                  : "What did you do? Add proof (optional)"}
              </label>
              <input
                autoFocus
                className="rounded-lg border border-line bg-card px-3 py-2 text-sm outline-none focus:border-brand"
                placeholder={
                  noteFor === "accept"
                    ? 'e.g. "On my way, I\'ll be at Hall 3 by 4pm. Telegram: @kofi"'
                    : 'e.g. "Left it with the Hall 3 porter" or a link to a photo'
                }
                maxLength={MAX_NOTE}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <p className="text-xs text-muted">Notes are public on the blockchain. Don&apos;t share phone numbers.</p>
              <div className="flex gap-2">
                <button
                  disabled={busy !== null}
                  onClick={submitNote}
                  className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-40"
                >
                  {busy === key ? "Waiting for wallet…" : noteFor === "accept" ? "Take this job" : "Mark as done"}
                </button>
                <button onClick={() => setNoteFor(null)} className="px-3 text-sm text-muted hover:text-ink">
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
                    onClick={a.onClick}
                    className={`rounded-full px-4 py-2 text-sm font-semibold transition disabled:opacity-40 ${a.danger ? "border border-flag-red text-flag-red hover:bg-red-50" : "bg-brand text-white hover:bg-brand-dark"}`}
                  >
                    {busy === key ? "Waiting for wallet…" : a.label}
                  </button>
                ))}
              </div>
            )
          )}

          <p className="mt-3 text-xs text-muted">
            Posted by {isPoster ? "you" : short(t.poster)}
            {t.worker && <> · taken by {isWorker ? "you" : short(t.worker)}</>} · {timeAgo(t.createdAt)}
          </p>
        </div>
      </div>
    </li>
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
