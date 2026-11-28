//! Arkhe Guard Solana Vault (`arkhe-guard-vault`).
//!
//! Enforces owner-signed Ed25519 spending mandates (SOL & SPL/Token-2022) on-chain via PDA vaults
//! and anchors strictly monotonic `arkhe-mmr-checkpoint@1` roots verifiable offline by Arkhe's
//! WASM / CLI / MCP verifier.

pub mod checkpoint;
pub mod ed25519;
pub mod error;
pub mod instruction;
pub mod mandate;
pub mod processor;
pub mod state;

#[cfg(not(feature = "no-entrypoint"))]
use processor::process_instruction;
#[cfg(not(feature = "no-entrypoint"))]
solana_program::entrypoint!(process_instruction);

#[cfg(test)]
mod tests;
