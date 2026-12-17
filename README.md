# Portage

Portage moves all of a borrower's collateral and one debt asset from Blend TestnetV2 to TestnetV2.1 on Stellar. A borrower can compare rates or exit a pool that still permits repayment and withdrawal. The destination advances the repayment amount, so the borrower needs no spare debt tokens.

**One migration transaction after one approval** for the XLM/USDC example. The approval and migration are signed separately. Repayment, withdrawal, new borrowing and resupply either all settle together or all roll back.

## How to run

Install Node.js 22.12 or newer, pnpm 12.16.1 and Stellar CLI 30.0.1. The demo was tested with Node 24. From a fresh clone run

```sh
pnpm i && pnpm demo
```

No key or environment variable is needed. The demo creates a fresh Stellar CLI identity in your local key store, funds it with Friendbot, opens a USDC trustline, supplies 2,000 XLM and borrows 10 USDC. It prints the plan, approves XLM, submits the migration and checks the resulting positions. It exits nonzero if the source has any position left, the destination differs from the Blend events or return value, or the receiver retains USDC.

A successful run ends with

```text
PASS source empty, destination matches Blend events, receiver empty
```

The demo uses the committed deployment. If its instance is missing or archived, it builds and deploys a replacement with the fresh identity. That path requires the Rust toolchain below and updates the local deployment file. Both Blend pools and their oracle must still exist on testnet.

### Use an existing position

Set `IDENTITY` to the Stellar CLI alias that owns a TestnetV2 position. The first command only reads state and can also take any funded public G-address.

```sh
FROM=$(node -p "require('./deployments/testnet.json').source")
TO=$(node -p "require('./deployments/testnet.json').dest")
pnpm portage plan --from "$FROM" --to "$TO" --user "$(stellar keys address "$IDENTITY")"
```

Review the current borrow APRs, estimated health factors, asset amounts and required approvals. Add any listed classic asset trustlines before migrating. To sign and submit, run

```sh
pnpm portage migrate --from "$FROM" --to "$TO" --source "$IDENTITY"
```

For a disposable testnet secret, export `PORTAGE_SECRET` into the process environment and use `--source env`. See [.env.example](.env.example). The CLI does not automatically load files. Keep secret keys out of command arguments, source control and logs.

## How it works

The CLI converts b-token shares to underlying collateral with floor rounding and d-token shares to debt with ceiling rounding. It computes each reserve's current borrow APR from utilization, its three interest slopes and the rate modifier. The health estimate divides oracle-priced collateral adjusted by collateral factors by debt adjusted by liability factors. Projected health includes existing destination positions and the buffered loan.

The borrower approves the destination for the planned amount of each collateral asset where allowance is insufficient. Each approval expires after 1,000 ledgers. The migration has this call and authorization tree.

```text
Borrower signs TestnetV2.1.flash_loan
├── Book the new debt and SupplyCollateral requests, then check health
├── Transfer the borrowed tokens to Portage
├── Portage.exec_op                         borrower auth
│   ├── Read TestnetV2 positions and reserves
│   ├── Approve TestnetV2 to pull repayment from Portage
│   ├── TestnetV2.submit_with_allowance     borrower + Portage auth
│   │   ├── Repay the single debt from Portage
│   │   └── Withdraw all collateral to the borrower
│   ├── Return excess debt tokens to the borrower
│   └── Emit Migrated
└── Pull approved collateral from the borrower into TestnetV2.1
```

The destination loan remains the borrower's new debt. The CLI adds 0.1% to cover interest between planning and execution. The unused amount returns to the wallet and remains part of the new loan. Any collateral interest earned after planning also stays in the wallet because the destination deposits the planned amount.

Soroban authorizes the exact nested request arguments. The first implementation used the current collateral balance plus one base unit, which changed between simulation and execution and caused a [failed authorization](https://stellar.expert/explorer/testnet/tx/46e6968f38654ec9bd00b85a77550c9d1610a4bdda879ce73372a08ad223ef6a). The deployed receiver multiplies shares by the next whole exchange rate and checks the result for overflow. Blend caps withdrawals at the user's balance. If the rate crosses that whole-number boundary before inclusion, rerun the plan and migration.

## Testnet evidence

| Contract | Address |
|---|---|
| Portage | `CA7YTCXKAXSJKL6LZFNH3R35EONDH2PO2PJXYCP42OIQM2YSZ52MII6E` |
| Blend TestnetV2 | `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` |
| Blend TestnetV2.1 | `CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q` |
| Blend mock oracle | `CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI` |
| XLM | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| USDC | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` |

The current receiver was deployed in two transactions, [upload](https://stellar.expert/explorer/testnet/tx/5da6ff62fa111a527527d3e95932acd59c6d2d7d29206df4aa517ff83eef33a1) and [deploy](https://stellar.expert/explorer/testnet/tx/fd7b34a8cda3d24293760e29841ed445af0ef3d669b21ecd5f47b9e73fd786da).

| Run | Funding and setup | Approval | Migration | Ledger |
|---|---|---|---|---|
| CLI | [friendbot](https://stellar.expert/explorer/testnet/tx/fd972aca2b75e32f2265beaed887db51b9ae7617687f4875113954922c5e3007), [trustline](https://stellar.expert/explorer/testnet/tx/44f7f3f32cc24d15a03d252f32f663f8a7efbe37d3bd3c651b0c16aed3f6a3c4), [open](https://stellar.expert/explorer/testnet/tx/66e2862decd3cf26feea9832d69d49a7933598f4d7eeda14e6ee06206203ae75) | [approve](https://stellar.expert/explorer/testnet/tx/1991e3fd39c364ed2f6ac45b6bea54fdeb9c7c59d964a9c9abdc400a59236633) | [migrate](https://stellar.expert/explorer/testnet/tx/71da4b95abd648bb710994d953cc10f796876a48d94e33b536ea7d445c4500ba) | 6299767 |
| Clean clone | [friendbot](https://stellar.expert/explorer/testnet/tx/c81a4911ff1fae4cd464513568a0fc79cd2353793be343c6207a6d628c203369), [trustline](https://stellar.expert/explorer/testnet/tx/e43f39392d9e4e23ae731b951bc787a0d571cbdc1c00370229aec7a0dcef67d5), [open](https://stellar.expert/explorer/testnet/tx/b6b1dcc3644016abda28c3095a2dc8fd95dea54c12c108271c2bfff8c80530c4) | [approve](https://stellar.expert/explorer/testnet/tx/ab9b3691d73af9a05d2f44b61c0c2054b8768e7ef867aef273e9fb5cba34e17a) | [migrate](https://stellar.expert/explorer/testnet/tx/62f1a1119715eb080ca2ddcad23fd43ba6c167c323b6c2097d26cc5544dc2d7e) | 6299793 |

The clean clone finished with no source positions, 15,349,265,827 XLM collateral shares and 97,569,424 USDC debt shares at the destination, and zero USDC in Portage. [Deployment records](deployments/testnet.json) include both public accounts, all transaction hashes and the superseded deployment.

## What is mocked / limits

- **Stellar testnet only. Unaudited.** The live demo uses real Blend contracts and Blend's own mock price oracle. Prices and rates are test data. Pool status, liquidity, trustlines, reserve limits and testnet resets can prevent a move.
- The receiver has one immutable source pool, no admin and no upgrade function. The CLI supports the route above. Only one debt asset is supported. Ordinary non-collateral supplies stay in the source pool. Multiple collateral assets can require separate approvals.
- Only the migration is atomic. A successful approval can remain valid if the migration fails. The borrower still needs XLM for fees and account reserves. The receiver is public and sweeps its entire debt-token balance. Never send it funds for safekeeping.
- The Rust tests use a mock pool and Soroban's test token. TypeScript tests replay a [decoded testnet RPC snapshot](test/fixtures/testnet.json) with bigint values encoded as decimal strings ending in `n`. CI never submits a live transaction.

## Build and test

Use Rust stable (tested with 1.100), the `wasm32v1-none` target and Stellar CLI 30.0.1. The contract pins Soroban SDK 30.0.0. The CLI pins Stellar SDK 17.4.0.

```sh
rustup target add wasm32v1-none
cargo test --locked
stellar contract build
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
```

To redeploy, run `./scripts/deploy.sh "$IDENTITY"` with a funded testnet alias. This rebuilds the Wasm and rewrites [deployments/testnet.json](deployments/testnet.json).

[MIT license](LICENSE)
