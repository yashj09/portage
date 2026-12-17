# Working on Portage

Use Stellar testnet only. Use disposable Friendbot accounts. Keep keys, seed phrases, logs and local environment files out of Git.

## Run

Use Node 22.12 or later (tested on Node 24), pnpm 12.16.1 and Stellar CLI 30.0.1. For the live testnet demo run the following from the repository root.

```sh
pnpm i && pnpm demo
```

This generates and funds a new Stellar CLI identity, sets up a USDC trustline, opens a position, prints the plan and migrates it. The final check compares on-chain shares against the transaction events and return value. The demo redeploys if the receiver is missing or archived.

To inspect or migrate an existing testnet position, set IDENTITY to its Stellar CLI alias.

```sh
FROM=$(node -p "require('./deployments/testnet.json').source")
TO=$(node -p "require('./deployments/testnet.json').dest")
pnpm portage plan --from "$FROM" --to "$TO" --user "$(stellar keys address "$IDENTITY")"
pnpm portage migrate --from "$FROM" --to "$TO" --source "$IDENTITY"
```

The second command signs transactions. An exported PORTAGE_SECRET with --source env also works.

## Verify

```sh
cargo test --locked
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
```

Use stable Rust 1.100 with wasm32v1-none for a release build or deployment. On Homebrew with rustup, put /opt/homebrew/opt/rustup/bin first on PATH.

```sh
rustup target add wasm32v1-none
stellar contract build
./scripts/deploy.sh "$IDENTITY"
```

Deployment rewrites deployments/testnet.json. Check contract and transaction IDs before committing a deployment. Preserve Rust test snapshots and keep Plan tests offline with public RPC fixtures. Keep the nested withdrawal request stable across adjacent ledgers because the user authorizes its arguments during simulation.
