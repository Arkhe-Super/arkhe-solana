use borsh::{BorshDeserialize, BorshSerialize};
use sha2::{Digest, Sha256};

use crate::error::ArkheGuardError;

pub const MANDATE_PROFILE: &str = "arkhe-guard-solana-mandate@1";
pub const MANDATE_DOMAIN: &[u8] = b"AKG:SOLANA:MANDATE:v1\0";
pub const MAX_RECEIVERS: usize = 16;
pub const MAX_POLICY_ID_LEN: usize = 128;

/// Asset class bounded by the owner-signed mandate.
/// Discriminants are frozen by Borsh enum ordering: Sol = 0, Spl = 1.
#[derive(Clone, Copy, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub enum AssetKind {
    Sol,
    Spl { mint: [u8; 32] },
}

/// Owner-signed spending mandate enforced on-chain by `arkhe-guard-vault`.
///
/// The owner signs `mandate_payload(&mandate)` with Ed25519 offline.
/// Neither the agent nor any untrusted text (HTTP 402 responses, emails, web pages)
/// can widen any field without invalidating the owner signature.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct SolanaMandate {
    pub profile: String,
    pub vault: [u8; 32],
    pub agent: [u8; 32],
    pub asset: AssetKind,
    pub allowed_receivers: Vec<[u8; 32]>,
    pub max_total: u64,
    pub max_per_call: u64,
    pub not_before_unix: i64,
    pub expires_at_unix: i64,
    pub nonce: u64,
    pub policy_id: String,
}

pub fn is_valid_policy_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_POLICY_ID_LEN
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:@/-".contains(&b))
}

/// Exact signed preimage: `"AKG:SOLANA:MANDATE:v1\0" || borsh(SolanaMandate)`.
pub fn mandate_payload(mandate: &SolanaMandate) -> Vec<u8> {
    let mut out = Vec::with_capacity(MANDATE_DOMAIN.len() + 256);
    out.extend_from_slice(MANDATE_DOMAIN);
    mandate
        .serialize(&mut out)
        .expect("borsh serialization of SolanaMandate cannot fail");
    out
}

/// Stable 32-byte mandate identifier: `SHA-256(mandate_payload(mandate))`.
pub fn mandate_id(mandate: &SolanaMandate) -> [u8; 32] {
    let payload = mandate_payload(mandate);
    let digest = Sha256::digest(&payload);
    let mut id = [0u8; 32];
    id.copy_from_slice(&digest);
    id
}

/// Pure, fail-closed mandate policy check shared between on-chain processor and local tests.
/// Returns the updated cumulative `spent` amount on success.
#[allow(clippy::too_many_arguments)]
pub fn check_mandate_execution(
    mandate: &SolanaMandate,
    vault_pubkey: &[u8; 32],
    caller_agent: &[u8; 32],
    expected_asset: AssetKind,
    receiver: &[u8; 32],
    amount: u64,
    now_unix: i64,
    already_spent: u64,
    revoked: bool,
) -> Result<u64, ArkheGuardError> {
    if mandate.profile != MANDATE_PROFILE {
        return Err(ArkheGuardError::UnsupportedMandateProfile);
    }
    if !is_valid_policy_id(&mandate.policy_id) {
        return Err(ArkheGuardError::InvalidPolicyId);
    }
    if &mandate.vault != vault_pubkey {
        return Err(ArkheGuardError::MandateWrongVault);
    }
    if &mandate.agent != caller_agent {
        return Err(ArkheGuardError::CallerNotMandatedAgent);
    }
    if mandate.asset != expected_asset {
        return Err(ArkheGuardError::AssetMismatch);
    }
    if revoked {
        return Err(ArkheGuardError::MandateRevoked);
    }
    if now_unix < mandate.not_before_unix || now_unix >= mandate.expires_at_unix {
        return Err(ArkheGuardError::MandateNotActive);
    }
    if mandate.allowed_receivers.is_empty() || mandate.allowed_receivers.len() > MAX_RECEIVERS {
        return Err(ArkheGuardError::MandateReceiverListInvalid);
    }
    if !mandate.allowed_receivers.contains(receiver) {
        return Err(ArkheGuardError::ReceiverNotAllowed);
    }
    if amount == 0 || amount > mandate.max_per_call {
        return Err(ArkheGuardError::AmountExceedsPerCall);
    }
    let next_spent = already_spent
        .checked_add(amount)
        .ok_or(ArkheGuardError::BudgetOverflow)?;
    if next_spent > mandate.max_total {
        return Err(ArkheGuardError::BudgetExhausted);
    }
    Ok(next_spent)
}
