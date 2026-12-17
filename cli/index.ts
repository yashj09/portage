import { demo } from "./demo.ts";
import { parseArgs } from "node:util";
import { buildPlan } from "./plan.ts";
import { migrate, printPlan } from "./migrate.ts";
import { snapshot } from "./state.ts";
import { signer } from "./stellar.ts";

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: "string" }, to: { type: "string" },
      user: { type: "string" }, source: { type: "string" },
    },
  });
  const { from, to, user, source } = values;
  const command = positionals.length === 1 && positionals[0];
  if (command === "demo") {
    await demo();
  } else if (command === "plan" && from && to && user) {
    printPlan(buildPlan(await snapshot(user, from, to)));
  } else if (command === "migrate" && from && to && source) {
    await migrate(signer(source), from, to);
  } else {
    throw Error("Usage: portage demo | plan --from POOL --to POOL --user G... | migrate --from POOL --to POOL --source ALIAS|env");
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
