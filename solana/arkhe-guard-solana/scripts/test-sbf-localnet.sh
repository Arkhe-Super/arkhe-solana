#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
SO="/mnt/d/arkhe/solana/arkhe-guard-solana/target/deploy/arkhe_guard_vault.so"
LEDGER="/tmp/arkhe-guard-test-ledger"
KEYPAIR="/tmp/arkhe-guard-local-deployer.json"

rm -rf "$LEDGER" "$KEYPAIR"
solana-keygen new --no-bip39-passphrase -o "$KEYPAIR" --silent

solana-test-validator --ledger "$LEDGER" --reset --quiet --bind-address 127.0.0.1 >/tmp/arkhe-validator.log 2>&1 &
VAL_PID=$!
cleanup() {
  kill "$VAL_PID" 2>/dev/null || true
  wait "$VAL_PID" 2>/dev/null || true
}
trap cleanup EXIT

for i in $(seq 1 40); do
  if solana cluster-version --url http://127.0.0.1:8899 >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

solana airdrop 10 "$(solana-keygen pubkey "$KEYPAIR")" --url http://127.0.0.1:8899 >/dev/null
DEPLOY_OUT="$(solana program deploy "$SO" --url http://127.0.0.1:8899 --keypair "$KEYPAIR")"
echo "$DEPLOY_OUT"
PROGRAM_ID="$(echo "$DEPLOY_OUT" | awk '/Program Id:/ {print $3}')"
echo "Deployed Program ID on local Agave SBF validator: $PROGRAM_ID"

# Run the real Windows Node 24 RpcVaultExecutor against the live WSL SBF validator!
# WSL2 mirrored networking exposes 127.0.0.1:8899 directly to Windows Node OR run node if installed in WSL.
if command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ]; then
  node /mnt/d/arkhe/solana/arkhe-guard-solana/agent/src/run-devnet.ts "$PROGRAM_ID" "http://127.0.0.1:8899"
else
  /mnt/c/Program\ Files/nodejs/node.exe D:\\arkhe\\solana\\arkhe-guard-solana\\agent\\src\\run-devnet.ts "$PROGRAM_ID" "http://127.0.0.1:8899"
fi
