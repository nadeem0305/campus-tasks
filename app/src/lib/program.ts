// Talks to the campus_tasks escrow program (program/lib.rs) without needing its IDL.
// If you change the Rust accounts, arguments or Task fields, update this file to match.

import { Buffer } from "buffer";
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";

const PROGRAM_ID_ENV = process.env.NEXT_PUBLIC_PROGRAM_ID;
export const PROGRAM_CONFIGURED = Boolean(PROGRAM_ID_ENV);
export const PROGRAM_ID = new PublicKey(PROGRAM_ID_ENV ?? "11111111111111111111111111111111");
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? "https://api.devnet.solana.com";

export const MAX_TITLE = 64;
export const MAX_DESCRIPTION = 256;
const TASK_SPACE = 8 + 32 + 32 + 8 + 8 + 8 + 1 + 1 + (4 + MAX_TITLE) + (4 + MAX_DESCRIPTION);

// Anchor discriminators: first 8 bytes of sha256("global:<ix name>") / sha256("account:Task").
const IX = {
  createTask: [194, 80, 6, 180, 232, 127, 48, 171],
  acceptTask: [222, 196, 79, 165, 120, 30, 38, 120],
  markDone: [112, 146, 215, 90, 40, 16, 44, 149],
  approveTask: [81, 171, 95, 228, 10, 231, 167, 225],
  cancelTask: [69, 228, 134, 187, 134, 105, 238, 48],
};
const TASK_DISCRIMINATOR = Buffer.from([79, 34, 229, 55, 88, 90, 55, 84]);

export enum Status {
  Open = 0,
  Taken = 1,
  Done = 2,
}

export type Task = {
  address: PublicKey;
  poster: PublicKey;
  worker: PublicKey | null;
  taskId: bigint;
  lamports: bigint;
  createdAt: number;
  status: Status;
  title: string;
  description: string;
};

const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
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

const ix = (data: Buffer, keys: TransactionInstruction["keys"]) =>
  new TransactionInstruction({ programId: PROGRAM_ID, keys, data });

const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });

// Account order must match the #[derive(Accounts)] structs in program/lib.rs.

export function createTaskIx(poster: PublicKey, taskId: bigint, lamports: bigint, title: string, description: string) {
  const data = Buffer.concat([Buffer.from(IX.createTask), u64(taskId), u64(lamports), str(title), str(description)]);
  return ix(data, [w(taskAddress(poster, taskId)), w(poster, true), r(SystemProgram.programId)]);
}

export const acceptTaskIx = (task: PublicKey, worker: PublicKey) =>
  ix(Buffer.from(IX.acceptTask), [w(task), r(worker, true)]);

export const markDoneIx = (task: PublicKey, worker: PublicKey) =>
  ix(Buffer.from(IX.markDone), [w(task), r(worker, true)]);

export const approveTaskIx = (task: PublicKey, poster: PublicKey, worker: PublicKey) =>
  ix(Buffer.from(IX.approveTask), [w(task), w(poster, true), w(worker)]);

export const cancelTaskIx = (task: PublicKey, poster: PublicKey) =>
  ix(Buffer.from(IX.cancelTask), [w(task), w(poster, true)]);

export function decodeTask(address: PublicKey, raw: Uint8Array): Task | null {
  const data = Buffer.from(raw);
  if (!data.subarray(0, 8).equals(TASK_DISCRIMINATOR)) return null;
  let o = 8;
  const poster = new PublicKey(data.subarray(o, (o += 32)));
  const worker = new PublicKey(data.subarray(o, (o += 32)));
  const taskId = data.readBigUInt64LE(o);
  const lamports = data.readBigUInt64LE((o += 8));
  const createdAt = Number(data.readBigInt64LE((o += 8)));
  const status = data[(o += 8)] as Status;
  o += 2; // status + bump
  const titleLen = data.readUInt32LE(o);
  const title = data.subarray((o += 4), (o += titleLen)).toString("utf8");
  const descLen = data.readUInt32LE(o);
  const description = data.subarray((o += 4), (o += descLen)).toString("utf8");
  return {
    address,
    poster,
    worker: worker.equals(PublicKey.default) ? null : worker,
    taskId,
    lamports,
    createdAt,
    status,
    title,
    description,
  };
}

// Calls onChange whenever any Task account changes, so other wallets' actions show up live.
export function watchTasks(connection: Connection, onChange: () => void) {
  const id = connection.onProgramAccountChange(PROGRAM_ID, onChange, { commitment: "confirmed" });
  return () => void connection.removeProgramAccountChangeListener(id);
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

// Notes between poster and worker ride along as a Memo in the same transaction.
// Memos are PUBLIC and permanent on-chain: never put phone numbers or private info in them.
const MEMO_PROGRAM_ID = new PublicKey("Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo");
export const MAX_NOTE = 200;
const NOTE_PREFIX = { contact: "contact: ", proof: "done: " } as const;
export type NoteKind = keyof typeof NOTE_PREFIX;

export const memoIx = (signer: PublicKey, kind: NoteKind, text: string) =>
  new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [r(signer, true)],
    data: Buffer.from(NOTE_PREFIX[kind] + text, "utf8"),
  });

export type TaskNotes = Partial<Record<NoteKind, string>>;

// Reads the worker's notes from the task's transaction history.
export async function fetchTaskNotes(connection: Connection, task: PublicKey): Promise<TaskNotes> {
  const notes: TaskNotes = {};
  for (const sig of await connection.getSignaturesForAddress(task, { limit: 20 })) {
    for (const memo of sig.memo?.split("; ") ?? []) {
      const text = memo.replace(/^\[\d+\]\s*/, "");
      for (const kind of Object.keys(NOTE_PREFIX) as NoteKind[]) {
        if (text.startsWith(NOTE_PREFIX[kind]) && !notes[kind]) notes[kind] = text.slice(NOTE_PREFIX[kind].length);
      }
    }
  }
  return notes;
}

// Sends instructions in one transaction with the connected wallet and waits for confirmation.
export async function sendIx(
  connection: Connection,
  feePayer: PublicKey,
  sendTransaction: (tx: Transaction, connection: Connection) => Promise<string>,
  ...instructions: TransactionInstruction[]
) {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
  const tx = new Transaction({ feePayer, blockhash, lastValidBlockHeight }).add(...instructions);
  const signature = await sendTransaction(tx, connection);
  const result = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  if (result.value.err) throw new Error(`Transaction failed: ${JSON.stringify(result.value.err)}`);
  return signature;
}

const ERRORS = [
  "Payment must be more than zero",
  "Title is too long (max 64 bytes)",
  "Description is too long (max 256 bytes)",
  "Task is not open anymore",
  "Task has not been taken",
  "You cannot take your own task",
  "Only the worker on this task can do that",
];

// Turns program errors (custom error 6000+) into readable text.
export function friendlyError(e: unknown): string {
  const text = e instanceof Error ? `${e.message} ${JSON.stringify(e)}` : String(e);
  const hex = text.match(/custom program error: 0x([0-9a-f]+)/i);
  const dec = text.match(/"Custom":(\d+)/);
  const code = hex ? parseInt(hex[1], 16) : dec ? Number(dec[1]) : null;
  if (code !== null && ERRORS[code - 6000]) return ERRORS[code - 6000];
  if (/rejected/i.test(text)) return "You cancelled the transaction in your wallet.";
  if (/insufficient|0x1\b/i.test(text)) return "Not enough SOL in your wallet. Get devnet SOL at faucet.solana.com.";
  return e instanceof Error ? e.message : text;
}

export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const short = (k: PublicKey) => `${k.toBase58().slice(0, 4)}…${k.toBase58().slice(-4)}`;
