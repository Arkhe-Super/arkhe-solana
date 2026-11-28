use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::account_info::{next_account_info, AccountInfo};
use solana_program::clock::Clock;
use solana_program::entrypoint::ProgramResult;
use solana_program::instruction::{AccountMeta, Instruction};
use solana_program::msg;
use solana_program::program::invoke_signed;
use solana_program::pubkey::Pubkey;
use solana_program::rent::Rent;
// solana-program 2.3 re-exports system_instruction/system_program with deprecation notices
// while keeping full SBF compatibility without adding separate interface crates.
#[allow(deprecated)]
use solana_program::system_instruction;
#[allow(deprecated)]
use solana_program::system_program;
use solana_program::sysvar::instructions::{
    load_current_index_checked, load_instruction_at_checked, ID as SYSVAR_INSTRUCTIONS_ID,
};
use solana_program::sysvar::Sysvar;

use crate::checkpoint::{checkpoint_payload, is_valid_log_id, log_id_hash, validate_checkpoint};
use crate::ed25519::verify_ed25519_precompile_ix;
use crate::error::ArkheGuardError;
use crate::instruction::GuardInstruction;
use crate::mandate::{check_mandate_execution, mandate_id, mandate_payload, AssetKind};
use crate::state::{
    derive_checkpoint_pda, derive_log_key_pda, derive_mandate_pda, derive_vault_pda,
    derive_vault_sol_pda, CheckpointState, LogKeyState, MandateState, VaultConfig, DISC_CHECKPOINT,
    DISC_LOG_KEY, DISC_MANDATE, DISC_VAULT, SEED_CHECKPOINT, SEED_LOG_KEY, SEED_MANDATE,
    SEED_VAULT, SEED_VAULT_SOL,
};

/// Canonical SPL Token Program ID: `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`.
pub const SPL_TOKEN_PROGRAM_ID: Pubkey = Pubkey::new_from_array([
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133,
    237, 95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169,
]);

/// Canonical SPL Token-2022 Program ID: `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`.
pub const SPL_TOKEN_2022_PROGRAM_ID: Pubkey = Pubkey::new_from_array([
    6, 221, 246, 225, 238, 117, 143, 222, 24, 66, 93, 188, 228, 108, 205, 218, 182, 26, 252, 77,
    131, 185, 13, 39, 254, 189, 249, 40, 216, 161, 139, 252,
]);

/// Builds an SPL Token / Token-2022 `TransferChecked` instruction (opcode `12`).
pub fn build_spl_transfer_checked_ix(
    token_program_id: &Pubkey,
    source: &Pubkey,
    mint: &Pubkey,
    destination: &Pubkey,
    authority: &Pubkey,
    amount: u64,
    decimals: u8,
) -> Result<Instruction, ArkheGuardError> {
    if *token_program_id != SPL_TOKEN_PROGRAM_ID && *token_program_id != SPL_TOKEN_2022_PROGRAM_ID {
        return Err(ArkheGuardError::InvalidTokenProgram);
    }
    let mut data = Vec::with_capacity(10);
    data.push(12u8); // TransferChecked discriminant in both SPL Token and Token-2022
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(decimals);
    Ok(Instruction {
        program_id: *token_program_id,
        accounts: vec![
            AccountMeta::new(*source, false),
            AccountMeta::new_readonly(*mint, false),
            AccountMeta::new(*destination, false),
            AccountMeta::new_readonly(*authority, true),
        ],
        data,
    })
}

fn require_ed25519_preceding(
    sysvar_ix_info: &AccountInfo,
    expected_pubkey: &[u8; 32],
    expected_message: &[u8],
    mismatch_error: ArkheGuardError,
) -> Result<(), ArkheGuardError> {
    if *sysvar_ix_info.key != SYSVAR_INSTRUCTIONS_ID {
        return Err(ArkheGuardError::InvalidSysvarInstructions);
    }
    let current_ix = load_current_index_checked(sysvar_ix_info)
        .map_err(|_| ArkheGuardError::InvalidSysvarInstructions)?;
    if current_ix == 0 {
        return Err(ArkheGuardError::InvalidEd25519Instruction);
    }
    let prev_ix = load_instruction_at_checked((current_ix - 1) as usize, sysvar_ix_info)
        .map_err(|_| ArkheGuardError::InvalidEd25519Instruction)?;
    verify_ed25519_precompile_ix(&prev_ix, expected_pubkey, expected_message, mismatch_error)
}

fn create_pda_account<'a>(
    payer: &AccountInfo<'a>,
    target: &AccountInfo<'a>,
    system_program_info: &AccountInfo<'a>,
    program_id: &Pubkey,
    space: usize,
    signer_seeds: &[&[u8]],
) -> ProgramResult {
    let rent = Rent::get()?;
    let lamports = rent.minimum_balance(space);
    let ix = system_instruction::create_account(
        payer.key,
        target.key,
        lamports,
        space as u64,
        program_id,
    );
    invoke_signed(
        &ix,
        &[payer.clone(), target.clone(), system_program_info.clone()],
        &[signer_seeds],
    )
}

fn write_borsh<T: BorshSerialize>(account: &AccountInfo, value: &T) -> ProgramResult {
    let mut data = account.try_borrow_mut_data()?;
    data.fill(0);
    let mut cursor = &mut data[..];
    value
        .serialize(&mut cursor)
        .map_err(|_| solana_program::program_error::ProgramError::AccountDataTooSmall)?;
    Ok(())
}

fn load_vault(program_id: &Pubkey, vault_info: &AccountInfo) -> Result<VaultConfig, ArkheGuardError> {
    if vault_info.owner != program_id {
        return Err(ArkheGuardError::InvalidAccountOwner);
    }
    let data = vault_info
        .try_borrow_data()
        .map_err(|_| ArkheGuardError::UninitializedAccount)?;
    let vault = VaultConfig::unpack(&data)?;
    let (expected_vault, expected_bump) =
        derive_vault_pda(program_id, &Pubkey::new_from_array(vault.owner));
    if *vault_info.key != expected_vault || vault.vault_bump != expected_bump {
        return Err(ArkheGuardError::InvalidPda);
    }
    Ok(vault)
}

pub fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    instruction_data: &[u8],
) -> ProgramResult {
    let ix = GuardInstruction::try_from_slice(instruction_data)
        .map_err(|_| ArkheGuardError::InvalidInstruction)?;

    match ix {
        GuardInstruction::InitVault { owner_key } => {
            process_init_vault(program_id, accounts, owner_key)
        }
        GuardInstruction::ExecuteSol {
            mandate,
            receiver,
            amount,
            payment_memo_hash,
        } => process_execute_sol(
            program_id,
            accounts,
            mandate,
            receiver,
            amount,
            payment_memo_hash,
        ),
        GuardInstruction::ExecuteSpl {
            mandate,
            receiver_token_account,
            amount,
            decimals,
            payment_memo_hash,
        } => process_execute_spl(
            program_id,
            accounts,
            mandate,
            receiver_token_account,
            amount,
            decimals,
            payment_memo_hash,
        ),
        GuardInstruction::RevokeMandate { mandate_id } => {
            process_revoke_mandate(program_id, accounts, mandate_id)
        }
        GuardInstruction::SetLogKey { log_id, key } => {
            process_set_log_key(program_id, accounts, log_id, key)
        }
        GuardInstruction::AnchorCheckpoint { checkpoint } => {
            process_anchor_checkpoint(program_id, accounts, checkpoint)
        }
    }
}

fn process_init_vault(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    owner_key: [u8; 32],
) -> ProgramResult {
    let mut iter = accounts.iter();
    let owner_info = next_account_info(&mut iter)?;
    let vault_info = next_account_info(&mut iter)?;
    let vault_sol_info = next_account_info(&mut iter)?;
    let system_program_info = next_account_info(&mut iter)?;

    if !owner_info.is_signer {
        return Err(ArkheGuardError::MissingRequiredSignature.into());
    }
    if *system_program_info.key != system_program::ID {
        return Err(ArkheGuardError::InvalidInstruction.into());
    }

    let (expected_vault, vault_bump) = derive_vault_pda(program_id, owner_info.key);
    if *vault_info.key != expected_vault {
        return Err(ArkheGuardError::InvalidPda.into());
    }
    let (expected_sol, sol_bump) = derive_vault_sol_pda(program_id, &expected_vault);
    if *vault_sol_info.key != expected_sol {
        return Err(ArkheGuardError::InvalidPda.into());
    }
    if !vault_info.data_is_empty() || vault_info.lamports() != 0 {
        return Err(ArkheGuardError::AlreadyInitialized.into());
    }

    create_pda_account(
        owner_info,
        vault_info,
        system_program_info,
        program_id,
        VaultConfig::LEN,
        &[SEED_VAULT, owner_info.key.as_ref(), &[vault_bump]],
    )?;

    let config = VaultConfig {
        discriminator: DISC_VAULT,
        owner: owner_info.key.to_bytes(),
        owner_key,
        vault_bump,
        sol_bump,
    };
    write_borsh(vault_info, &config)?;

    msg!(
        "ARKHE_GUARD_EVENT:{{\"event\":\"vault_initialized\",\"vault\":\"{}\",\"owner\":\"{}\",\"owner_key\":\"{}\"}}",
        vault_info.key,
        owner_info.key,
        hex::encode(owner_key)
    );
    Ok(())
}

fn load_or_init_mandate_state<'a>(
    program_id: &Pubkey,
    payer_info: &AccountInfo<'a>,
    vault_info: &AccountInfo<'a>,
    mandate_state_info: &AccountInfo<'a>,
    system_program_info: &AccountInfo<'a>,
    m_id: &[u8; 32],
) -> Result<MandateState, solana_program::program_error::ProgramError> {
    let (expected_pda, bump) = derive_mandate_pda(program_id, vault_info.key, m_id);
    if *mandate_state_info.key != expected_pda {
        return Err(ArkheGuardError::InvalidPda.into());
    }

    if mandate_state_info.data_is_empty() && mandate_state_info.lamports() == 0 {
        create_pda_account(
            payer_info,
            mandate_state_info,
            system_program_info,
            program_id,
            MandateState::LEN,
            &[SEED_MANDATE, vault_info.key.as_ref(), m_id, &[bump]],
        )?;
        let fresh = MandateState {
            discriminator: DISC_MANDATE,
            vault: vault_info.key.to_bytes(),
            mandate_id: *m_id,
            spent: 0,
            call_count: 0,
            revoked: false,
            bump,
        };
        write_borsh(mandate_state_info, &fresh)?;
        Ok(fresh)
    } else {
        if mandate_state_info.owner != program_id {
            return Err(ArkheGuardError::InvalidAccountOwner.into());
        }
        let data = mandate_state_info.try_borrow_data()?;
        let state = MandateState::unpack(&data)?;
        if state.vault != vault_info.key.to_bytes() || state.mandate_id != *m_id {
            return Err(ArkheGuardError::InvalidPda.into());
        }
        Ok(state)
    }
}

fn process_execute_sol(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    mandate: crate::mandate::SolanaMandate,
    receiver: [u8; 32],
    amount: u64,
    payment_memo_hash: [u8; 32],
) -> ProgramResult {
    let mut iter = accounts.iter();
    let agent_info = next_account_info(&mut iter)?;
    let vault_info = next_account_info(&mut iter)?;
    let vault_sol_info = next_account_info(&mut iter)?;
    let mandate_state_info = next_account_info(&mut iter)?;
    let receiver_info = next_account_info(&mut iter)?;
    let sysvar_ix_info = next_account_info(&mut iter)?;
    let system_program_info = next_account_info(&mut iter)?;

    if !agent_info.is_signer {
        return Err(ArkheGuardError::MissingRequiredSignature.into());
    }
    if *system_program_info.key != system_program::ID {
        return Err(ArkheGuardError::InvalidInstruction.into());
    }
    if receiver_info.key.to_bytes() != receiver {
        return Err(ArkheGuardError::ReceiverAccountMismatch.into());
    }

    let vault = load_vault(program_id, vault_info)?;
    let (expected_sol, expected_sol_bump) = derive_vault_sol_pda(program_id, vault_info.key);
    if *vault_sol_info.key != expected_sol || vault.sol_bump != expected_sol_bump {
        return Err(ArkheGuardError::InvalidPda.into());
    }

    let payload = mandate_payload(&mandate);
    require_ed25519_preceding(
        sysvar_ix_info,
        &vault.owner_key,
        &payload,
        ArkheGuardError::MandateSignatureMismatch,
    )?;

    let m_id = mandate_id(&mandate);
    let mut state = load_or_init_mandate_state(
        program_id,
        agent_info,
        vault_info,
        mandate_state_info,
        system_program_info,
        &m_id,
    )?;

    let now_unix = Clock::get()?.unix_timestamp;
    let next_spent = check_mandate_execution(
        &mandate,
        &vault_info.key.to_bytes(),
        &agent_info.key.to_bytes(),
        AssetKind::Sol,
        &receiver,
        amount,
        now_unix,
        state.spent,
        state.revoked,
    )?;

    if vault_sol_info.lamports() < amount {
        return Err(ArkheGuardError::InsufficientVaultBalance.into());
    }

    // Consume budget before CPI transfer.
    state.spent = next_spent;
    state.call_count = state
        .call_count
        .checked_add(1)
        .ok_or(ArkheGuardError::BudgetOverflow)?;
    write_borsh(mandate_state_info, &state)?;

    let transfer_ix = system_instruction::transfer(vault_sol_info.key, receiver_info.key, amount);
    invoke_signed(
        &transfer_ix,
        &[
            vault_sol_info.clone(),
            receiver_info.clone(),
            system_program_info.clone(),
        ],
        &[&[SEED_VAULT_SOL, vault_info.key.as_ref(), &[vault.sol_bump]]],
    )?;

    msg!(
        "ARKHE_GUARD_EVENT:{{\"event\":\"mandate_execution\",\"asset\":\"sol\",\"mandate_id\":\"{}\",\"receiver\":\"{}\",\"amount\":{},\"spent_total\":{},\"call_count\":{},\"payment_memo_hash\":\"{}\"}}",
        hex::encode(m_id),
        receiver_info.key,
        amount,
        state.spent,
        state.call_count,
        hex::encode(payment_memo_hash)
    );
    Ok(())
}

fn process_execute_spl(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    mandate: crate::mandate::SolanaMandate,
    receiver_token_account: [u8; 32],
    amount: u64,
    decimals: u8,
    payment_memo_hash: [u8; 32],
) -> ProgramResult {
    let mut iter = accounts.iter();
    let agent_info = next_account_info(&mut iter)?;
    let vault_info = next_account_info(&mut iter)?;
    let vault_token_info = next_account_info(&mut iter)?;
    let mint_info = next_account_info(&mut iter)?;
    let receiver_token_info = next_account_info(&mut iter)?;
    let mandate_state_info = next_account_info(&mut iter)?;
    let token_program_info = next_account_info(&mut iter)?;
    let sysvar_ix_info = next_account_info(&mut iter)?;
    let system_program_info = next_account_info(&mut iter)?;

    if !agent_info.is_signer {
        return Err(ArkheGuardError::MissingRequiredSignature.into());
    }
    if *system_program_info.key != system_program::ID {
        return Err(ArkheGuardError::InvalidInstruction.into());
    }
    if receiver_token_info.key.to_bytes() != receiver_token_account {
        return Err(ArkheGuardError::ReceiverAccountMismatch.into());
    }

    let vault = load_vault(program_id, vault_info)?;
    let payload = mandate_payload(&mandate);
    require_ed25519_preceding(
        sysvar_ix_info,
        &vault.owner_key,
        &payload,
        ArkheGuardError::MandateSignatureMismatch,
    )?;

    let m_id = mandate_id(&mandate);
    let mut state = load_or_init_mandate_state(
        program_id,
        agent_info,
        vault_info,
        mandate_state_info,
        system_program_info,
        &m_id,
    )?;

    let now_unix = Clock::get()?.unix_timestamp;
    let next_spent = check_mandate_execution(
        &mandate,
        &vault_info.key.to_bytes(),
        &agent_info.key.to_bytes(),
        AssetKind::Spl {
            mint: mint_info.key.to_bytes(),
        },
        &receiver_token_account,
        amount,
        now_unix,
        state.spent,
        state.revoked,
    )?;

    let transfer_ix = build_spl_transfer_checked_ix(
        token_program_info.key,
        vault_token_info.key,
        mint_info.key,
        receiver_token_info.key,
        vault_info.key,
        amount,
        decimals,
    )?;

    // Consume budget before CPI transfer.
    state.spent = next_spent;
    state.call_count = state
        .call_count
        .checked_add(1)
        .ok_or(ArkheGuardError::BudgetOverflow)?;
    write_borsh(mandate_state_info, &state)?;

    invoke_signed(
        &transfer_ix,
        &[
            vault_token_info.clone(),
            mint_info.clone(),
            receiver_token_info.clone(),
            vault_info.clone(),
            token_program_info.clone(),
        ],
        &[&[SEED_VAULT, &vault.owner, &[vault.vault_bump]]],
    )?;

    msg!(
        "ARKHE_GUARD_EVENT:{{\"event\":\"mandate_execution\",\"asset\":\"spl\",\"mint\":\"{}\",\"mandate_id\":\"{}\",\"receiver\":\"{}\",\"amount\":{},\"spent_total\":{},\"call_count\":{},\"payment_memo_hash\":\"{}\"}}",
        mint_info.key,
        hex::encode(m_id),
        receiver_token_info.key,
        amount,
        state.spent,
        state.call_count,
        hex::encode(payment_memo_hash)
    );
    Ok(())
}

fn process_revoke_mandate(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    m_id: [u8; 32],
) -> ProgramResult {
    let mut iter = accounts.iter();
    let owner_info = next_account_info(&mut iter)?;
    let vault_info = next_account_info(&mut iter)?;
    let mandate_state_info = next_account_info(&mut iter)?;
    let system_program_info = next_account_info(&mut iter)?;

    if !owner_info.is_signer {
        return Err(ArkheGuardError::MissingRequiredSignature.into());
    }
    if *system_program_info.key != system_program::ID {
        return Err(ArkheGuardError::InvalidInstruction.into());
    }

    let vault = load_vault(program_id, vault_info)?;
    if owner_info.key.to_bytes() != vault.owner {
        return Err(ArkheGuardError::OnlyOwner.into());
    }

    let mut state = load_or_init_mandate_state(
        program_id,
        owner_info,
        vault_info,
        mandate_state_info,
        system_program_info,
        &m_id,
    )?;
    state.revoked = true;
    write_borsh(mandate_state_info, &state)?;

    msg!(
        "ARKHE_GUARD_EVENT:{{\"event\":\"mandate_revoked\",\"mandate_id\":\"{}\"}}",
        hex::encode(m_id)
    );
    Ok(())
}

fn process_set_log_key(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    log_id: String,
    key: [u8; 32],
) -> ProgramResult {
    let mut iter = accounts.iter();
    let owner_info = next_account_info(&mut iter)?;
    let vault_info = next_account_info(&mut iter)?;
    let log_key_info = next_account_info(&mut iter)?;
    let system_program_info = next_account_info(&mut iter)?;

    if !owner_info.is_signer {
        return Err(ArkheGuardError::MissingRequiredSignature.into());
    }
    if *system_program_info.key != system_program::ID {
        return Err(ArkheGuardError::InvalidInstruction.into());
    }
    if !is_valid_log_id(&log_id) {
        return Err(ArkheGuardError::InvalidLogId.into());
    }

    let vault = load_vault(program_id, vault_info)?;
    if owner_info.key.to_bytes() != vault.owner {
        return Err(ArkheGuardError::OnlyOwner.into());
    }

    let hash = log_id_hash(&log_id);
    let (expected_pda, bump) = derive_log_key_pda(program_id, vault_info.key, &log_id);
    if *log_key_info.key != expected_pda {
        return Err(ArkheGuardError::InvalidPda.into());
    }

    if log_key_info.data_is_empty() && log_key_info.lamports() == 0 {
        create_pda_account(
            owner_info,
            log_key_info,
            system_program_info,
            program_id,
            LogKeyState::LEN,
            &[SEED_LOG_KEY, vault_info.key.as_ref(), &hash, &[bump]],
        )?;
    } else if log_key_info.owner != program_id {
        return Err(ArkheGuardError::InvalidAccountOwner.into());
    }

    let state = LogKeyState {
        discriminator: DISC_LOG_KEY,
        vault: vault_info.key.to_bytes(),
        log_id_hash: hash,
        key,
        bump,
    };
    write_borsh(log_key_info, &state)?;

    msg!(
        "ARKHE_GUARD_EVENT:{{\"event\":\"log_key_set\",\"log_id\":\"{}\",\"key\":\"{}\"}}",
        log_id,
        hex::encode(key)
    );
    Ok(())
}

fn process_anchor_checkpoint(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    checkpoint: crate::checkpoint::Checkpoint,
) -> ProgramResult {
    let mut iter = accounts.iter();
    let payer_info = next_account_info(&mut iter)?;
    let vault_info = next_account_info(&mut iter)?;
    let log_key_info = next_account_info(&mut iter)?;
    let checkpoint_info = next_account_info(&mut iter)?;
    let sysvar_ix_info = next_account_info(&mut iter)?;
    let system_program_info = next_account_info(&mut iter)?;

    if !payer_info.is_signer {
        return Err(ArkheGuardError::MissingRequiredSignature.into());
    }
    if *system_program_info.key != system_program::ID {
        return Err(ArkheGuardError::InvalidInstruction.into());
    }

    let _vault = load_vault(program_id, vault_info)?;
    validate_checkpoint(&checkpoint, None)?;

    let hash = log_id_hash(&checkpoint.log_id);
    let (expected_log_key_pda, _) = derive_log_key_pda(program_id, vault_info.key, &checkpoint.log_id);
    if *log_key_info.key != expected_log_key_pda || log_key_info.owner != program_id {
        return Err(ArkheGuardError::InvalidPda.into());
    }
    let log_key_state = {
        let data = log_key_info.try_borrow_data()?;
        LogKeyState::unpack(&data)?
    };
    if log_key_state.vault != vault_info.key.to_bytes() || log_key_state.log_id_hash != hash {
        return Err(ArkheGuardError::InvalidPda.into());
    }

    let payload = checkpoint_payload(&checkpoint);
    require_ed25519_preceding(
        sysvar_ix_info,
        &log_key_state.key,
        &payload,
        ArkheGuardError::CheckpointSignatureMismatch,
    )?;

    let (expected_ckp_pda, bump) =
        derive_checkpoint_pda(program_id, vault_info.key, &checkpoint.log_id);
    if *checkpoint_info.key != expected_ckp_pda {
        return Err(ArkheGuardError::InvalidPda.into());
    }

    let previous = if checkpoint_info.data_is_empty() && checkpoint_info.lamports() == 0 {
        create_pda_account(
            payer_info,
            checkpoint_info,
            system_program_info,
            program_id,
            CheckpointState::MAX_LEN,
            &[SEED_CHECKPOINT, vault_info.key.as_ref(), &hash, &[bump]],
        )?;
        None
    } else {
        if checkpoint_info.owner != program_id {
            return Err(ArkheGuardError::InvalidAccountOwner.into());
        }
        let data = checkpoint_info.try_borrow_data()?;
        let existing = CheckpointState::unpack(&data)?;
        if existing.vault != vault_info.key.to_bytes() || existing.log_id_hash != hash {
            return Err(ArkheGuardError::InvalidPda.into());
        }
        Some(existing.checkpoint)
    };

    validate_checkpoint(&checkpoint, previous.as_ref())?;

    let state = CheckpointState {
        discriminator: DISC_CHECKPOINT,
        vault: vault_info.key.to_bytes(),
        log_id_hash: hash,
        checkpoint: checkpoint.clone(),
        bump,
    };
    write_borsh(checkpoint_info, &state)?;

    msg!(
        "ARKHE_GUARD_EVENT:{{\"event\":\"checkpoint_anchored\",\"log_id\":\"{}\",\"root_hex\":\"{}\",\"leaf_count\":{},\"issued_at\":\"{}\"}}",
        checkpoint.log_id,
        checkpoint.root_hex,
        checkpoint.leaf_count,
        checkpoint.issued_at
    );
    Ok(())
}
