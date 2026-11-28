use solana_program::instruction::Instruction;
use solana_program::pubkey::Pubkey;

use crate::error::ArkheGuardError;

/// Native Solana Ed25519 signature verification precompile program ID:
/// `Ed25519SigVerify111111111111111111111111111`.
pub const ED25519_PROGRAM_ID: Pubkey = Pubkey::new_from_array([
    3, 125, 70, 214, 124, 147, 251, 190, 18, 249, 66, 143, 131, 141, 64, 255, 5, 112, 116, 73, 39,
    244, 138, 100, 252, 202, 112, 68, 128, 0, 0, 0,
]);

/// Binary header layout of a single-signature Solana Ed25519 precompile instruction:
/// - `[0]`: num_signatures (`u8`) = 1
/// - `[1]`: padding (`u8`) = 0
/// - `[2..4]`: signature_offset (`u16` LE)
/// - `[4..6]`: signature_instruction_index (`u16` LE) = 0xFFFF (inline in this instruction)
/// - `[6..8]`: public_key_offset (`u16` LE)
/// - `[8..10]`: public_key_instruction_index (`u16` LE) = 0xFFFF
/// - `[10..12]`: message_data_offset (`u16` LE)
/// - `[12..14]`: message_data_size (`u16` LE)
/// - `[14..16]`: message_instruction_index (`u16` LE) = 0xFFFF
pub const ED25519_HEADER_LEN: usize = 16;
const INLINE_IX_INDEX: u16 = u16::MAX;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedEd25519Inline<'a> {
    pub public_key: &'a [u8; 32],
    pub signature: &'a [u8; 64],
    pub message: &'a [u8],
}

fn read_u16_le(data: &[u8], offset: usize) -> Result<u16, ArkheGuardError> {
    let slice: [u8; 2] = data
        .get(offset..offset + 2)
        .ok_or(ArkheGuardError::InvalidEd25519Instruction)?
        .try_into()
        .map_err(|_| ArkheGuardError::InvalidEd25519Instruction)?;
    Ok(u16::from_le_bytes(slice))
}

/// Builds a canonical inline Ed25519 precompile instruction data buffer.
/// Layout: 16-byte header || 32-byte pubkey || 64-byte signature || message bytes.
pub fn build_ed25519_instruction_data(
    public_key: &[u8; 32],
    signature: &[u8; 64],
    message: &[u8],
) -> Result<Vec<u8>, ArkheGuardError> {
    let pubkey_offset: u16 = ED25519_HEADER_LEN as u16;
    let sig_offset: u16 = pubkey_offset + 32;
    let msg_offset: u16 = sig_offset + 64;
    let msg_size: u16 = message
        .len()
        .try_into()
        .map_err(|_| ArkheGuardError::InvalidEd25519Instruction)?;

    let mut data = Vec::with_capacity(ED25519_HEADER_LEN + 32 + 64 + message.len());
    data.push(1u8); // num_signatures
    data.push(0u8); // padding
    data.extend_from_slice(&sig_offset.to_le_bytes());
    data.extend_from_slice(&INLINE_IX_INDEX.to_le_bytes());
    data.extend_from_slice(&pubkey_offset.to_le_bytes());
    data.extend_from_slice(&INLINE_IX_INDEX.to_le_bytes());
    data.extend_from_slice(&msg_offset.to_le_bytes());
    data.extend_from_slice(&msg_size.to_le_bytes());
    data.extend_from_slice(&INLINE_IX_INDEX.to_le_bytes());
    data.extend_from_slice(public_key);
    data.extend_from_slice(signature);
    data.extend_from_slice(message);
    Ok(data)
}

/// Strictly parses a single-signature, fully inline Solana Ed25519 precompile instruction.
/// Rejects cross-instruction offsets (`ix_index != 0xFFFF`), multiple signatures, non-zero padding,
/// or out-of-bounds slices.
pub fn parse_ed25519_inline(data: &[u8]) -> Result<ParsedEd25519Inline<'_>, ArkheGuardError> {
    if data.len() < ED25519_HEADER_LEN + 32 + 64 {
        return Err(ArkheGuardError::InvalidEd25519Instruction);
    }
    if data[0] != 1 || data[1] != 0 {
        return Err(ArkheGuardError::InvalidEd25519Instruction);
    }
    let sig_offset = read_u16_le(data, 2)? as usize;
    let sig_ix = read_u16_le(data, 4)?;
    let pubkey_offset = read_u16_le(data, 6)? as usize;
    let pubkey_ix = read_u16_le(data, 8)?;
    let msg_offset = read_u16_le(data, 10)? as usize;
    let msg_size = read_u16_le(data, 12)? as usize;
    let msg_ix = read_u16_le(data, 14)?;

    if sig_ix != INLINE_IX_INDEX || pubkey_ix != INLINE_IX_INDEX || msg_ix != INLINE_IX_INDEX {
        return Err(ArkheGuardError::InvalidEd25519Instruction);
    }
    if sig_offset < ED25519_HEADER_LEN
        || pubkey_offset < ED25519_HEADER_LEN
        || msg_offset < ED25519_HEADER_LEN
    {
        return Err(ArkheGuardError::InvalidEd25519Instruction);
    }

    let sig_end = sig_offset
        .checked_add(64)
        .ok_or(ArkheGuardError::InvalidEd25519Instruction)?;
    let pk_end = pubkey_offset
        .checked_add(32)
        .ok_or(ArkheGuardError::InvalidEd25519Instruction)?;
    let msg_end = msg_offset
        .checked_add(msg_size)
        .ok_or(ArkheGuardError::InvalidEd25519Instruction)?;

    if sig_end > data.len() || pk_end > data.len() || msg_end > data.len() {
        return Err(ArkheGuardError::InvalidEd25519Instruction);
    }

    let public_key: &[u8; 32] = data[pubkey_offset..pk_end]
        .try_into()
        .map_err(|_| ArkheGuardError::InvalidEd25519Instruction)?;
    let signature: &[u8; 64] = data[sig_offset..sig_end]
        .try_into()
        .map_err(|_| ArkheGuardError::InvalidEd25519Instruction)?;
    let message = &data[msg_offset..msg_end];

    Ok(ParsedEd25519Inline {
        public_key,
        signature,
        message,
    })
}

/// Verifies that a Solana `Instruction` loaded from `Sysvar::Instructions` is an Ed25519
/// precompile call whose inline pubkey and message exactly match the expected signer and payload.
///
/// Because Solana's runtime aborts the entire transaction if any Ed25519 precompile instruction
/// fails cryptographic verification, confirming that this instruction exists in the transaction
/// with exact pubkey and exact message proves a valid Ed25519 signature over `expected_message`.
pub fn verify_ed25519_precompile_ix(
    ix: &Instruction,
    expected_pubkey: &[u8; 32],
    expected_message: &[u8],
    mismatch_error: ArkheGuardError,
) -> Result<(), ArkheGuardError> {
    if ix.program_id != ED25519_PROGRAM_ID || !ix.accounts.is_empty() {
        return Err(ArkheGuardError::InvalidEd25519Instruction);
    }
    let parsed = parse_ed25519_inline(&ix.data)?;
    if parsed.public_key != expected_pubkey || parsed.message != expected_message {
        return Err(mismatch_error);
    }
    Ok(())
}
