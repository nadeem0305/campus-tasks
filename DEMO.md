# Campus Tasks: demo walkthrough

**Small campus jobs. Guaranteed pay.** Post a job, lock the payment in a Solana escrow program, and the
helper gets paid only when the work is done. Disagree? A campus moderator decides.

- **Live app:** https://campus-tasks-eight.vercel.app (Solana devnet, test money only)
- **Escrow program:** [`8yqSRXY8c18G6abL6ZbVCwmjjyyP6Cfbm8yvQthePHrr`](https://explorer.solana.com/address/8yqSRXY8c18G6abL6ZbVCwmjjyyP6Cfbm8yvQthePHrr?cluster=devnet) on devnet
- **How it works under the hood:** [README.md](README.md)

Every screenshot below is a real transaction on Solana devnet. Two students play the roles:
**Ama** posts jobs, **Kofi** does them.

---

## 1. The board

![Landing page with open jobs](demo/01-landing-board.png)
Anyone can browse open jobs without a wallet. Every job shows its price in cedis, and the
payment is **already locked** on-chain, so helpers know they'll be paid.

![Wallet picker listing many Solana wallets](demo/02-any-solana-wallet.png)
Works with any Solana wallet: Phantom, Solflare, Backpack, Coinbase, Trust, Exodus and more.

## 2. Ama posts a job and locks the payment

![Posting a job](demo/03-post-a-job.png)
Ama describes the job, sets the price in cedis (GH₵ 20) and a deadline (3 hours).

![Payment locked in escrow](demo/04-payment-locked.png)
One click: GH₵ 20 moves from Ama's wallet into the escrow program. It's **locked, not sent**.
Nobody can take it except through the rules below.

## 3. Kofi takes the job

![Helper sees the open job](demo/05-helper-sees-open-job.png)
Kofi sees the job and that the payment is guaranteed.

![Taking the job with a note](demo/06-take-job-with-note.png)
He takes it and leaves a note for Ama.

![Job in progress](demo/07-job-in-progress.png)
The job is now his. He sees the deadline countdown, and can give it back if he can't make it.

## 4. Kofi shows proof, Ama checks it, Kofi gets paid

![Marking done with proof](demo/08-mark-done-with-proof.png)
Kofi marks the job done. **Proof is required**: it's his evidence if there's ever a dispute.

![Ama reviews the proof](demo/09-review-proof-before-paying.png)
Ama sees Kofi's proof before paying. If she ignores it, Kofi can **collect the payment himself** when the
review period ends (3 minutes in this demo, 24-48 hours in real use), so posters can't stall.

![Approved and paid](demo/10-approved-helper-paid.png)
Ama approves. The program sends GH₵ 20 to Kofi and closes the job.

![The payment on Solana Explorer](demo/11-proof-on-solana-explorer.png)
Every step is a public Solana transaction anyone can verify.

## 5. "What if the helper lies?": disputes

![Poster disputes fake proof](demo/12-poster-disputes-fake-proof.png)
A second job: Kofi claims he fixed Ama's code, but it still crashes. During the review period, Ama
clicks **"It's not done"** and says why.

![Dispute: money frozen](demo/13-dispute-money-frozen.png)
The money is frozen. Neither side can take it. Both sides' notes are kept for the moderator.
(A second test dispute is also visible here.)

![Helper's view of the dispute](demo/14-helper-sees-dispute.png)
Kofi sees exactly the same information.

**The campus moderator** (for example, the SRC) then opens the ⚖️ Disputes tab and either pays the
helper or refunds the poster. The program only allows those two outcomes, so the moderator can never
take the money for themselves.

## 6. Refunds and safety rails

![Cancel and full refund](demo/21-cancel-full-refund.png)
Nobody took the job yet? The poster cancels and gets **everything back**, including the small
storage deposit.

![Clear error messages](demo/15-clear-error-messages.png)
Problems are explained in plain words **before** the wallet opens. Here: not enough SOL for a
GH₵ 1,000 job.

## 7. Built for how students actually share things

![Share a job](demo/16-share-a-job.png)
Every open job has a Share button: the share sheet on phones (WhatsApp, Telegram), or copy link on
a computer.

![Shared job link](demo/17-shared-job-link.png)
The link opens that exact job at the top of the board.

![Share preview card](demo/20-share-preview-card.png)
And it previews nicely when pasted into WhatsApp or X.

![Phone view](demo/18-phone-view.png)
Designed phone-first: the jobs are on the first screen.

---

## Who protects whom

| What goes wrong                              | What happens                                               |
| -------------------------------------------- | ---------------------------------------------------------- |
| Helper says "done" but it isn't              | Poster disputes; moderator reads the proof and refunds     |
| Helper takes the job and disappears          | After the deadline, the poster takes a full refund         |
| Helper can't do it after all                 | Helper gives it back; it's open for someone else           |
| Poster never approves good work              | After the review period, the helper collects the payment   |
| Poster disputes good work to avoid paying    | Moderator reads both notes and pays the helper             |
| Nobody takes the job                         | Poster cancels for a full refund                           |
