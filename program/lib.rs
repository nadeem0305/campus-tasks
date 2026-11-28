// Campus Tasks — escrow program.
//
// A poster locks SOL into a Task account (a PDA owned by this program).
// A worker accepts the task, does it and marks it done.
// The poster approves, which pays the worker and closes the Task (rent goes back to the poster).
// If nobody has taken the task yet, the poster can cancel and gets the full payment back.
//
// Build and deploy in Solana Playground (https://beta.solpg.io): paste this file as src/lib.rs,
// click Build, then Deploy. Playground fills in declare_id! for you.

use anchor_lang::prelude::*;
use anchor_lang::system_program;

declare_id!("8yqSRXY8c18G6abL6ZbVCwmjjyyP6Cfbm8yvQthePHrr");

pub const MAX_TITLE: usize = 64;
pub const MAX_DESCRIPTION: usize = 256;

#[program]
pub mod campus_tasks {
    use super::*;

    pub fn create_task(
        ctx: Context<CreateTask>,
        task_id: u64,
        amount: u64,
        title: String,
        description: String,
    ) -> Result<()> {
        require!(amount > 0, TaskError::ZeroAmount);
        require!(title.len() <= MAX_TITLE, TaskError::TitleTooLong);
        require!(description.len() <= MAX_DESCRIPTION, TaskError::DescriptionTooLong);

        // Lock the payment inside the Task account.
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
        task.created_at = Clock::get()?.unix_timestamp;
        task.status = Status::Open;
        task.bump = ctx.bumps.task;
        task.title = title;
        task.description = description;
        Ok(())
    }

    pub fn accept_task(ctx: Context<AcceptTask>) -> Result<()> {
        let task = &mut ctx.accounts.task;
        require!(task.status == Status::Open, TaskError::NotOpen);
        require_keys_neq!(ctx.accounts.worker.key(), task.poster, TaskError::CannotTakeOwnTask);
        task.worker = ctx.accounts.worker.key();
        task.status = Status::Taken;
        Ok(())
    }

    pub fn mark_done(ctx: Context<MarkDone>) -> Result<()> {
        let task = &mut ctx.accounts.task;
        require!(task.status == Status::Taken, TaskError::NotTaken);
        task.status = Status::Done;
        Ok(())
    }

    pub fn approve_task(ctx: Context<ApproveTask>) -> Result<()> {
        let status = ctx.accounts.task.status;
        require!(status == Status::Taken || status == Status::Done, TaskError::NotTaken);

        // Pay the worker from the escrow. `close = poster` then returns the rent to the poster.
        let amount = ctx.accounts.task.amount;
        **ctx.accounts.task.to_account_info().try_borrow_mut_lamports()? -= amount;
        **ctx.accounts.worker.to_account_info().try_borrow_mut_lamports()? += amount;
        Ok(())
    }

    pub fn cancel_task(ctx: Context<CancelTask>) -> Result<()> {
        // Only possible while nobody has taken the task. `close = poster` refunds payment + rent.
        require!(ctx.accounts.task.status == Status::Open, TaskError::NotOpen);
        Ok(())
    }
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
    #[account(
        mut,
        seeds = [b"task", task.poster.as_ref(), &task.task_id.to_le_bytes()],
        bump = task.bump
    )]
    pub task: Account<'info, Task>,
    pub worker: Signer<'info>,
}

#[derive(Accounts)]
pub struct MarkDone<'info> {
    #[account(
        mut,
        has_one = worker @ TaskError::WrongWorker,
        seeds = [b"task", task.poster.as_ref(), &task.task_id.to_le_bytes()],
        bump = task.bump
    )]
    pub task: Account<'info, Task>,
    pub worker: Signer<'info>,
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
    /// CHECK: only receives lamports; `has_one = worker` on `task` checks it is the recorded worker.
    #[account(mut)]
    pub worker: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CancelTask<'info> {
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

// Field order matters: the frontend decodes the account bytes in this order.
#[account]
pub struct Task {
    pub poster: Pubkey,
    pub worker: Pubkey, // all zeros until someone accepts
    pub task_id: u64,
    pub amount: u64, // lamports locked in escrow
    pub created_at: i64,
    pub status: Status,
    pub bump: u8,
    pub title: String,
    pub description: String,
}

impl Task {
    pub const SPACE: usize =
        8 + 32 + 32 + 8 + 8 + 8 + 1 + 1 + (4 + MAX_TITLE) + (4 + MAX_DESCRIPTION);
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Open,
    Taken,
    Done,
}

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
}
