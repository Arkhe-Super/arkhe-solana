use borsh::{BorshDeserialize, BorshSerialize};

use crate::checkpoint::Checkpoint;
use crate::mandate::SolanaMandate;

/// Instructions accepted by `arkhe-guard-vault`.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub enum GuardInstruction {
    /// Initializes `VaultConfig` PDA (`[b"vault", owner]`) and reserves `vault_sol` PDA (`[b"vault_sol", vault]`).
    /// Accounts:
    /// 0. `[signer, writable]` owner (payer)
    /// 1. `[writable]` vault_pda
    /// 2. `[writable]` vault_sol_pda
    /// 3. `[]` system_program
    InitVault { owner_key: [u8; 32] },

    /// Executes a SOL transfer from `vault_sol_pda` to `receiver` bounded by `mandate`.
    /// Requires a preceding inline Ed25519 precompile instruction signed by `vault.owner_key`
    /// over `mandate_payload(&mandate)`.
    /// Accounts:
    /// 0. `[signer, writable]` agent (payer for MandateState init on first use)
    /// 1. `[]` vault_pda
    /// 2. `[writable]` vault_sol_pda
    /// 3. `[writable]` mandate_state_pda (`[b"mandate", vault, mandate_id]`)
    /// 4. `[writable]` receiver
    /// 5. `[]` sysvar_instructions
    /// 6. `[]` system_program
    ExecuteSol {
        mandate: SolanaMandate,
        receiver: [u8; 32],
        amount: u64,
        /// SHA-256 commitment to the x402 payment challenge / invoice (logged, never interpreted as authority).
        payment_memo_hash: [u8; 32],
    },

    /// Executes an SPL Token or Token-2022 `TransferChecked` from `vault_token_account`
    /// (owned by `vault_pda`) to `receiver_token_account` (e.g. USDC for x402).
    /// Requires a preceding inline Ed25519 precompile instruction signed by `vault.owner_key`.
    /// Accounts:
    /// 0. `[signer, writable]` agent (payer for MandateState init on first use)
    /// 1. `[]` vault_pda (token authority PDA)
    /// 2. `[writable]` vault_token_account
    /// 3. `[]` mint
    /// 4. `[writable]` receiver_token_account
    /// 5. `[writable]` mandate_state_pda
    /// 6. `[]` token_program (SPL Token or Token-2022)
    /// 7. `[]` sysvar_instructions
    /// 8. `[]` system_program
    ExecuteSpl {
        mandate: SolanaMandate,
        receiver_token_account: [u8; 32],
        amount: u64,
        decimals: u8,
        payment_memo_hash: [u8; 32],
    },

    /// Owner kill switch: marks `mandate_id` as permanently revoked on `mandate_state_pda`.
    /// Accounts:
    /// 0. `[signer, writable]` owner
    /// 1. `[]` vault_pda
    /// 2. `[writable]` mandate_state_pda
    /// 3. `[]` system_program
    RevokeMandate { mandate_id: [u8; 32] },

    /// Owner registers or rotates the Ed25519 signing key for an evidence log ID.
    /// Accounts:
    /// 0. `[signer, writable]` owner
    /// 1. `[]` vault_pda
    /// 2. `[writable]` log_key_pda (`[b"log_key", vault, sha256(log_id)]`)
    /// 3. `[]` system_program
    SetLogKey { log_id: String, key: [u8; 32] },

    /// Anchors an Ed25519-signed `arkhe-mmr-checkpoint@1` strictly extending the last checkpoint.
    /// Requires a preceding inline Ed25519 precompile instruction signed by `log_key.key`
    /// over `checkpoint_payload(&checkpoint)`.
    /// Accounts:
    /// 0. `[signer, writable]` payer
    /// 1. `[]` vault_pda
    /// 2. `[]` log_key_pda
    /// 3. `[writable]` checkpoint_pda (`[b"checkpoint", vault, sha256(log_id)]`)
    /// 4. `[]` sysvar_instructions
    /// 5. `[]` system_program
    AnchorCheckpoint { checkpoint: Checkpoint },
}
