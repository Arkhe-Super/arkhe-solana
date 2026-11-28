#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
echo "solana: $(solana --version)"
echo "cargo-build-sbf: $(cargo-build-sbf --version)"

SRC="/mnt/d/arkhe/solana/arkhe-guard-solana"
WORK="/tmp/arkhe-guard-sbf"
rm -rf "$WORK"
mkdir -p "$WORK"
cp "$SRC/Cargo.toml" "$SRC/Cargo.lock" "$WORK/"
cp -r "$SRC/programs" "$WORK/"

cd "$WORK/programs/arkhe-guard-vault"
cargo-build-sbf --sbf-out-dir "$WORK/deploy"

mkdir -p "$SRC/target/deploy"
cp "$WORK/deploy/arkhe_guard_vault.so" "$SRC/target/deploy/arkhe_guard_vault.so"
if [ -f "$WORK/deploy/arkhe_guard_vault-keypair.json" ]; then
  cp "$WORK/deploy/arkhe_guard_vault-keypair.json" "$SRC/target/deploy/arkhe_guard_vault-keypair.json"
fi
ls -lh "$SRC/target/deploy/arkhe_guard_vault.so"
sha256sum "$SRC/target/deploy/arkhe_guard_vault.so"
