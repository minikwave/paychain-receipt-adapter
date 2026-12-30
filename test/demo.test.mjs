import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const demoPath = fileURLToPath(new URL("../demo/run-demo.mjs", import.meta.url));

test("the offline demo runs to completion and prints the three verdicts", () => {
  const stdout = execFileSync(process.execPath, [demoPath], { encoding: "utf8" });
  assert.match(stdout, /All demo assertions passed\./);
  assert.match(stdout, /PayChain Testnet \(eip155:42472\)/);
  assert.match(stdout, /USD-TEST/);
  assert.match(stdout, /SETTLEMENT_ASSET_UNAVAILABLE/);
  assert.match(stdout, /verdict\s+HOLD/);
  assert.match(stdout, /verdict=RECONCILED/);
  assert.match(stdout, /verdict=SETTLED/);
  assert.match(stdout, /fundMovementByEvidenceChain=0/);
});

const standardsDemoPath = fileURLToPath(
  new URL("../demo/run-standards-demo.mjs", import.meta.url),
);

test("the standards demo runs x402, MPP, A2A and UCP in one command", () => {
  const stdout = execFileSync(process.execPath, [standardsDemoPath], { encoding: "utf8" });
  assert.match(stdout, /All standards demo assertions passed\./);
  assert.match(stdout, /x402 · MPP · A2A · UCP/);
  assert.match(stdout, /PUBLISHED_BINDING_NAMES_OTHER_RECIPIENT/);
  assert.match(stdout, /METHOD_SPECIFIC_STATE_CHANGED/);
  assert.match(stdout, /REVOCATION_PROMPTNESS_FAIL/);
  assert.match(stdout, /ORDERING_NOT_ESTABLISHED/);
  assert.match(stdout, /END_OF_BLOCK_ANCHOR_INVALID/);
  assert.match(stdout, /NEXT_BLOCK_UNAVAILABLE/);
});
