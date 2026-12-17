import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Contract, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { migrate } from "./migrate.ts";
import { openPosition } from "./open.ts";
import { network, server, signer } from "./stellar.ts";

async function activeReceiver(identity: string) {
  const state = await server.getLedgerEntries(new Contract(network.receiver).getFootprint());
  const entry = state.entries[0];
  if (entry && (entry.liveUntilLedgerSeq ?? state.latestLedger) >= state.latestLedger) {
    return network.receiver;
  }
  console.log("Receiver missing or archived. Deploying to testnet.");
  execFileSync("./scripts/deploy.sh", [identity], { stdio: "inherit" });
  return JSON.parse(readFileSync("deployments/testnet.json", "utf8")).receiver as string;
}

export async function demo() {
  const identity = `portage-${randomUUID()}`;
  execFileSync("stellar", ["keys", "generate", identity, "--network", "testnet", "--fund"],
    { stdio: ["ignore", "ignore", "inherit"] });
  const who = signer(identity);
  const receiver = await activeReceiver(identity);
  console.log(`Testnet receiver ${receiver}`);
  await openPosition(who);
  const { plan, source, dest, balance, returned, result } =
    await migrate(who, network.source, network.dest, receiver);

  assert.deepEqual(source, { collateral: {}, liabilities: {}, supply: {} });
  assert.equal(balance, 0n);
  assert.equal(plan.debtAsset, network.usdc);
  assert.equal(plan.collateral.length, 1);
  assert.equal(plan.collateral[0].asset, network.xlm);
  const events = result.events.contractEventsXdr.flat().map(event => ({
    id: event.contractId && StrKey.encodeContract(event.contractId.value),
    topics: event.body.value.topics.map(scValToNative),
    data: scValToNative(event.body.value.data),
  }));
  function minted(name: string, asset: string, amount: bigint) {
    const event = events.find(e => e.id === plan.dest && e.topics[0] === name);
    assert.ok(event, `Missing Blend ${name} event`);
    assert.equal(event.topics[1], asset);
    assert.equal(event.topics[2], who.user);
    if (name === "flash_loan") assert.equal(event.topics[3], receiver);
    assert.equal(event.data[0], amount);
    assert.ok(event.data[1] > 0n);
    return event.data[1] as bigint;
  }
  // The ledger that executes the transaction sets the final b- and d-token exchange rates.
  assert.deepEqual(dest, {
    collateral: { 0: minted("supply_collateral", network.xlm, plan.collateral[0].amount) },
    liabilities: { 3: minted("flash_loan", network.usdc, plan.flashAmount) },
    supply: {},
  });
  assert.deepEqual(dest, returned);
  const migrated = events.find(e => e.id === receiver && e.topics[0] === "migrated");
  assert.ok(migrated, "Missing Portage migration event");
  assert.deepEqual(migrated.topics.slice(1), [who.user, plan.source]);
  assert.equal(migrated.data.debt_asset, plan.debtAsset);
  assert.ok(migrated.data.repaid > 0n && migrated.data.repaid <= plan.flashAmount);
  assert.equal(migrated.data.collateral[0][0], network.xlm);
  assert.ok(migrated.data.collateral[0][1] >= plan.collateral[0].amount);
  console.log("PASS source empty, destination matches Blend events, receiver empty");
}
