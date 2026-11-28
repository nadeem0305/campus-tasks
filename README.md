# Campus Tasks — escrow job board on Solana

Students post small jobs ("print my assignment", "help me debug my code", "deliver food to Hall 3")
and lock the payment in a Solana program. Someone takes the job and does it. The poster approves and the
program pays the helper automatically. If nobody takes the job, the poster cancels and gets a full refund.

**Why it matters:** today you pay a stranger up front and hope, or they do the work and hope you pay.
Escrow removes the trust problem for both sides.

## Architecture

```
 ┌──────────────────────── Browser (Next.js app) ─────────────────────────┐
 │  Board.tsx  ── post / take / mark done / approve / cancel buttons      │
 │     │                                                                  │
 │  program.ts ── builds instructions, reads Task accounts                │
 │     │                                                                  │
 │  Phantom / Solflare wallet (devnet) ── signs each transaction          │
 └─────┼──────────────────────────────────────────────────────────────────┘
       │ RPC (api.devnet.solana.com)
 ┌─────▼──────────────── Solana devnet ───────────────────────────────────┐
 │  campus_tasks program (program/lib.rs, Anchor)                          │
 │                                                                          │
 │  Task account (PDA: "task" + poster + task_id)                           │
 │    = the job's data  AND  the vault holding the locked SOL               │
 └──────────────────────────────────────────────────────────────────────────┘
```

There is **no backend and no database**. The blockchain is the database: the board lists every Task
account the program owns.

### The Task lifecycle

```
  create_task (poster locks SOL, sets a deadline)
        │
        ▼
      OPEN ──accept_task──► TAKEN ──mark_done (+ proof)──► DONE ──approve_task──► PAID
        │                   │  │                            │  └─(review period over) claim_payment──► PAID
   cancel_task       withdraw_task  reclaim_task        dispute_task (+ reason)
   (refund)          (back to OPEN) (deadline passed,        │
                                     refund)                 ▼
                                                         DISPUTED ──resolve_dispute (moderator)──► PAID or REFUNDED
```

Every path ends with the Task account closed and the money with either the poster or the worker.
Nothing can get stuck.

| Instruction       | Who signs | Allowed when                            | What happens                                              |
| ----------------- | --------- | --------------------------------------- | --------------------------------------------------------- |
| `create_task`     | poster    | deadline in the future                  | Creates the Task account and locks the payment in it      |
| `accept_task`     | worker    | Open, before deadline, not own job      | Records the worker                                        |
| `withdraw_task`   | worker    | Taken                                   | Worker gives the job back, it's Open again                |
| `mark_done`       | worker    | Taken                                   | Starts the poster's review period (`REVIEW_PERIOD_SECS`)  |
| `approve_task`    | poster    | Taken or Done                           | Pays the worker, closes the account                       |
| `dispute_task`    | poster    | Done, within the review period          | Freezes the money for the moderator                       |
| `cancel_task`     | poster    | Open                                    | Full refund                                               |
| `reclaim_task`    | poster    | Taken and the deadline has passed       | Full refund (worker didn't deliver in time)               |
| `claim_payment`   | worker    | Done and the review period is over      | Pays the worker (poster went silent)                      |
| `resolve_dispute` | moderator | Disputed                                | Pays the worker or refunds the poster                     |

### Who protects whom

| What goes wrong                                    | What happens                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------- |
| Worker says "done" but it isn't                    | Poster disputes during review; moderator reads the proof and refunds |
| Worker takes the job and disappears                | After the deadline, poster takes a full refund                      |
| Worker can't do it after all                       | Worker gives it back; it's open for someone else                    |
| Poster never approves good work                    | After the review period, worker collects the payment themselves     |
| Poster disputes good work to avoid paying          | Moderator reads both notes and pays the worker                      |
| Nobody takes the job                               | Poster cancels for a full refund                                    |

The moderator (`ARBITER` in `program/lib.rs`) is one trusted wallet, for example the SRC. It can only
settle jobs that are in dispute, and only by paying the recorded worker or refunding the poster.

### Files

| Path                              | What it is                                                       |
| --------------------------------- | ---------------------------------------------------------------- |
| `program/lib.rs`                  | The escrow program (Rust / Anchor). Deployed from Solana Playground |
| `app/src/lib/program.ts`          | All blockchain code: instructions, decoding Task accounts, errors |
| `app/src/components/Board.tsx`    | The whole UI: post form, tabs, task cards and their buttons      |
| `app/src/components/Providers.tsx`| Wallet connection setup                                          |

`program.ts` talks to the program by hand (no IDL), so **if you change the Rust accounts, arguments or
Task fields, update `program.ts` too.** The comments in both files point at what must match.

## Setup (do this first)

### 1. Deploy the program (~10 min, no installs)

1. Open https://beta.solpg.io and create a new **Anchor** project.
2. Replace `src/lib.rs` with the contents of `program/lib.rs`.
3. Bottom-left, click the wallet and create a Playground wallet. Make sure the cluster is **devnet**.
4. Get devnet SOL for that wallet (deploying costs about 2–3 SOL): run `solana airdrop 2` in the
   Playground terminal, or use https://faucet.solana.com (logging in with GitHub gives more).
5. Click **Build**, then **Deploy**. Copy the **Program ID** it shows.
6. Paste that Program ID into `program/lib.rs` in `declare_id!(...)` here too, so the repo matches.

### 2. Run the app

```powershell
cd C:\hackathon\app
copy .env.local.example .env.local   # then paste your Program ID into it
npm install
npm run dev
```

Open http://localhost:3000.

### 3. Wallets for testing

- Install **Phantom** or **Solflare** in the browser. In its settings, turn on testnet mode / switch to **Devnet**.
- You need **two wallets** to test the full flow (a poster and a worker): two browsers, or two accounts in Phantom.
- Fund each with devnet SOL at https://faucet.solana.com.

## Team split

| Who      | Owns                                                                                       |
| -------- | ------------------------------------------------------------------------------------------ |
| **You**  | Deploy the program, `program.ts`, fix anything blockchain-related, deployment to Vercel     |
| **Twin** | `Board.tsx` look and feel: colors, logo, mobile layout, empty states, task categories. Pure React + Tailwind — no web3 knowledge needed |
| **Nem**  | Pitch deck, demo script, 2–3 min backup demo video, talk to students at the venue for real job examples and quotes. Also tester: try to break the app with two wallets |

## Demo script (2 minutes)

1. **Problem (Nem, 20s):** "You need your assignment printed before 8am. You pay someone up front… and they disappear."
2. **Post (15s):** Poster wallet posts "Print my assignment, bring it to Hall 3" for 0.1 SOL. Show the balance drop: the money is locked, not sent.
3. **Take (15s):** Switch to the worker wallet → Open jobs → Take this job → Mark as done.
4. **Approve (15s):** Poster → My posts → Approve & pay. Worker balance goes up. Click "View on Solana Explorer".
5. **"What if they lie?" (30s):** Pre-stage a job where the worker marked it done with fake proof. Poster clicks "It's not done", then switch to the moderator wallet → ⚖️ Disputes → Refund the poster.
6. **Close (30s):** Why it matters for campus life, what's next (below).

## Known limits → "what's next" slide

- **One moderator is a single point of trust.** Next: a panel of moderators who vote, or reputation-staked jurors.
- **Notes are public.** Next: private chat off-chain, with only a hash of the proof stored on-chain.
- **Review period is 3 minutes for the demo.** Real use: 24–48 hours (`REVIEW_PERIOD_SECS`).
- **SOL price moves.** Next: pay in USDC (stablecoin); the app already shows prices in cedis.
- Ratings and reputation for helpers, campus-only login, mobile app (Solana Mobile / Seeker).

## Deploying the frontend (Sunday)

Push `app/` to GitHub, import it on https://vercel.com, set `NEXT_PUBLIC_PROGRAM_ID` (and optionally
`NEXT_PUBLIC_RPC_URL`, e.g. a free Helius devnet URL, if the public RPC rate-limits you) in the project's
environment variables, and deploy.
