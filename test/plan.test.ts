import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildPlan, borrowApr, RATE, UNIT, type Snapshot } from "../cli/plan.ts";
import network from "../deployments/testnet.json" with { type: "json" };
const { xlm, usdc } = network;

function fixture(): Snapshot {
  const json = readFileSync(new URL("fixtures/testnet.json", import.meta.url), "utf8");
  return JSON.parse(json, (_, v) => typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v);
}

test("recorded TestnetV2 position converts shares and rounds debt and buffer up", () => {
  const s = fixture();
  assert.deepEqual(buildPlan(s), {
    user: s.user, source: s.source.id, dest: s.dest.id,
    debtAsset: usdc, debtAmount: 100000054n, flashAmount: 100100055n,
    collateral: [{ asset: xlm, amount: 20000111126n }],
    needsApprove: [xlm], needsTrustline: [],
    rates: { source: 2383128n, dest: 2149173n },
    health: { before: 718203600n, after: 717486102n },
  });
});

test("an exact allowance suffices and a missing trustline is reported", () => {
  const s = fixture();
  s.allowances[xlm] = buildPlan(s).collateral[0].amount;
  s.missingLines = [usdc];
  assert.deepEqual(buildPlan(s).needsApprove, []);
  assert.deepEqual(buildPlan(s).needsTrustline, [usdc]);
  s.allowances[xlm]--;
  assert.deepEqual(buildPlan(s).needsApprove, [xlm]);
});

test("health includes existing destination debt and collateral without mutating the snapshot", () => {
  const s = fixture();
  const baseline = buildPlan(s).health.after;
  s.dest.positions.liabilities[3] = 100000000n;
  const indebted = buildPlan(s).health.after;
  assert.ok(indebted < baseline);
  s.dest.positions.collateral[0] = 100000000n;
  assert.ok(buildPlan(s).health.after > indebted);
  assert.equal(s.dest.positions.collateral[0], 100000000n);
});

test("every source collateral is planned by address even if destination indices change", () => {
  const s = fixture();
  s.source.positions.collateral[3] = 1000000n;
  s.dest.reserves[xlm].config.index = 2;
  const plan = buildPlan(s);
  assert.deepEqual(plan.needsApprove, [xlm, usdc]);
  assert.equal(plan.collateral[1].amount, 1079537n);
  assert.ok(plan.health.before > 718203600n);
});

test("missing debt, multiple debts, disabled reserve and missing prices fail closed", () => {
  const s = fixture();
  s.source.positions.liabilities[0] = 12n;
  assert.throws(() => buildPlan(s), /exactly one/);
  s.source.positions.liabilities = {};
  assert.throws(() => buildPlan(s), /exactly one/);
  const disabled = fixture();
  disabled.dest.reserves[xlm].config.enabled = false;
  assert.throws(() => buildPlan(disabled), /enabled reserve/);
  const missing = fixture();
  delete missing.prices[usdc];
  assert.throws(() => buildPlan(missing), /oracle price/);
});

test("APR covers both kinks and the unmodified final slope", () => {
  const r = fixture().source.reserves[usdc];
  Object.assign(r.data, { b_rate: RATE, d_rate: RATE, b_supply: 100n, ir_mod: 2n * UNIT });
  for (const [borrowed, apr] of [[0n, 10000n], [70n, 610000n], [95n, 2610000n], [100n, 12610000n]]) {
    r.data.d_supply = borrowed;
    assert.equal(borrowApr(r), apr);
  }
});
