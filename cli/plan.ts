export type Balances = Record<number, bigint>;
export type Positions = { collateral: Balances; liabilities: Balances; supply: Balances };
export interface Reserve {
  asset: string;
  scalar: bigint;
  config: {
    index: number; enabled: boolean; c_factor: number; l_factor: number;
    util: number; r_base: number; r_one: number; r_two: number; r_three: number;
  };
  data: { b_rate: bigint; d_rate: bigint; b_supply: bigint; d_supply: bigint; ir_mod: bigint };
}
export interface PoolState {
  id: string;
  positions: Positions;
  reserves: Record<string, Reserve>;
}
export interface Snapshot {
  user: string;
  source: PoolState;
  dest: PoolState;
  prices: Record<string, bigint>;
  allowances: Record<string, bigint>;
  missingLines: string[];
}
export interface Plan {
  user: string;
  source: string;
  dest: string;
  debtAsset: string;
  debtAmount: bigint;
  flashAmount: bigint;
  collateral: { asset: string; amount: bigint }[];
  needsApprove: string[];
  needsTrustline: string[];
  rates: { source: bigint; dest: bigint };
  health: { before: bigint; after: bigint };
}

export const RATE = 1_000_000_000_000n;
export const UNIT = 10_000_000n;
export const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;

export function borrowApr({ config, data }: Reserve) {
  const supply = data.b_supply * data.b_rate / RATE;
  const borrowed = ceil(data.d_supply * data.d_rate, RATE);
  const use = !borrowed ? 0n : borrowed >= supply ? UNIT : ceil(borrowed * UNIT, supply);
  const target = BigInt(config.util);
  const kink = 9_500_000n;
  const slope = (value: bigint, span: bigint, rate: number) =>
    ceil(ceil(value * UNIT, span) * BigInt(rate), UNIT);
  const adjust = (rate: bigint) => ceil(rate * data.ir_mod, UNIT);
  const base = BigInt(config.r_base);
  if (use <= target) return adjust(base + slope(use, target, config.r_one));
  const middle = base + BigInt(config.r_one);
  if (use <= kink) return adjust(middle + slope(use - target, kink - target, config.r_two));
  // Blend applies the modifier only to the first two slopes.
  return adjust(middle + BigInt(config.r_two)) + slope(use - kink, UNIT - kink, config.r_three);
}

function health(pool: PoolState, positions: Positions, prices: Snapshot["prices"]) {
  let collateral = 0n;
  let debt = 0n;
  for (const { asset, scalar, config, data } of Object.values(pool.reserves)) {
    const price = prices[asset];
    if (!price || price < 0n) throw Error(`Missing oracle price for ${asset}`);
    const supplied = (positions.collateral[config.index] ?? 0n) * data.b_rate / RATE;
    const borrowed = ceil((positions.liabilities[config.index] ?? 0n) * data.d_rate, RATE);
    collateral += (supplied * BigInt(config.c_factor) / UNIT) * price / scalar;
    if (borrowed) debt += ceil(ceil(borrowed * UNIT, BigInt(config.l_factor)) * price, scalar);
  }
  return collateral * UNIT / debt;
}

function atIndex(pool: PoolState, index: string) {
  const reserve = Object.values(pool.reserves).find(r => r.config.index === Number(index));
  if (!reserve) throw Error(`Missing reserve ${index} in ${pool.id}`);
  return reserve;
}

export function buildPlan(snapshot: Snapshot): Plan {
  const { user, source, dest, allowances, missingLines, prices } = snapshot;
  const debts = Object.entries(source.positions.liabilities);
  if (debts.length !== 1) throw Error("Source must have exactly one debt asset");
  const [index, shares] = debts[0];
  const debt = atIndex(source, index);
  const debtAsset = debt.asset;
  const debtAmount = ceil(shares * debt.data.d_rate, RATE);
  const flashAmount = debtAmount + ceil(debtAmount, 1000n);
  const after = structuredClone(dest.positions);
  function destination(asset: string) {
    const reserve = dest.reserves[asset];
    if (!reserve?.config.enabled) throw Error(`Destination lacks an enabled reserve for ${asset}`);
    return reserve;
  }
  const loan = destination(debtAsset);
  after.liabilities[loan.config.index] = (after.liabilities[loan.config.index] ?? 0n)
    + ceil(flashAmount * RATE, loan.data.d_rate);
  const collateral = Object.entries(source.positions.collateral).map(([index, shares]) => {
    const { asset, data } = atIndex(source, index);
    const amount = shares * data.b_rate / RATE;
    const reserve = destination(asset);
    const minted = amount * RATE / reserve.data.b_rate;
    if (!minted) throw Error(`Collateral too small to supply: ${asset}`);
    const i = reserve.config.index;
    after.collateral[i] = (after.collateral[i] ?? 0n) + minted;
    return { asset, amount };
  });
  if (!collateral.length) throw Error("Source has no collateral");
  return {
    user, source: source.id, dest: dest.id, debtAsset, debtAmount, flashAmount, collateral,
    needsApprove: collateral.filter(c => (allowances[c.asset] ?? 0n) < c.amount).map(c => c.asset),
    needsTrustline: missingLines,
    rates: { source: borrowApr(debt), dest: borrowApr(loan) },
    health: { before: health(source, source.positions, prices), after: health(dest, after, prices) },
  };
}
