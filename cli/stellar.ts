import { execFileSync } from "node:child_process";
import {
  Account, Address, Contract, Keypair, Networks, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr, type Transaction,
} from "@stellar/stellar-sdk";
import network from "../deployments/testnet.json" with { type: "json" };

export { network };
export const server = new rpc.Server("https://soroban-testnet.stellar.org");
export const address = (id: string) => new Address(id).toScVal();
export const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
export const u32 = (value: number) => nativeToScVal(value, { type: "u32" });
export const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(fields).sort().map(key =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: fields[key] })));

export function request(kind: number, asset: string, amount: bigint) {
  return struct({ request_type: u32(kind), address: address(asset), amount: i128(amount) });
}

export interface Signer {
  user: string;
  sign(tx: Transaction): Transaction;
}

export function signer(identity: string): Signer {
  if (identity === "env") {
    const secret = process.env.PORTAGE_SECRET;
    if (!secret) throw Error("Set PORTAGE_SECRET to a testnet secret key");
    const key = Keypair.fromSecret(secret);
    return { user: key.publicKey(), sign(tx) { tx.sign(key); return tx; } };
  }
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/.test(identity) || /^S[A-Z2-7]{55}$/.test(identity)) {
    throw Error("Pass a stellar keys alias or 'env' for PORTAGE_SECRET");
  }
  const user = execFileSync("stellar", ["keys", "address", identity], { encoding: "utf8" }).trim();
  return {
    user,
    sign(tx) {
      const signed = execFileSync("stellar", ["tx", "sign", "--network", "testnet", "--sign-with-key", identity],
        { input: tx.toXDR(), encoding: "utf8" });
      return TransactionBuilder.fromXDR(signed.trim(), Networks.TESTNET) as Transaction;
    },
  };
}

function transaction(account: Account, op: xdr.Operation) {
  return new TransactionBuilder(account, { fee: "1000", networkPassphrase: Networks.TESTNET })
    .addOperation(op).setTimeout(120).build();
}

export async function read<T>(user: string, id: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = transaction(new Account(user, "0"), new Contract(id).call(method, ...args));
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw Error(`${method}: ${sim.error}`);
  if (!sim.result) throw Error(`No result from ${method}`);
  return scValToNative(sim.result.retval) as T;
}

export async function send(who: Signer, label: string, op: xdr.Operation, classic = false) {
  const tx = transaction(await server.getAccount(who.user), op);
  const prepared = classic ? tx : await server.prepareTransaction(tx);
  const { status, hash, errorResult } = await server.sendTransaction(who.sign(prepared));
  if (status !== "PENDING" && status !== "DUPLICATE") {
    throw Error(`${label} ${status}: ${errorResult?.result.type} (${hash})`);
  }
  console.log(`${label} https://stellar.expert/explorer/testnet/tx/${hash}`);
  const result = await server.pollTransaction(hash, { attempts: 40 });
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw Error(`${label} ${result.status} (${hash})`);
  }
  console.log(`SUCCESS ledger ${result.ledger}`);
  return result;
}
