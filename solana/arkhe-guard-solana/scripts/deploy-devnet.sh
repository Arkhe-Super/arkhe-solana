#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
URL="${SOLANA_URL:-https://api.devnet.solana.com}"
SO="/mnt/d/arkhe/solana/arkhe-guard-solana/target/deploy/arkhe_guard_vault.so"
KEYPAIR="${SOLANA_KEYPAIR:-$HOME/.config/solana/id.json}"

mkdir -p "$(dirname "$KEYPAIR")"
if [ ! -f "$KEYPAIR" ]; then
  solana-keygen new --no-bip39-passphrase -o "$KEYPAIR" --silent
fi

ADDR="$(solana-keygen pubkey "$KEYPAIR")"
echo "Deployer address: $ADDR"
echo "Target cluster: $URL"

BAL="$(solana balance "$ADDR" --url "$URL" | awk '{print $1}')"
echo "Initial balance: $BAL SOL"

# 189 KB SBF program needs ~1.4 SOL rent-exempt reserve.
NEED_AIRDROP="$(awk -v b="$BAL" 'BEGIN { print (b < 1.8) ? 1 : 0 }')"
if [ "$NEED_AIRDROP" -eq 1 ]; then
  echo "Requesting Devnet airdrop..."
  solana airdrop 2 "$ADDR" --url "$URL" || solana airdrop 1 "$ADDR" --url "$URL" || true
  BAL="$(solana balance "$ADDR" --url "$URL" | awk '{print $1}')"
  echo "Balance after airdrop attempt: $BAL SOL"
fi

echo "Deploying $SO ..."
solana program deploy "$SO" --url "$URL" --keypair "$KEYPAIR"
