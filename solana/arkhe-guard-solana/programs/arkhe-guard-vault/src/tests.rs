use std::collections::HashMap;
use std::path::PathBuf;

use borsh::{BorshDeserialize, BorshSerialize};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use solana_program::instruction::{AccountMeta, Instruction};
use solana_program::pubkey::Pubkey;

use crate::checkpoint::{
    checkpoint_payload, log_id_hash, validate_checkpoint, Checkpoint, CHECKPOINT_PROFILE,
    MMR_PROFILE_DIGEST_HEX,
};
use crate::ed25519::{
    build_ed25519_instruction_data, parse_ed25519_inline, verify_ed25519_precompile_ix,
    ED25519_PROGRAM_ID,
};
use crate::error::ArkheGuardError;
use crate::instruction::GuardInstruction;
use crate::mandate::{
    check_mandate_execution, mandate_id, mandate_payload, AssetKind, SolanaMandate,
    MANDATE_PROFILE, MAX_RECEIVERS,
};
use crate::processor::{
    build_spl_transfer_checked_ix, SPL_TOKEN_2022_PROGRAM_ID, SPL_TOKEN_PROGRAM_ID,
};
use crate::state::{
    derive_checkpoint_pda, derive_log_key_pda, derive_mandate_pda, derive_vault_pda,
    derive_vault_sol_pda, CheckpointState, LogKeyState, MandateState, VaultConfig, DISC_CHECKPOINT,
    DISC_LOG_KEY, DISC_MANDATE, DISC_VAULT,
};

fn test_program_id() -> Pubkey {
    Pubkey::new_from_array([0xA1; 32])
}

fn test_usdc_mint() -> [u8; 32] {
    [0x22; 32]
}

fn key_from_byte(b: u8) -> SigningKey {
    SigningKey::from_bytes(&[b; 32])
}

fn make_ed25519_ix(signing_key: &SigningKey, message: &[u8]) -> Instruction {
    let pubkey = signing_key.verifying_key().to_bytes();
    let sig = signing_key.sign(message).to_bytes();
    let data = build_ed25519_instruction_data(&pubkey, &sig, message).expect("build ed25519 ix");
    Instruction {
        program_id: ED25519_PROGRAM_ID,
        accounts: vec![],
        data,
    }
}

/// Simulates Solana runtime precompile verification + `verify_ed25519_precompile_ix`.
fn verify_runtime_and_program_ed25519(
    ix: &Instruction,
    expected_pubkey: &[u8; 32],
    expected_message: &[u8],
    mismatch_error: ArkheGuardError,
) -> Result<(), ArkheGuardError> {
    verify_ed25519_precompile_ix(ix, expected_pubkey, expected_message, mismatch_error)?;
    let parsed = parse_ed25519_inline(&ix.data)?;
    let vk = VerifyingKey::from_bytes(parsed.public_key)
        .map_err(|_| ArkheGuardError::InvalidEd25519Instruction)?;
    let sig = Signature::from_bytes(parsed.signature);
    vk.verify(parsed.message, &sig)
        .map_err(|_| mismatch_error)
}

fn sample_usdc_mandate(vault: Pubkey, agent: Pubkey, receiver_a: Pubkey, receiver_b: Pubkey) -> SolanaMandate {
    SolanaMandate {
        profile: MANDATE_PROFILE.to_string(),
        vault: vault.to_bytes(),
        agent: agent.to_bytes(),
        asset: AssetKind::Spl {
            mint: test_usdc_mint(),
        },
        allowed_receivers: vec![receiver_a.to_bytes(), receiver_b.to_bytes()],
        max_total: 5_000_000,    // 5.00 USDC (6 decimals)
        max_per_call: 2_000_000, // 2.00 USDC
        not_before_unix: 1_760_000_000,
        expires_at_unix: 1_760_086_400,
        nonce: 1,
        policy_id: "x402-usdc-api-budget-v1".to_string(),
    }
}

fn sample_checkpoint(log_id: &str, root_char: char, leaf_count: u32, issued_at: &str) -> Checkpoint {
    Checkpoint {
        profile: CHECKPOINT_PROFILE.to_string(),
        log_id: log_id.to_string(),
        mmr_profile_digest: MMR_PROFILE_DIGEST_HEX.to_string(),
        root_hex: std::iter::repeat_n(root_char, 64).collect(),
        leaf_count,
        issued_at: issued_at.to_string(),
    }
}

/// Deterministic in-memory vault simulation exercising the exact on-chain validation,
/// Ed25519 precompile verification, PDA derivation, and Borsh account layouts.
struct LocalVaultHarness {
    program_id: Pubkey,
    vault_pda: Pubkey,
    vault_config: VaultConfig,
    sol_balance: u64,
    spl_balances: HashMap<[u8; 32], u64>,
    mandates: HashMap<[u8; 32], MandateState>,
    log_keys: HashMap<[u8; 32], LogKeyState>,
    checkpoints: HashMap<[u8; 32], CheckpointState>,
}

impl LocalVaultHarness {
    fn new(owner: Pubkey, owner_key: [u8; 32]) -> Self {
        let program_id = test_program_id();
        let (vault_pda, vault_bump) = derive_vault_pda(&program_id, &owner);
        let (_sol_pda, sol_bump) = derive_vault_sol_pda(&program_id, &vault_pda);
        let vault_config = VaultConfig {
            discriminator: DISC_VAULT,
            owner: owner.to_bytes(),
            owner_key,
            vault_bump,
            sol_bump,
        };
        // Round-trip serialize/unpack check
        let mut buf = vec![0u8; VaultConfig::LEN];
        vault_config.serialize(&mut buf.as_mut_slice()).unwrap();
        assert_eq!(VaultConfig::unpack(&buf).unwrap(), vault_config);

        Self {
            program_id,
            vault_pda,
            vault_config,
            sol_balance: 0,
            spl_balances: HashMap::new(),
            mandates: HashMap::new(),
            log_keys: HashMap::new(),
            checkpoints: HashMap::new(),
        }
    }

    // Test harness helper mirrors all on-chain instruction inputs explicitly.
    #[allow(clippy::too_many_arguments)]
    fn execute(
        &mut self,
        caller_agent: Pubkey,
        ed25519_ix: &Instruction,
        mandate: &SolanaMandate,
        asset: AssetKind,
        receiver: [u8; 32],
        amount: u64,
        now_unix: i64,
    ) -> Result<u64, ArkheGuardError> {
        let payload = mandate_payload(mandate);
        verify_runtime_and_program_ed25519(
            ed25519_ix,
            &self.vault_config.owner_key,
            &payload,
            ArkheGuardError::MandateSignatureMismatch,
        )?;
        let m_id = mandate_id(mandate);
        let (_pda, bump) = derive_mandate_pda(&self.program_id, &self.vault_pda, &m_id);
        let state = self.mandates.entry(m_id).or_insert(MandateState {
            discriminator: DISC_MANDATE,
            vault: self.vault_pda.to_bytes(),
            mandate_id: m_id,
            spent: 0,
            call_count: 0,
            revoked: false,
            bump,
        });
        let next_spent = check_mandate_execution(
            mandate,
            &self.vault_pda.to_bytes(),
            &caller_agent.to_bytes(),
            asset,
            &receiver,
            amount,
            now_unix,
            state.spent,
            state.revoked,
        )?;

        match asset {
            AssetKind::Sol => {
                if self.sol_balance < amount {
                    return Err(ArkheGuardError::InsufficientVaultBalance);
                }
                self.sol_balance -= amount;
            }
            AssetKind::Spl { mint } => {
                let bal = self.spl_balances.entry(mint).or_insert(0);
                if *bal < amount {
                    return Err(ArkheGuardError::InsufficientVaultBalance);
                }
                *bal -= amount;
            }
        }

        state.spent = next_spent;
        state.call_count += 1;

        // Verify Borsh account round-trip
        let mut buf = vec![0u8; MandateState::LEN];
        state.serialize(&mut buf.as_mut_slice()).unwrap();
        assert_eq!(MandateState::unpack(&buf).unwrap(), *state);
        Ok(state.spent)
    }

    fn revoke(&mut self, caller: Pubkey, m_id: [u8; 32]) -> Result<(), ArkheGuardError> {
        if caller.to_bytes() != self.vault_config.owner {
            return Err(ArkheGuardError::OnlyOwner);
        }
        let (_pda, bump) = derive_mandate_pda(&self.program_id, &self.vault_pda, &m_id);
        let state = self.mandates.entry(m_id).or_insert(MandateState {
            discriminator: DISC_MANDATE,
            vault: self.vault_pda.to_bytes(),
            mandate_id: m_id,
            spent: 0,
            call_count: 0,
            revoked: false,
            bump,
        });
        state.revoked = true;
        Ok(())
    }

    fn set_log_key(&mut self, caller: Pubkey, log_id: &str, key: [u8; 32]) -> Result<(), ArkheGuardError> {
        if caller.to_bytes() != self.vault_config.owner {
            return Err(ArkheGuardError::OnlyOwner);
        }
        let hash = log_id_hash(log_id);
        let (_pda, bump) = derive_log_key_pda(&self.program_id, &self.vault_pda, log_id);
        let state = LogKeyState {
            discriminator: DISC_LOG_KEY,
            vault: self.vault_pda.to_bytes(),
            log_id_hash: hash,
            key,
            bump,
        };
        let mut buf = vec![0u8; LogKeyState::LEN];
        state.serialize(&mut buf.as_mut_slice()).unwrap();
        assert_eq!(LogKeyState::unpack(&buf).unwrap(), state);
        self.log_keys.insert(hash, state);
        Ok(())
    }

    fn anchor_checkpoint(
        &mut self,
        ed25519_ix: &Instruction,
        checkpoint: Checkpoint,
    ) -> Result<(), ArkheGuardError> {
        validate_checkpoint(&checkpoint, None)?;
        let hash = log_id_hash(&checkpoint.log_id);
        let log_key = self
            .log_keys
            .get(&hash)
            .ok_or(ArkheGuardError::InvalidPda)?;
        let payload = checkpoint_payload(&checkpoint);
        verify_runtime_and_program_ed25519(
            ed25519_ix,
            &log_key.key,
            &payload,
            ArkheGuardError::CheckpointSignatureMismatch,
        )?;
        let prev = self.checkpoints.get(&hash).map(|s| &s.checkpoint);
        validate_checkpoint(&checkpoint, prev)?;
        let (_pda, bump) = derive_checkpoint_pda(&self.program_id, &self.vault_pda, &checkpoint.log_id);
        let state = CheckpointState {
            discriminator: DISC_CHECKPOINT,
            vault: self.vault_pda.to_bytes(),
            log_id_hash: hash,
            checkpoint,
            bump,
        };
        let mut buf = vec![0u8; CheckpointState::MAX_LEN];
        state.serialize(&mut buf.as_mut_slice()).unwrap();
        assert_eq!(CheckpointState::unpack(&buf).unwrap(), state);
        self.checkpoints.insert(hash, state);
        Ok(())
    }
}

#[test]
fn valid_usdc_mandate_executes_up_to_budget_then_stops() {
    let owner_sk = key_from_byte(0x11);
    let owner = Pubkey::new_from_array([0x10; 32]);
    let agent = Pubkey::new_from_array([0x20; 32]);
    let api_a = Pubkey::new_from_array([0x30; 32]);
    let api_b = Pubkey::new_from_array([0x31; 32]);

    let mut vault = LocalVaultHarness::new(owner, owner_sk.verifying_key().to_bytes());
    vault.spl_balances.insert(test_usdc_mint(), 10_000_000);

    let mandate = sample_usdc_mandate(vault.vault_pda, agent, api_a, api_b);
    let ix = make_ed25519_ix(&owner_sk, &mandate_payload(&mandate));
    let asset = AssetKind::Spl { mint: test_usdc_mint() };

    assert_eq!(
        vault.execute(agent, &ix, &mandate, asset, api_a.to_bytes(), 2_000_000, 1_760_001_000),
        Ok(2_000_000)
    );
    assert_eq!(
        vault.execute(agent, &ix, &mandate, asset, api_b.to_bytes(), 2_000_000, 1_760_002_000),
        Ok(4_000_000)
    );
    // 1.50 USDC would exceed 5.00 USDC total budget
    assert_eq!(
        vault.execute(agent, &ix, &mandate, asset, api_a.to_bytes(), 1_500_000, 1_760_003_000),
        Err(ArkheGuardError::BudgetExhausted)
    );
    // Exact remaining 1.00 USDC succeeds
    assert_eq!(
        vault.execute(agent, &ix, &mandate, asset, api_a.to_bytes(), 1_000_000, 1_760_004_000),
        Ok(5_000_000)
    );
    assert_eq!(vault.spl_balances[&test_usdc_mint()], 5_000_000);
}

#[test]
fn prompt_injection_receiver_and_tampered_mandate_are_refused() {
    let owner_sk = key_from_byte(0x11);
    let attacker_sk = key_from_byte(0x99);
    let owner = Pubkey::new_from_array([0x10; 32]);
    let agent = Pubkey::new_from_array([0x20; 32]);
    let api_a = Pubkey::new_from_array([0x30; 32]);
    let attacker = Pubkey::new_from_array([0xEE; 32]);

    let mut vault = LocalVaultHarness::new(owner, owner_sk.verifying_key().to_bytes());
    vault.spl_balances.insert(test_usdc_mint(), 10_000_000);

    let mandate = sample_usdc_mandate(vault.vault_pda, agent, api_a, api_a);
    let valid_ix = make_ed25519_ix(&owner_sk, &mandate_payload(&mandate));
    let asset = AssetKind::Spl { mint: test_usdc_mint() };

    // 1. Prompt-injected receiver not in allowlist
    assert_eq!(
        vault.execute(agent, &valid_ix, &mandate, asset, attacker.to_bytes(), 500_000, 1_760_001_000),
        Err(ArkheGuardError::ReceiverNotAllowed)
    );

    // 2. Agent attempts to widen allowlist reusing owner's old signature -> signature mismatch
    let mut widened = mandate.clone();
    widened.allowed_receivers.push(attacker.to_bytes());
    assert_ne!(mandate_id(&mandate), mandate_id(&widened));
    assert_eq!(
        vault.execute(agent, &valid_ix, &widened, asset, attacker.to_bytes(), 500_000, 1_760_001_000),
        Err(ArkheGuardError::MandateSignatureMismatch)
    );

    // 3. Attacker signs widened mandate with attacker's key -> rejected against owner_key
    let forged_ix = make_ed25519_ix(&attacker_sk, &mandate_payload(&widened));
    assert_eq!(
        vault.execute(agent, &forged_ix, &widened, asset, attacker.to_bytes(), 500_000, 1_760_001_000),
        Err(ArkheGuardError::MandateSignatureMismatch)
    );
}

#[test]
fn mandate_time_window_per_call_asset_caller_and_revocation_enforced() {
    let owner_sk = key_from_byte(0x11);
    let owner = Pubkey::new_from_array([0x10; 32]);
    let agent = Pubkey::new_from_array([0x20; 32]);
    let other_agent = Pubkey::new_from_array([0x21; 32]);
    let api_a = Pubkey::new_from_array([0x30; 32]);

    let mut vault = LocalVaultHarness::new(owner, owner_sk.verifying_key().to_bytes());
    vault.sol_balance = 5_000_000;
    vault.spl_balances.insert(test_usdc_mint(), 10_000_000);

    let mandate = sample_usdc_mandate(vault.vault_pda, agent, api_a, api_a);
    let ix = make_ed25519_ix(&owner_sk, &mandate_payload(&mandate));
    let usdc = AssetKind::Spl { mint: test_usdc_mint() };
    let wrong_mint = AssetKind::Spl { mint: [0x99; 32] };

    // Wrong caller
    assert_eq!(
        vault.execute(other_agent, &ix, &mandate, usdc, api_a.to_bytes(), 100, 1_760_001_000),
        Err(ArkheGuardError::CallerNotMandatedAgent)
    );
    // Asset mismatch (SOL vs USDC, wrong mint)
    assert_eq!(
        vault.execute(agent, &ix, &mandate, AssetKind::Sol, api_a.to_bytes(), 100, 1_760_001_000),
        Err(ArkheGuardError::AssetMismatch)
    );
    assert_eq!(
        vault.execute(agent, &ix, &mandate, wrong_mint, api_a.to_bytes(), 100, 1_760_001_000),
        Err(ArkheGuardError::AssetMismatch)
    );
    // Before not_before_unix and at expires_at_unix
    assert_eq!(
        vault.execute(agent, &ix, &mandate, usdc, api_a.to_bytes(), 100, 1_759_999_999),
        Err(ArkheGuardError::MandateNotActive)
    );
    assert_eq!(
        vault.execute(agent, &ix, &mandate, usdc, api_a.to_bytes(), 100, 1_760_086_400),
        Err(ArkheGuardError::MandateNotActive)
    );
    // Zero amount and over per-call cap
    assert_eq!(
        vault.execute(agent, &ix, &mandate, usdc, api_a.to_bytes(), 0, 1_760_001_000),
        Err(ArkheGuardError::AmountExceedsPerCall)
    );
    assert_eq!(
        vault.execute(agent, &ix, &mandate, usdc, api_a.to_bytes(), 2_000_001, 1_760_001_000),
        Err(ArkheGuardError::AmountExceedsPerCall)
    );
    // Non-owner cannot revoke
    assert_eq!(vault.revoke(agent, mandate_id(&mandate)), Err(ArkheGuardError::OnlyOwner));
    // Owner kill switch revokes immediately
    assert_eq!(vault.revoke(owner, mandate_id(&mandate)), Ok(()));
    assert_eq!(
        vault.execute(agent, &ix, &mandate, usdc, api_a.to_bytes(), 100, 1_760_001_000),
        Err(ArkheGuardError::MandateRevoked)
    );
}

#[test]
fn mandate_receiver_list_bounds_and_overflow_rejected() {
    let vault = [0x01; 32];
    let agent = [0x02; 32];
    let r = [0x03; 32];
    let mut m = SolanaMandate {
        profile: MANDATE_PROFILE.to_string(),
        vault,
        agent,
        asset: AssetKind::Sol,
        allowed_receivers: vec![],
        max_total: u64::MAX,
        max_per_call: u64::MAX,
        not_before_unix: 0,
        expires_at_unix: 100,
        nonce: 0,
        policy_id: "sol-test".to_string(),
    };
    assert_eq!(
        check_mandate_execution(&m, &vault, &agent, AssetKind::Sol, &r, 1, 10, 0, false),
        Err(ArkheGuardError::MandateReceiverListInvalid)
    );
    m.allowed_receivers = (0..=MAX_RECEIVERS as u8).map(|i| [i; 32]).collect();
    assert_eq!(
        check_mandate_execution(&m, &vault, &agent, AssetKind::Sol, &[0; 32], 1, 10, 0, false),
        Err(ArkheGuardError::MandateReceiverListInvalid)
    );
    m.allowed_receivers = vec![r];
    assert_eq!(
        check_mandate_execution(&m, &vault, &agent, AssetKind::Sol, &r, 10, 10, u64::MAX - 5, false),
        Err(ArkheGuardError::BudgetOverflow)
    );
}

#[test]
fn ed25519_precompile_parser_rejects_spoofing_and_indirection() {
    let sk = key_from_byte(0x42);
    let pk = sk.verifying_key().to_bytes();
    let msg = b"AKG:SOLANA:MANDATE:v1\0payload";
    let valid_ix = make_ed25519_ix(&sk, msg);

    assert!(verify_ed25519_precompile_ix(
        &valid_ix,
        &pk,
        msg,
        ArkheGuardError::MandateSignatureMismatch
    )
    .is_ok());

    // Wrong program ID
    let mut wrong_prog = valid_ix.clone();
    wrong_prog.program_id = test_program_id();
    assert_eq!(
        verify_ed25519_precompile_ix(&wrong_prog, &pk, msg, ArkheGuardError::MandateSignatureMismatch),
        Err(ArkheGuardError::InvalidEd25519Instruction)
    );

    // Non-empty accounts
    let mut with_accounts = valid_ix.clone();
    with_accounts.accounts.push(AccountMeta::new_readonly(test_program_id(), false));
    assert_eq!(
        verify_ed25519_precompile_ix(&with_accounts, &pk, msg, ArkheGuardError::MandateSignatureMismatch),
        Err(ArkheGuardError::InvalidEd25519Instruction)
    );

    // Cross-instruction message offset (ix_index = 0 instead of 0xFFFF) rejected!
    let mut cross_ix = valid_ix.clone();
    cross_ix.data[14] = 0;
    cross_ix.data[15] = 0;
    assert_eq!(
        parse_ed25519_inline(&cross_ix.data),
        Err(ArkheGuardError::InvalidEd25519Instruction)
    );

    // Multiple signatures rejected
    let mut multi_sig = valid_ix.clone();
    multi_sig.data[0] = 2;
    assert_eq!(
        parse_ed25519_inline(&multi_sig.data),
        Err(ArkheGuardError::InvalidEd25519Instruction)
    );

    // Non-zero padding rejected
    let mut bad_pad = valid_ix.clone();
    bad_pad.data[1] = 1;
    assert_eq!(
        parse_ed25519_inline(&bad_pad.data),
        Err(ArkheGuardError::InvalidEd25519Instruction)
    );

    // Flipped signature byte fails cryptographic verification
    let mut flipped_sig = valid_ix.clone();
    flipped_sig.data[16 + 32] ^= 0x01;
    assert_eq!(
        verify_runtime_and_program_ed25519(
            &flipped_sig,
            &pk,
            msg,
            ArkheGuardError::MandateSignatureMismatch
        ),
        Err(ArkheGuardError::MandateSignatureMismatch)
    );
}

#[test]
fn spl_transfer_checked_supports_token_and_token_2022_and_rejects_fake_program() {
    let src = Pubkey::new_from_array([1; 32]);
    let mint = Pubkey::new_from_array([2; 32]);
    let dst = Pubkey::new_from_array([3; 32]);
    let auth = Pubkey::new_from_array([4; 32]);

    let ix = build_spl_transfer_checked_ix(&SPL_TOKEN_PROGRAM_ID, &src, &mint, &dst, &auth, 1_500_000, 6)
        .expect("spl token ix");
    assert_eq!(ix.program_id, SPL_TOKEN_PROGRAM_ID);
    assert_eq!(ix.accounts.len(), 4);
    assert!(ix.accounts[3].is_signer);
    assert_eq!(ix.data[0], 12);
    assert_eq!(u64::from_le_bytes(ix.data[1..9].try_into().unwrap()), 1_500_000);
    assert_eq!(ix.data[9], 6);

    assert!(build_spl_transfer_checked_ix(
        &SPL_TOKEN_2022_PROGRAM_ID,
        &src,
        &mint,
        &dst,
        &auth,
        500,
        6
    )
    .is_ok());

    assert_eq!(
        build_spl_transfer_checked_ix(&test_program_id(), &src, &mint, &dst, &auth, 500, 6),
        Err(ArkheGuardError::InvalidTokenProgram)
    );
}

#[test]
fn checkpoints_require_registered_log_key_and_strict_monotonicity() {
    let owner_sk = key_from_byte(0x11);
    let log_sk = key_from_byte(0x55);
    let wrong_sk = key_from_byte(0x66);
    let owner = Pubkey::new_from_array([0x10; 32]);

    let mut vault = LocalVaultHarness::new(owner, owner_sk.verifying_key().to_bytes());
    let log_id = "arkhe-guard-solana-x402";
    vault
        .set_log_key(owner, log_id, log_sk.verifying_key().to_bytes())
        .expect("set log key");

    let c1 = sample_checkpoint(log_id, 'a', 3, "2026-11-23T12:00:00Z");
    let ix1 = make_ed25519_ix(&log_sk, &checkpoint_payload(&c1));
    assert_eq!(vault.anchor_checkpoint(&ix1, c1.clone()), Ok(()));

    // Same leaf count rejected
    let c_same_count = sample_checkpoint(log_id, 'b', 3, "2026-11-23T12:01:00Z");
    let ix_sc = make_ed25519_ix(&log_sk, &checkpoint_payload(&c_same_count));
    assert_eq!(
        vault.anchor_checkpoint(&ix_sc, c_same_count),
        Err(ArkheGuardError::CheckpointDoesNotAdvanceCount)
    );

    // Reused timestamp rejected
    let c_same_time = sample_checkpoint(log_id, 'b', 4, "2026-11-23T12:00:00Z");
    let ix_st = make_ed25519_ix(&log_sk, &checkpoint_payload(&c_same_time));
    assert_eq!(
        vault.anchor_checkpoint(&ix_st, c_same_time),
        Err(ArkheGuardError::CheckpointDoesNotAdvanceTime)
    );

    // Wrong signer rejected
    let c2 = sample_checkpoint(log_id, 'c', 5, "2026-11-23T12:05:00Z");
    let ix_wrong = make_ed25519_ix(&wrong_sk, &checkpoint_payload(&c2));
    assert_eq!(
        vault.anchor_checkpoint(&ix_wrong, c2.clone()),
        Err(ArkheGuardError::CheckpointSignatureMismatch)
    );

    // Strictly extending checkpoint succeeds
    let ix2 = make_ed25519_ix(&log_sk, &checkpoint_payload(&c2));
    assert_eq!(vault.anchor_checkpoint(&ix2, c2), Ok(()));
}

#[test]
fn guard_instruction_borsh_roundtrip() {
    let vault = Pubkey::new_from_array([0x0A; 32]);
    let agent = Pubkey::new_from_array([0x0B; 32]);
    let r = Pubkey::new_from_array([0x0C; 32]);
    let mandate = sample_usdc_mandate(vault, agent, r, r);

    let ix = GuardInstruction::ExecuteSpl {
        mandate,
        receiver_token_account: r.to_bytes(),
        amount: 250_000,
        decimals: 6,
        payment_memo_hash: [0x77; 32],
    };
    let encoded = borsh::to_vec(&ix).expect("borsh encode");
    let decoded = GuardInstruction::try_from_slice(&encoded).expect("borsh decode");
    assert_eq!(decoded, ix);
}

#[test]
fn cross_language_golden_vectors_match_fixtures() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("fixtures");

    let mandate_path = root.join("mandate-vector.json");
    if mandate_path.exists() {
        let raw = std::fs::read_to_string(&mandate_path).expect("read mandate-vector.json");
        let v: serde_json::Value = serde_json::from_str(&raw).expect("parse json");

        let hex32 = |s: &str| -> [u8; 32] {
            hex::decode(s).unwrap().try_into().unwrap()
        };
        let asset = match v["mandate"]["asset"]["kind"].as_str().unwrap() {
            "sol" => AssetKind::Sol,
            "spl" => AssetKind::Spl {
                mint: hex32(v["mandate"]["asset"]["mint_hex"].as_str().unwrap()),
            },
            other => panic!("unexpected asset kind: {other}"),
        };
        let receivers: Vec<[u8; 32]> = v["mandate"]["allowed_receivers_hex"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| hex32(x.as_str().unwrap()))
            .collect();
        let mandate = SolanaMandate {
            profile: v["mandate"]["profile"].as_str().unwrap().to_string(),
            vault: hex32(v["mandate"]["vault_hex"].as_str().unwrap()),
            agent: hex32(v["mandate"]["agent_hex"].as_str().unwrap()),
            asset,
            allowed_receivers: receivers,
            max_total: v["mandate"]["max_total"].as_u64().unwrap(),
            max_per_call: v["mandate"]["max_per_call"].as_u64().unwrap(),
            not_before_unix: v["mandate"]["not_before_unix"].as_i64().unwrap(),
            expires_at_unix: v["mandate"]["expires_at_unix"].as_i64().unwrap(),
            nonce: v["mandate"]["nonce"].as_u64().unwrap(),
            policy_id: v["mandate"]["policy_id"].as_str().unwrap().to_string(),
        };

        let payload = mandate_payload(&mandate);
        let id = mandate_id(&mandate);
        assert_eq!(hex::encode(&payload), v["payload_hex"].as_str().unwrap());
        assert_eq!(hex::encode(id), v["mandate_id_hex"].as_str().unwrap());

        let owner_sk = SigningKey::from_bytes(&hex32(v["owner_seed_hex"].as_str().unwrap()));
        let sig = owner_sk.sign(&payload).to_bytes();
        assert_eq!(hex::encode(owner_sk.verifying_key().to_bytes()), v["owner_pubkey_hex"].as_str().unwrap());
        assert_eq!(hex::encode(sig), v["signature_hex"].as_str().unwrap());

        let ed_ix_data = build_ed25519_instruction_data(
            &owner_sk.verifying_key().to_bytes(),
            &sig,
            &payload,
        )
        .unwrap();
        assert_eq!(
            hex::encode(&ed_ix_data),
            v["ed25519_ix_data_hex"].as_str().unwrap()
        );
    }

    let ckp_path = root.join("checkpoint-vector.json");
    if ckp_path.exists() {
        let raw = std::fs::read_to_string(&ckp_path).expect("read checkpoint-vector.json");
        let v: serde_json::Value = serde_json::from_str(&raw).expect("parse json");

        let checkpoint = Checkpoint {
            profile: v["checkpoint"]["profile"].as_str().unwrap().to_string(),
            log_id: v["checkpoint"]["log_id"].as_str().unwrap().to_string(),
            mmr_profile_digest: v["checkpoint"]["mmr_profile_digest"]
                .as_str()
                .unwrap()
                .to_string(),
            root_hex: v["checkpoint"]["root_hex"].as_str().unwrap().to_string(),
            leaf_count: v["checkpoint"]["leaf_count"].as_u64().unwrap() as u32,
            issued_at: v["checkpoint"]["issued_at"].as_str().unwrap().to_string(),
        };
        validate_checkpoint(&checkpoint, None).expect("valid checkpoint vector");
        let payload = checkpoint_payload(&checkpoint);
        assert_eq!(hex::encode(&payload), v["payload_hex"].as_str().unwrap());

        let log_seed: [u8; 32] = hex::decode(v["log_seed_hex"].as_str().unwrap())
            .unwrap()
            .try_into()
            .unwrap();
        let log_sk = SigningKey::from_bytes(&log_seed);
        let sig = log_sk.sign(&payload).to_bytes();
        assert_eq!(hex::encode(log_sk.verifying_key().to_bytes()), v["log_pubkey_hex"].as_str().unwrap());
        assert_eq!(hex::encode(sig), v["signature_hex"].as_str().unwrap());
    }
}
