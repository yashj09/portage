import { Asset, Contract, Operation, xdr } from "@stellar/stellar-sdk";
import { address, network, request, send, type Signer } from "./stellar.ts";

export async function openPosition(who: Signer) {
  const usdc = new Asset("USDC", network.usdcIssuer);
  await send(who, "trustline", Operation.changeTrust({ asset: usdc }), true);
  const user = address(who.user);
  await send(who, "open", new Contract(network.source).call("submit", user, user, user,
    xdr.ScVal.scvVec([
      request(2, network.xlm, 20_000_000_000n),
      request(4, network.usdc, 100_000_000n),
    ])));
}
