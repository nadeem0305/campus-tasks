// Campus Tasks — escrow program (v2: deadlines, disputes, auto-pay).
//
// Lifecycle (see README for the full table):
//   OPEN ──accept──► TAKEN ──mark_done──► DONE ──approve / claim after review──► paid
//    │                 │  ▲                 │
//  cancel           withdraw            dispute
//  (refund)       (back to OPEN)           ▼
//                      │                DISPUTED ──resolve (moderator)──► paid or refunded
//                 reclaim after deadline
//                    (refund)
//
// Money is only ever sent to the poster or the recorded worker, and every path ends with the
// Task account closed, so no funds can get stuck.
//
// Build and deploy in Solana Playground (https://beta.solpg.io): paste this file as src/lib.rs,
// set ARBITER below, then Build and Deploy (same program ID, it upgrades in place).

use anchor_lang::prelude::*;
use anchor_lang::system_program;

declare_id!("8yqSRXY8c18G6abL6ZbVCwmjjyyP6Cfbm8yvQthePHrr");

/// The campus moderator who settles disputes (e.g. an SRC wallet).
pub const ARBITER: Pubkey = anchor_lang::solana_program::pubkey!("3cqvEyVhHgzdL6zMUAWfwLCAY59vTmLG61ecNn7dTmk4");

/// How long the poster has to check the work after it's marked done.
/// If they do nothing, the worker can claim the payment.
/// Short for the hackathon demo; use something like 48 hours (172_800) for real use.
pub const REVIEW_PERIOD_SECS: i64 = 3 * 60;

pub const MAX_TITLE: usize = 64;
pub const MAX_DESCRIPTION: usize = 256;

#[program]
pub mod campus_tasks {
    use super::*;

    /// Poster posts a job and locks the payment. `deadline` = when the work must be marked done.
    pub fn create_task(
        ctx: Context<CreateTask>,
        task_id: u64,
        amount: u64,
        deadline: i64,
        title: String,
        description: String,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(amount > 0, TaskError::ZeroAmount);
        require!(deadline > now, TaskError::DeadlineInPast);
        require!(title.len() <= MAX_TITLE, TaskError::TitleTooLong);
        require!(description.len() <= MAX_DESCRIPTION, TaskError::DescriptionTooLong);

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.poster.to_account_info(),
                    to: ctx.accounts.task.to_account_info(),
                },
            ),
            amount,
        )?;

        let task = &mut ctx.accounts.task;
        task.poster = ctx.accounts.poster.key();
        task.worker = Pubkey::default();
        task.task_id = task_id;
        task.amount = amount;
        task.created_at = now;
        task.deadline = deadline;
        task.done_at = 0;
        task.status = Status::Open;
        task.bump = ctx.bumps.task;
        task.title = title;
        task.description = description;
        Ok(())
    }

    /// Worker takes an open job (not their own, not past its deadline).
    pub fn accept_task(ctx: Context<AcceptTask>) -> Result<()> {
        let task = &mut ctx.accounts.task;
        require!(task.status == Status::Open, TaskError::NotOpen);
        require_keys_neq!(ctx.accounts.worker.key(), task.poster, TaskError::CannotTakeOwnTask);
        require!(Clock::get()?.unix_timestamp < task.deadline, TaskError::DeadlinePassed);
        task.worker = ctx.accounts.worker.key();
        task.status = Status::Taken;
        Ok(())
    }

    /// Worker gives the job back. It becomes open for someone else.
    pub fn withdraw_task(ctx: Context<WorkerAction>) -> Result<()> {
        let task = &mut ctx.accounts.task;
        require!(task.status == Status::Taken, TaskError::NotTaken);
        task.worker = Pubkey::default();
        task.status = Status::Open;
        Ok(())
    }

    /// Worker says the job is finished. Starts the poster's review period.
    pub fn mark_done(ctx: Context<WorkerAction>) -> Result<()> {
        let task = &mut ctx.accounts.task;
        require!(task.status == Status::Taken, TaskError::NotTaken);
        task.status = Status::Done;
        task.done_at = Clock::get()?.unix_timestamp;
        Ok(())
    }

    /// Poster is happy: pay the worker.
    pub fn approve_task(ctx: Context<ApproveTask>) -> Result<()> {
        let status = ctx.accounts.task.status;
        require!(status == Status::Taken || status == Status::Done, TaskError::NotTaken);
        pay_out(&ctx.accounts.task, &ctx.accounts.worker.to_account_info())
    }

    /// Poster says the work wasn't done properly. Only during the review period.
    /// The moderator then decides who gets the money.
    pub fn dispute_task(ctx: Context<PosterAction>) -> Result<()> {
        let task = &mut ctx.accounts.task;
        require!(task.status == Status::Done, TaskError::NotDone);
        let now = Clock::get()?.unix_timestamp;
        require!(now <= task.done_at + REVIEW_PERIOD_SECS, TaskError::ReviewPeriodOver);
        task.status = Status::Disputed;
        Ok(())
    }

    /// Nobody took the job: poster cancels and gets everything back.
    pub fn cancel_task(ctx: Context<PosterClose>) -> Result<()> {
        require!(ctx.accounts.task.status == Status::Open, TaskError::NotOpen);
        Ok(()) // `close = poster` refunds payment + rent
    }

    /// Worker took the job but didn't finish before the deadline: poster gets a refund.
    pub fn reclaim_task(ctx: Context<PosterClose>) -> Result<()> {
        let task = &ctx.accounts.task;
        require!(task.status == Status::Taken, TaskError::NotTaken);
        require!(Clock::get()?.unix_timestamp > task.deadline, TaskError::DeadlineNotReached);
        Ok(()) // `close = poster` refunds payment + rent
    }

    /// Poster didn't approve or dispute in time: worker collects the payment.
    pub fn claim_payment(ctx: Context<ClaimPayment>) -> Result<()> {
        let task = &ctx.accounts.task;
        require!(task.status == Status::Done, TaskError::NotDone);
        let now = Clock::get()?.unix_timestamp;
        require!(now > task.done_at + REVIEW_PERIOD_SECS, TaskError::ReviewPeriodNotOver);
        pay_out(&ctx.accounts.task, &ctx.accounts.worker.to_account_info())
    }

    /// Moderator settles a dispute: pay the worker, or refund the poster.
    pub fn resolve_dispute(ctx: Context<ResolveDispute>, pay_worker: bool) -> Result<()> {
        require!(ctx.accounts.task.status == Status::Disputed, TaskError::NotDisputed);
        if pay_worker {
            pay_out(&ctx.accounts.task, &ctx.accounts.worker.to_account_info())?;
        }
        Ok(()) // `close = poster` returns whatever is left (everything, if refunding)
    }
}

/// Moves the locked payment from the Task account to the worker.
/// The account is closed afterwards (`close = poster`), which returns the rent to the poster.
fn pay_out<'info>(task: &Account<'info, Task>, worker: &AccountInfo<'info>) -> Result<()> {
    let amount = task.amount;
    **task.to_account_info().try_borrow_mut_lamports()? -= amount;
    **worker.try_borrow_mut_lamports()? += amount;
    Ok(())
}

// Account order in each struct matters: the frontend passes accounts in this exact order.

#[derive(Accounts)]
#[instruction(task_id: u64)]
pub struct CreateTask<'info> {
    #[account(
        init,
        payer = poster,
        space = Task::SPACE,
        seeds = [b"task", poster.key().as_ref(), &task_id.to_le_bytes()],
        bump
    )]
    pub task: Account<'info, Task>,
    #[account(mut)]
    pub poster: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptTask<'info> {
    #[account(mut, seeds = [b"task", task.poster.as_ref(), &task.task_id.to_le_bytes()], bump = task.bump)]
    pub task: Account<'info, Task>,
    pub worker: Signer<'info>,
}

/// withdraw_task, mark_done
#[derive(Accounts)]
pub struct WorkerAction<'info> {
    #[account(
        mut,
        has_one = worker @ TaskError::WrongWorker,
        seeds = [b"task", task.poster.as_ref(), &task.task_id.to_le_bytes()],
        bump = task.bump
    )]
    pub task: Account<'info, Task>,
    pub worker: Signer<'info>,
}

/// dispute_task
#[derive(Accounts)]
pub struct PosterAction<'info> {
    #[account(
        mut,
        has_one = poster,
        seeds = [b"task", poster.key().as_ref(), &task.task_id.to_le_bytes()],
        bump = task.bump
    )]
    pub task: Account<'info, Task>,
    pub poster: Signer<'info>,
}

/// cancel_task, reclaim_task
#[derive(Accounts)]
pub struct PosterClose<'info> {
    #[account(
        mut,
        has_one = poster,
        close = poster,
        seeds = [b"task", poster.key().as_ref(), &task.task_id.to_le_bytes()],
        bump = task.bump
    )]
    pub task: Account<'info, Task>,
    #[account(mut)]
    pub poster: Signer<'info>,
}

#[derive(Accounts)]
pub struct ApproveTask<'info> {
    #[account(
        mut,
        has_one = poster,
        has_one = worker @ TaskError::WrongWorker,
        close = poster,
        seeds = [b"task", poster.key().as_ref(), &task.task_id.to_le_bytes()],
        bump = task.bump
    )]
    pub task: Account<'info, Task>,
    #[account(mut)]
    pub poster: Signer<'info>,
    /// CHECK: only receives lamports; `has_one = worker` checks it is the recorded worker.
    #[account(mut)]
    pub worker: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ClaimPayment<'info> {
    #[account(
        mut,
        has_one = poster,
        has_one = worker @ TaskError::WrongWorker,
        close = poster,
        seeds = [b"task", poster.key().as_ref(), &task.task_id.to_le_bytes()],
        bump = task.bump
    )]
    pub task: Account<'info, Task>,
    /// CHECK: only receives the rent back; `has_one = poster` checks it.
    #[account(mut)]
    pub poster: UncheckedAccount<'info>,
    #[account(mut)]
    pub worker: Signer<'info>,
}

#[derive(Accounts)]
pub struct ResolveDispute<'info> {
    #[account(
        mut,
        has_one = poster,
        has_one = worker @ TaskError::WrongWorker,
        close = poster,
        seeds = [b"task", poster.key().as_ref(), &task.task_id.to_le_bytes()],
        bump = task.bump
    )]
    pub task: Account<'info, Task>,
    #[account(address = ARBITER @ TaskError::NotArbiter)]
    pub arbiter: Signer<'info>,
    /// CHECK: receives the refund / rent; `has_one = poster` checks it.
    #[account(mut)]
    pub poster: UncheckedAccount<'info>,
    /// CHECK: may receive the payment; `has_one = worker` checks it.
    #[account(mut)]
    pub worker: UncheckedAccount<'info>,
}

// Field order matters: the frontend decodes the account bytes in this order.
#[account]
pub struct Task {
    pub poster: Pubkey,
    pub worker: Pubkey, // all zeros while nobody has the job
    pub task_id: u64,
    pub amount: u64, // lamports locked in escrow
    pub created_at: i64,
    pub deadline: i64, // work must be marked done by this time
    pub done_at: i64,  // when the worker marked it done (0 if not yet)
    pub status: Status,
    pub bump: u8,
    pub title: String,
    pub description: String,
}

impl Task {
    pub const SPACE: usize =
        8 + 32 + 32 + 8 + 8 + 8 + 8 + 8 + 1 + 1 + (4 + MAX_TITLE) + (4 + MAX_DESCRIPTION);
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Open,
    Taken,
    Done,
    Disputed,
}

// Order matters: the frontend maps error codes 6000, 6001, ... to these messages.
#[error_code]
pub enum TaskError {
    #[msg("Payment must be more than zero")]
    ZeroAmount,
    #[msg("Title is too long (max 64 bytes)")]
    TitleTooLong,
    #[msg("Description is too long (max 256 bytes)")]
    DescriptionTooLong,
    #[msg("Task is not open")]
    NotOpen,
    #[msg("Task has not been taken")]
    NotTaken,
    #[msg("You cannot take your own task")]
    CannotTakeOwnTask,
    #[msg("Only the worker on this task can do that")]
    WrongWorker,
    #[msg("The deadline must be in the future")]
    DeadlineInPast,
    #[msg("This job's deadline has passed")]
    DeadlinePassed,
    #[msg("The deadline hasn't passed yet")]
    DeadlineNotReached,
    #[msg("The work hasn't been marked done")]
    NotDone,
    #[msg("The review period is over")]
    ReviewPeriodOver,
    #[msg("The poster can still review the work")]
    ReviewPeriodNotOver,
    #[msg("This job is not in dispute")]
    NotDisputed,
    #[msg("Only the campus moderator can settle disputes")]
    NotArbiter,
}
