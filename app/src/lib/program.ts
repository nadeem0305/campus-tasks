// Talks to the campus_tasks escrow program (program/lib.rs) without needing its IDL.
// If you change the Rust accounts, arguments, Task fields, errors or constants, update this file to match.

import { Buffer } from "buffer";
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  ComputeBudgetProgram,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";

const PROGRAM_ID_ENV = process.env.NEXT_PUBLIC_PROGRAM_ID;
export const PROGRAM_CONFIGURED = Boolean(PROGRAM_ID_ENV);
export const PROGRAM_ID = new PublicKey(PROGRAM_ID_ENV ?? "11111111111111111111111111111111");
// In the browser, Solana requests go through our own server route (src/app/api/rpc), which avoids
// venue Wi-Fi blocking or rate-limiting the public RPC. Elsewhere (scripts), straight to devnet.
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ??
  (typeof window !== "undefined" ? `${window.location.origin}/api/rpc` : "https://api.devnet.solana.com");

// Must match ARBITER in program/lib.rs: the campus moderator wallet that settles disputes.
const ARBITER_ENV = process.env.NEXT_PUBLIC_ARBITER;
export const ARBITER = ARBITER_ENV ? new PublicKey(ARBITER_ENV) : null;

// Must match REVIEW_PERIOD_SECS in program/lib.rs.
export const REVIEW_PERIOD_SECS = 3 * 60;

export const MAX_TITLE = 64;
export const MAX_DESCRIPTION = 256;
const TASK_SPACE = 8 + 32 + 32 + 8 + 8 + 8 + 8 + 8 + 1 + 1 + (4 + MAX_TITLE) + (4 + MAX_DESCRIPTION);

// Anchor discriminators: first 8 bytes of sha256("global:<ix name>") / sha256("account:Task").
const IX = {
  createTask: [194, 80, 6, 180, 232, 127, 48, 171],
  acceptTask: [222, 196, 79, 165, 120, 30, 38, 120],
  withdrawTask: [230, 45, 218, 142, 188, 87, 72, 160],
  markDone: [112, 146, 215, 90, 40, 16, 44, 149],
  approveTask: [81, 171, 95, 228, 10, 231, 167, 225],
  cancelTask: [69, 228, 134, 187, 134, 105, 238, 48],
  reclaimTask: [60, 184, 24, 131, 0, 184, 15, 30],
  disputeTask: [140, 98, 191, 168, 154, 118, 50, 98],
  claimPayment: [69, 112, 250, 167, 37, 156, 200, 30],
  resolveDispute: [231, 6, 202, 6, 96, 103, 12, 230],
};
const TASK_DISCRIMINATOR = Buffer.from([79, 34, 229, 55, 88, 90, 55, 84]);

export enum Status {
  Open = 0,
  Taken = 1,
  Done = 2,
  Disputed = 3,
}

export type Task = {
  address: PublicKey;
  poster: PublicKey;
  worker: PublicKey | null;
  taskId: bigint;
  lamports: bigint;
  createdAt: number;
  deadline: number;
  doneAt: number;
  status: Status;
  title: string;
  description: string;
};

const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};

const i64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(n);
  return b;
};

const str = (s: string) => {
  const bytes = Buffer.from(s, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length);
  return Buffer.concat([len, bytes]);
};

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

export const solToLamports = (sol: number) => BigInt(Math.round(sol * LAMPORTS_PER_SOL));
export const lamportsToSol = (lamports: bigint) => Number(lamports) / LAMPORTS_PER_SOL;

export function taskAddress(poster: PublicKey, taskId: bigint) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("task"), poster.toBuffer(), u64(taskId)],
    PROGRAM_ID,
  )[0];
}

const ix = (name: keyof typeof IX, keys: TransactionInstruction["keys"], args: Buffer[] = []) =>
  new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([Buffer.from(IX[name]), ...args]) });

const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });

// Account order must match the #[derive(Accounts)] structs in program/lib.rs.

export const createTaskIx = (
  poster: PublicKey,
  taskId: bigint,
  lamports: bigint,
  deadline: number,
  title: string,
  description: string,
) =>
  ix("createTask", [w(taskAddress(poster, taskId)), w(poster, true), r(SystemProgram.programId)], [
    u64(taskId),
    u64(lamports),
    i64(BigInt(deadline)),
    str(title),
    str(description),
  ]);

export const acceptTaskIx = (task: Task, worker: PublicKey) => ix("acceptTask", [w(task.address), r(worker, true)]);

export const withdrawTaskIx = (task: Task, worker: PublicKey) =>
  ix("withdrawTask", [w(task.address), r(worker, true)]);

export const markDoneIx = (task: Task, worker: PublicKey) => ix("markDone", [w(task.address), r(worker, true)]);

export const approveTaskIx = (task: Task) =>
  ix("approveTask", [w(task.address), w(task.poster, true), w(task.worker!)]);

export const disputeTaskIx = (task: Task) => ix("disputeTask", [w(task.address), r(task.poster, true)]);

export const cancelTaskIx = (task: Task) => ix("cancelTask", [w(task.address), w(task.poster, true)]);

export const reclaimTaskIx = (task: Task) => ix("reclaimTask", [w(task.address), w(task.poster, true)]);

export const claimPaymentIx = (task: Task) =>
  ix("claimPayment", [w(task.address), w(task.poster), w(task.worker!, true)]);

export const resolveDisputeIx = (task: Task, arbiter: PublicKey, payWorker: boolean) =>
  ix(
    "resolveDispute",
    [w(task.address), r(arbiter, true), w(task.poster), w(task.worker!)],
    [Buffer.from([payWorker ? 1 : 0])],
  );

export function decodeTask(address: PublicKey, raw: Uint8Array): Task | null {
  const data = Buffer.from(raw);
  if (!data.subarray(0, 8).equals(TASK_DISCRIMINATOR)) return null;
  let o = 8;
  const read = <T>(size: number, fn: (at: number) => T) => {
    const v = fn(o);
    o += size;
    return v;
  };
  const poster = read(32, (at) => new PublicKey(data.subarray(at, at + 32)));
  const worker = read(32, (at) => new PublicKey(data.subarray(at, at + 32)));
  const taskId = read(8, (at) => data.readBigUInt64LE(at));
  const lamports = read(8, (at) => data.readBigUInt64LE(at));
  const createdAt = read(8, (at) => Number(data.readBigInt64LE(at)));
  const deadline = read(8, (at) => Number(data.readBigInt64LE(at)));
  const doneAt = read(8, (at) => Number(data.readBigInt64LE(at)));
  const status = read(1, (at) => data[at] as Status);
  read(1, () => null); // bump
  const string = () => {
    const len = read(4, (at) => data.readUInt32LE(at));
    return read(len, (at) => data.subarray(at, at + len).toString("utf8"));
  };
  const title = string();
  const description = string();
  return {
    address,
    poster,
    worker: worker.equals(PublicKey.default) ? null : worker,
    taskId,
    lamports,
    createdAt,
    deadline,
    doneAt,
    status,
    title,
    description,
  };
}

export async function fetchTasks(connection: Connection): Promise<Task[]> {
  const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [{ dataSize: TASK_SPACE }],
  });
  return accounts
    .map((a) => decodeTask(a.pubkey, a.account.data))
    .filter((t): t is Task => t !== null)
    .sort((a, b) => b.createdAt - a.createdAt);
}

// Notes between poster, worker and moderator ride along as a Memo in the same transaction.
// Memos are PUBLIC and permanent on-chain: never put phone numbers or private info in them.
const MEMO_PROGRAM_ID = new PublicKey("Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo");
export const MAX_NOTE = 200;
const NOTE_PREFIX = { contact: "contact: ", proof: "done: ", dispute: "dispute: " } as const;
export type NoteKind = keyof typeof NOTE_PREFIX;

// Each note is tagged with its author's address ("done: <address>|text"), so when a job changes
// hands, the previous worker's notes aren't shown as the new worker's.
export const memoIx = (signer: PublicKey, kind: NoteKind, text: string) =>
  new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [r(signer, true)],
    data: Buffer.from(`${NOTE_PREFIX[kind]}${signer.toBase58()}|${text}`, "utf8"),
  });

export type TaskNotes = Partial<Record<NoteKind, string>>;

// Reads the latest note of each kind from the task's transaction history (newest first).
// Worker notes only count if written by the current worker, complaints only if written by the poster.
export async function fetchTaskNotes(connection: Connection, task: Task): Promise<TaskNotes> {
  const author: Record<NoteKind, string | undefined> = {
    contact: task.worker?.toBase58(),
    proof: task.worker?.toBase58(),
    dispute: task.poster.toBase58(),
  };
  const notes: TaskNotes = {};
  for (const sig of await connection.getSignaturesForAddress(task.address, { limit: 25 })) {
    for (const memo of sig.memo?.split("; ") ?? []) {
      const text = memo.replace(/^\[\d+\]\s*/, "");
      for (const kind of Object.keys(NOTE_PREFIX) as NoteKind[]) {
        if (!text.startsWith(NOTE_PREFIX[kind]) || notes[kind]) continue;
        const [by, ...rest] = text.slice(NOTE_PREFIX[kind].length).split("|");
        if (by === author[kind]) notes[kind] = rest.join("|");
      }
    }
  }
  return notes;
}

// Enough for any of our instructions plus a memo (create_task uses ~12k). Setting it explicitly is
// one of the things Phantom recommends so its transaction preview works.
const COMPUTE_UNIT_LIMIT = 60_000;

export type WalletSender = {
  signTransaction?: <T extends Transaction | VersionedTransaction>(tx: T) => Promise<T>;
  sendTransaction: (tx: Transaction, connection: Connection) => Promise<string>;
};

// Sends instructions in one transaction with the connected wallet and waits for confirmation.
// Follows Phantom's recommended flow, which avoids its "this dApp could be malicious" warning:
//   1. simulate on Devnet first, so problems become a clear message before the wallet even opens
//   2. ask the wallet only to sign
//   3. send the signed transaction ourselves, through our own RPC, with preflight checks
export async function sendIx(
  connection: Connection,
  feePayer: PublicKey,
  wallet: WalletSender,
  ...instructions: TransactionInstruction[]
) {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer, blockhash, lastValidBlockHeight }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT }),
    ...instructions,
  );

  const sim = await connection.simulateTransaction(new VersionedTransaction(tx.compileMessage()), {
    sigVerify: false,
    commitment: "confirmed",
  });
  if (sim.value.err)
    throw new Error(`Simulation failed: ${JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).join(" ")}`);

  let signature: string;
  if (wallet.signTransaction) {
    const signed = await wallet.signTransaction(tx);
    signature = await connection.sendRawTransaction(signed.serialize(), {
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
  } else {
    signature = await wallet.sendTransaction(tx, connection); // wallets that can't sign without sending
  }
  await waitForConfirmation(connection, signature, lastValidBlockHeight);
  return signature;
}

// Polls over plain HTTP instead of web3.js's WebSocket-based confirmTransaction,
// because campus / venue networks often block WebSockets.
async function waitForConfirmation(connection: Connection, signature: string, lastValidBlockHeight: number) {
  for (;;) {
    const [status] = (await connection.getSignatureStatuses([signature])).value;
    if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight)
      throw new Error("The network didn't confirm the transaction in time. Please try again.");
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// Same order as TaskError in program/lib.rs (codes 6000, 6001, ...). Each says what happened and what to do.
const PROGRAM_ERRORS = [
  "The payment must be more than zero.",
  "The title is too long. Keep it under 64 characters.",
  "The details are too long. Keep them under 256 characters.",
  "This job isn't open anymore. Someone may have just taken it, or the poster cancelled it.",
  "This job isn't in progress anymore. The board will refresh with its latest state.",
  "You can't take your own job. Switch to a different wallet to test as a helper.",
  "Only the helper who took this job can do that.",
  "The deadline must be in the future. Pick a deadline and try again.",
  "This job's deadline has passed, so it can't be taken anymore.",
  "The deadline hasn't passed yet. You can get a refund once it does.",
  "The helper hasn't marked this job as done yet.",
  "The review period is over, so it can't be disputed anymore. The helper can now collect the payment.",
  "The poster can still review the work. You can collect once the review period ends.",
  "This job isn't in dispute.",
  "Only the campus moderator can settle disputes.",
];

// Anchor framework errors that can happen when a job changed or vanished between loading and clicking.
const ANCHOR_ERRORS: Record<number, string> = {
  2001: "You're not allowed to do that on this job.",
  2006: "This job's address doesn't match. Refresh the page and try again.",
  3012: "This job doesn't exist anymore. It was probably just completed or cancelled.",
};

// Turns any error (program, wallet, network) into one clear sentence for the person using the app.
export function friendlyError(e: unknown): string {
  const err = e as { name?: string; message?: string; error?: { message?: string }; logs?: string[] } | undefined;
  const text = [err?.name, err?.message, err?.error?.message, err?.logs?.join(" "), safeJson(e), String(e)].join(" ");

  const hex = text.match(/custom program error: 0x([0-9a-f]+)/i);
  const dec = text.match(/"Custom":(\d+)/);
  const code = hex ? parseInt(hex[1], 16) : dec ? Number(dec[1]) : null;
  if (code !== null && PROGRAM_ERRORS[code - 6000]) return PROGRAM_ERRORS[code - 6000];
  if (code !== null && ANCHOR_ERRORS[code]) return ANCHOR_ERRORS[code];

  const has = (re: RegExp) => re.test(text);
  if (has(/WalletNotReady|not (been )?installed/i))
    return "That wallet isn't installed in this browser. Install it, then refresh this page.";
  if (has(/user rejected|rejected the request|denied|declined|cancell?ed by user|WalletWindowClosed/i))
    return "You cancelled it in your wallet, so nothing was sent. If your wallet showed a red \"could be malicious\" warning, it is probably set to Mainnet: switch it to Devnet and try again.";
  if (has(/WalletConnection|WalletNotConnected|wallet.*(locked|not connected)/i))
    return "Couldn't connect to your wallet. Unlock it, make sure it's set to Devnet, and try again.";
  if (has(/program that does not exist|ProgramAccountNotFound|invalid program/i))
    return "The escrow program wasn't found. Make sure your wallet is switched to Devnet.";
  if (has(/insufficient (funds|lamports)|no record of a prior credit|AccountNotFound|\b0x1\b/i))
    return "Not enough SOL in this wallet on Devnet. Get free test SOL at faucet.solana.com, then try again.";
  if (has(/blockhash not found|block height exceeded|expired|didn't confirm/i))
    return "The network took too long and the transaction expired. Nothing was charged. Please try again.";
  if (has(/\b429\b|too many requests|rate.?limit/i))
    return "The Solana network is busy right now. Wait a few seconds and try again.";
  if (has(/failed to fetch|network ?error|network request failed|ERR_|timed? ?out|ECONN/i))
    return "Can't reach the Solana network. Check your internet connection and try again.";
  if (has(/WalletSignTransaction|WalletSendTransaction/i))
    return `Your wallet couldn't send the transaction${err?.error?.message ? `: ${err.error.message}` : ""}. Try again, or reconnect your wallet.`;

  const message = err?.message || String(e);
  return `Something went wrong: ${message.length > 160 ? `${message.slice(0, 160)}…` : message}`;
}

function safeJson(v: unknown) {
  try {
    return JSON.stringify(v);
  } catch {
    return "";
  }
}

// Network cost estimate for posting a job: the job account's storage deposit (refunded when the
// job closes) plus fees. Used to warn before opening the wallet.
export const POSTING_COST_SOL = 0.0045;

// Window event used to show wallet errors (raised in Providers) on the board.
export const WALLET_ERROR_EVENT = "campus-tasks:wallet-error";

export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const short = (k: PublicKey) => `${k.toBase58().slice(0, 4)}…${k.toBase58().slice(-4)}`;
