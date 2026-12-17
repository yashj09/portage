#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
identity=${1:?Usage: scripts/deploy.sh STELLAR_TESTNET_IDENTITY}
source_pool=$(node -p "require('./deployments/testnet.json').source")
stellar contract build
log=$(mktemp)
trap 'rm -f "$log"' EXIT
receiver=$(stellar contract deploy --source "$identity" --network testnet \
  --wasm target/wasm32v1-none/release/portage.wasm -- --source_pool "$source_pool" \
  2> "$log") || { cat "$log" >&2; exit 1; }
cat "$log" >&2
node --input-type=module - "$receiver" "$log" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const [, , receiver, log] = process.argv;
const file = "deployments/testnet.json";
const config = JSON.parse(readFileSync(file));
const hashes = [...readFileSync(log, "utf8").matchAll(/Signing transaction: ([0-9a-f]{64})/g)].map(m => m[1]);
if (!/^C[A-Z2-7]{55}$/.test(receiver) || !hashes.length) throw Error("Check deployment log");
config.receiver = receiver;
config.transactions = { upload: hashes.at(-2), deploy: hashes.at(-1) };
delete config.user;
writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
console.log(receiver);
JS
