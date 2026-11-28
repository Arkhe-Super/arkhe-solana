use borsh::{BorshDeserialize, BorshSerialize};
use sha2::{Digest, Sha256};

use crate::error::ArkheGuardError;

pub const CHECKPOINT_PROFILE: &str = "arkhe-mmr-checkpoint@1";
pub const CHECKPOINT_DOMAIN: &str = "AKG:MMR:CHECKPOINT:v1\0";
/// Matches `arkhe-verify-core::mmr::profile::PROFILE_DIGEST_HEX`.
pub const MMR_PROFILE_DIGEST_HEX: &str =
    "bcd07a275061ef385fccdd184030c2358fdd0937477cb0ef30cf8148342f2450";
pub const MAX_LOG_ID_LEN: usize = 64;

/// Arkhe MMR checkpoint matching `arkhe-mmr-checkpoint@1` so roots anchored on Solana
/// verify directly with Arkhe's offline WASM / CLI / MCP verifier.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct Checkpoint {
    pub profile: String,
    pub log_id: String,
    pub mmr_profile_digest: String,
    pub root_hex: String,
    pub leaf_count: u32,
    pub issued_at: String,
}

pub fn is_lower_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn is_valid_log_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_LOG_ID_LEN
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:@/-".contains(&b))
}

/// Strict UTC ISO-8601 `YYYY-MM-DDTHH:MM:SSZ` format (20 ASCII bytes, lexicographically sortable).
pub fn is_valid_timestamp(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 20
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            10 => *c == b'T',
            13 | 16 => *c == b':',
            19 => *c == b'Z',
            _ => c.is_ascii_digit(),
        })
}

pub fn log_id_hash(log_id: &str) -> [u8; 32] {
    let digest = Sha256::digest(log_id.as_bytes());
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

/// Validates checkpoint fields and strict monotonicity against an optional previous checkpoint.
pub fn validate_checkpoint(
    c: &Checkpoint,
    previous: Option<&Checkpoint>,
) -> Result<(), ArkheGuardError> {
    if c.profile != CHECKPOINT_PROFILE {
        return Err(ArkheGuardError::UnsupportedCheckpointProfile);
    }
    if c.mmr_profile_digest != MMR_PROFILE_DIGEST_HEX {
        return Err(ArkheGuardError::UnsupportedMmrProfile);
    }
    if !is_valid_log_id(&c.log_id) {
        return Err(ArkheGuardError::InvalidLogId);
    }
    if !is_lower_hex64(&c.root_hex) {
        return Err(ArkheGuardError::InvalidRootHex);
    }
    if !is_valid_timestamp(&c.issued_at) {
        return Err(ArkheGuardError::InvalidTimestamp);
    }
    if c.leaf_count == 0 {
        return Err(ArkheGuardError::EmptyLog);
    }
    if let Some(prev) = previous {
        if c.leaf_count <= prev.leaf_count {
            return Err(ArkheGuardError::CheckpointDoesNotAdvanceCount);
        }
        if c.issued_at <= prev.issued_at {
            return Err(ArkheGuardError::CheckpointDoesNotAdvanceTime);
        }
    }
    Ok(())
}

/// Exact JCS preimage signed by the log key:
/// `"AKG:MMR:CHECKPOINT:v1\0" || JCS(Checkpoint)`.
/// Field charsets are restricted to safe ASCII by `validate_checkpoint`, so no JSON escaping occurs.
pub fn checkpoint_payload(c: &Checkpoint) -> Vec<u8> {
    format!(
        "{CHECKPOINT_DOMAIN}{{\"issued_at\":\"{}\",\"leaf_count\":{},\"log_id\":\"{}\",\"mmr_profile_digest\":\"{}\",\"profile\":\"{}\",\"root_hex\":\"{}\"}}",
        c.issued_at, c.leaf_count, c.log_id, c.mmr_profile_digest, c.profile, c.root_hex
    )
    .into_bytes()
}
