import { Contract, scValToNative, xdr } from "@stellar/stellar-sdk";
import { buildPlan, UNIT, type Plan, type Positions } from "./plan.ts";
import { positions, snapshot } from "./state.ts";
import { address, i128, network, read, request, send, server, struct, u32, type Signer } from "./stellar.ts";

function decimal(value: bigint) {
  return `${value / UNIT}.${String(value % UNIT).padStart(7, "0")}`;
}

function assetName(asset: string) {
  if (asset === network.xlm) return "XLM";
  if (asset === network.usdc) return "USDC";
  return asset;
}

export function printPlan(plan: Plan) {
  console.log(`User ${plan.user}\nFrom ${plan.source}\nTo   ${plan.dest}`);
  console.log(`Debt ${decimal(plan.debtAmount)} ${assetName(plan.debtAsset)} | flash ${decimal(plan.flashAmount)}`);
  for (const c of plan.collateral) console.log(`Collateral ${decimal(c.amount)} ${assetName(c.asset)}`);
  console.log(`Borrow APR ${decimal(plan.rates.source * 100n)}% → ${decimal(plan.rates.dest * 100n)}%`);
  console.log(`Health ${decimal(plan.health.before)} → ${decimal(plan.health.after)} (estimate)`);
  console.log("Approvals needed", plan.needsApprove.map(assetName).join(", ") || "none");
  console.log("Trustlines needed", plan.needsTrustline.map(assetName).join(", ") || "none");
}

function printPositions(stage: string, source: Positions, dest: Positions) {
  const json = JSON.stringify({ source, dest }, (_, v) => typeof v === "bigint" ? v.toString() : v);
  console.log(`${stage} (shares) ${json}`);
}

export async function migrate(who: Signer, from: string, to: string, receiver = network.receiver) {
  const state = await snapshot(who.user, from, to);
  const plan = buildPlan(state);
  printPlan(plan);
  printPositions("Before", state.source.positions, state.dest.positions);
  if (plan.needsTrustline.length) throw Error("Add the listed trustlines before migrating");
  if (plan.health.after < 10_000_100n) throw Error("Destination health below Blend minimum");
  const user = address(who.user);
  for (const { asset, amount } of plan.collateral) {
    if (!plan.needsApprove.includes(asset)) continue;
    const expires = (await server.getLatestLedger()).sequence + 1000;
    await send(who, `approve ${assetName(asset)}`, new Contract(asset).call(
      "approve", user, address(to), i128(amount), u32(expires)));
  }
  const loan = struct({
    contract: address(receiver), asset: address(plan.debtAsset), amount: i128(plan.flashAmount),
  });
  const requests = xdr.ScVal.scvVec(plan.collateral.map(c => request(2, c.asset, c.amount)));
  const result = await send(who, "migrate", new Contract(to).call("flash_loan", user, loan, requests));
  const [source, dest, balance] = await Promise.all([
    positions(who.user, from), positions(who.user, to),
    read<bigint>(who.user, plan.debtAsset, "balance", address(receiver)),
  ]);
  printPositions("After", source, dest);
  console.log(`Receiver balance ${decimal(balance)} ${assetName(plan.debtAsset)}`);
  const returned = result.returnValue ? scValToNative(result.returnValue) as Positions : undefined;
  return { plan, source, dest, balance, returned, result };
}
