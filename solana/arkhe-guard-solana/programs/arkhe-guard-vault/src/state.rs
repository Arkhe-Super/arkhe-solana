use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::pubkey::Pubkey;

use crate::checkpoint::{log_id_hash, Checkpoint, CHECKPOINT_PROFILE, MAX_LOG_ID_LEN};
use crate::error::ArkheGuardError;

pub const SEED_VAULT: &[u8] = b"vault";
pub const SEED_VAULT_SOL: &[u8] = b"vault_sol";
pub const SEED_MANDATE: &[u8] = b"mandate";
pub const SEED_LOG_KEY: &[u8] = b"log_key";
pub const SEED_CHECKPOINT: &[u8] = b"checkpoint";

pub const DISC_VAULT: [u8; 8] = *b"AKGVLT01";
pub const DISC_MANDATE: [u8; 8] = *b"AKGMND01";
pub const DISC_LOG_KEY: [u8; 8] = *b"AKGLKY01";
pub const DISC_CHECKPOINT: [u8; 8] = *b"AKGCKP01";

#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct VaultConfig {
    pub discriminator: [u8; 8],
    pub owner: [u8; 32],
    pub owner_key: [u8; 32],
    pub vault_bump: u8,
    pub sol_bump: u8,
}

impl VaultConfig {
    pub const LEN: usize = 8 + 32 + 32 + 1 + 1;

    pub fn unpack(data: &[u8]) -> Result<Self, ArkheGuardError> {
        if data.len() < 8 {
            return Err(ArkheGuardError::UninitializedAccount);
        }
        if data[..8] != DISC_VAULT {
            return Err(ArkheGuardError::InvalidDiscriminator);
        }
        Self::try_from_slice(data).map_err(|_| ArkheGuardError::UninitializedAccount)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct MandateState {
    pub discriminator: [u8; 8],
    pub vault: [u8; 32],
    pub mandate_id: [u8; 32],
    pub spent: u64,
    pub call_count: u64,
    pub revoked: bool,
    pub bump: u8,
}

impl MandateState {
    pub const LEN: usize = 8 + 32 + 32 + 8 + 8 + 1 + 1;

    pub fn unpack(data: &[u8]) -> Result<Self, ArkheGuardError> {
        if data.len() < 8 {
            return Err(ArkheGuardError::UninitializedAccount);
        }
        if data[..8] != DISC_MANDATE {
            return Err(ArkheGuardError::InvalidDiscriminator);
        }
        Self::try_from_slice(data).map_err(|_| ArkheGuardError::UninitializedAccount)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct LogKeyState {
    pub discriminator: [u8; 8],
    pub vault: [u8; 32],
    pub log_id_hash: [u8; 32],
    pub key: [u8; 32],
    pub bump: u8,
}

impl LogKeyState {
    pub const LEN: usize = 8 + 32 + 32 + 32 + 1;

    pub fn unpack(data: &[u8]) -> Result<Self, ArkheGuardError> {
        if data.len() < 8 {
            return Err(ArkheGuardError::UninitializedAccount);
        }
        if data[..8] != DISC_LOG_KEY {
            return Err(ArkheGuardError::InvalidDiscriminator);
        }
        Self::try_from_slice(data).map_err(|_| ArkheGuardError::UninitializedAccount)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct CheckpointState {
    pub discriminator: [u8; 8],
    pub vault: [u8; 32],
    pub log_id_hash: [u8; 32],
    pub checkpoint: Checkpoint,
    pub bump: u8,
}

impl CheckpointState {
    /// Fixed upper bound for rent allocation:
    /// disc(8) + vault(32) + log_id_hash(32) + profile(4+22) + log_id(4+64)
    /// + mmr_digest(4+64) + root_hex(4+64) + leaf_count(4) + issued_at(4+20) + bump(1)
    pub const MAX_LEN: usize =
        8 + 32 + 32 + (4 + CHECKPOINT_PROFILE.len()) + (4 + MAX_LOG_ID_LEN) + (4 + 64) + (4 + 64)
            + 4 + (4 + 20) + 1;

    pub fn unpack(data: &[u8]) -> Result<Self, ArkheGuardError> {
        if data.len() < 8 {
            return Err(ArkheGuardError::UninitializedAccount);
        }
        if data[..8] != DISC_CHECKPOINT {
            return Err(ArkheGuardError::InvalidDiscriminator);
        }
        let mut slice = data;
        Self::deserialize(&mut slice).map_err(|_| ArkheGuardError::UninitializedAccount)
    }
}

pub fn derive_vault_pda(program_id: &Pubkey, owner: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[SEED_VAULT, owner.as_ref()], program_id)
}

pub fn derive_vault_sol_pda(program_id: &Pubkey, vault: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[SEED_VAULT_SOL, vault.as_ref()], program_id)
}

pub fn derive_mandate_pda(
    program_id: &Pubkey,
    vault: &Pubkey,
    mandate_id: &[u8; 32],
) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[SEED_MANDATE, vault.as_ref(), mandate_id], program_id)
}

pub fn derive_log_key_pda(program_id: &Pubkey, vault: &Pubkey, log_id: &str) -> (Pubkey, u8) {
    let hash = log_id_hash(log_id);
    Pubkey::find_program_address(&[SEED_LOG_KEY, vault.as_ref(), &hash], program_id)
}

pub fn derive_checkpoint_pda(program_id: &Pubkey, vault: &Pubkey, log_id: &str) -> (Pubkey, u8) {
    let hash = log_id_hash(log_id);
    Pubkey::find_program_address(&[SEED_CHECKPOINT, vault.as_ref(), &hash], program_id)
}
