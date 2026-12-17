import { Asset, Keypair, Networks, xdr } from "@stellar/stellar-sdk";
import { address, network, read, server } from "./stellar.ts";
import type { PoolState, Positions, Reserve, Snapshot } from "./plan.ts";

export const positions = (user: string, pool: string) =>
  read<Positions>(user, pool, "get_positions", address(user));

async function poolState(user: string, id: string, include: string[] = []): Promise<PoolState> {
  const [state, assets, config] = await Promise.all([
    positions(user, id), read<string[]>(user, id, "get_reserve_list"),
    read<{ oracle: string }>(user, id, "get_config"),
  ]);
  if (config.oracle !== network.oracle) throw Error(`Unexpected oracle in ${id}`);
  const indices = Object.keys({ ...state.collateral, ...state.liabilities });
  const needed = new Set([...include, ...indices.map(i => assets[Number(i)])]);
  const reserves = await Promise.all([...needed].map(async asset => {
    if (!assets.includes(asset)) throw Error(`Pool ${id} lacks ${asset}`);
    return read<Reserve>(user, id, "get_reserve", address(asset));
  }));
  return { id, positions: state, reserves: Object.fromEntries(reserves.map(r => [r.asset, r])) };
}

async function missingLine(user: string, id: string) {
  if (id === network.xlm) return false;
  const name = await read<string>(user, id, "name");
  const [code, issuer] = name.split(":");
  if (!issuer) return false;
  const asset = new Asset(code, issuer);
  if (asset.contractId(Networks.TESTNET) !== id) return false;
  const key = xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({
    accountId: Keypair.fromPublicKey(user).xdrAccountId(), asset: asset.toTrustLineXdrObject(),
  }));
  return !(await server.getLedgerEntries(key)).entries.length;
}

export async function snapshot(user: string, from: string, to: string): Promise<Snapshot> {
  if (from !== network.source || to !== network.dest) {
    throw Error("This deployment supports TestnetV2 to TestnetV2.1 only");
  }
  const source = await poolState(user, from);
  const assets = Object.keys(source.reserves);
  const dest = await poolState(user, to, assets);
  const prices: Snapshot["prices"] = {};
  const allowances: Snapshot["allowances"] = {};
  const missingLines: string[] = [];
  await Promise.all(Object.keys(dest.reserves).map(async asset => {
    const key = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), address(asset)]);
    const quote = await read<{ price: bigint } | null>(user, network.oracle, "lastprice", key);
    if (!quote) throw Error(`No oracle price for ${asset}`);
    prices[asset] = quote.price;
    const reserve = source.reserves[asset];
    if (!reserve) return;
    if (source.positions.collateral[reserve.config.index]) {
      allowances[asset] = await read<bigint>(user, asset, "allowance", address(user), address(to));
    }
    if (await missingLine(user, asset)) missingLines.push(asset);
  }));
  return { user, source, dest, prices, allowances, missingLines };
}
