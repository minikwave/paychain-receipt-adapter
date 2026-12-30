#!/usr/bin/env node
/**
 * Offline demo — PayChain v2 standard receipt (`x402 · MPP · A2A · UCP`).
 *
 * Runs with no network, no RPC endpoint, no key and no wallet. Every input is
 * synthetic. One command shows the same payment receipt across the four
 * standards, then the fail-closed edges:
 *
 *   - a first payment whose published record names another recipient
 *   - a proxy implementation swap (same bytecode hash, changed slot)
 *   - a revocation applied over its delay bound, and one with unknown order
 *   - the end-of-block anchor guard (block N+1, txIndex 0) and a missing N+1
 *   - a bounded block reader that times out instead of hanging
 *
 *   node demo/run-standards-demo.mjs
 */
import assert from "node:assert/strict";
import {
  createRecipientRecord,
} from "@softledgers/verify/mpp-binding";
import {
  resolveEndOfBlockAnchor,
  isValidEndOfBlockAnchor,
  assertEndOfBlockAnchor,
  createEndOfBlockAnchorResolver,
  BlockSnapshotError,
  BLOCK_SNAPSHOT_ERROR,
  END_OF_BLOCK_ANCHOR_SCHEMA,
} from "@softledgers/verify/block-snapshot";
import {
  BASE_NETWORK,
  BASE_USDC,
  evmAddressOf,
  getChainProfile,
} from "../src/paychain-profile.js";
import {
  buildStandardReceipt,
  createBoundedBlockReader,
  PAYMENT_STANDARDS,
  STANDARD_RECEIPT_SCHEMA,
  STANDARD_VERDICT,
  STANDARD_ADAPTER_PROFILES,
} from "../src/index.js";
import {
  DEMO_AMOUNT_MINOR,
  DEMO_BLOCK_HASH,
  DEMO_BLOCK_NUMBER,
  DEMO_PAYCHAIN_ANCHOR,
  DEMO_PAYEE,
  DEMO_PAYER,
  DEMO_TREASURY,
  syntheticTransferReceipt,
} from "./demo-data.mjs";

const out = (text = "") => console.log(text);
const kv = (label, value) => out(`    ${label.padEnd(24)} ${value}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const REALM = "merchant.example";
const NEXT_BLOCK_HASH = "0x" + "ce".repeat(32);
const CODE_HASH = "0x" + "aa".repeat(32);
const IMPL_OLD = "0x" + "11".repeat(20);
const IMPL_NEW = "0x" + "22".repeat(20);
const METHOD_STATE = { codeHash: CODE_HASH, implementation: IMPL_OLD };

out("PayChain v2 — standard receipt offline demo (x402 · MPP · A2A · UCP)");
out("--------------------------------------------------------------------------------");
out("  neutral core : @softledgers/verify 0.2.0 (zero dependencies, no network)");
out("  envelope     : softledger.standard-receipt.v2");
out("  inputs       : synthetic only (no RPC, no key, no chain data)");
out("");

// ── 0. synthetic end-of-block anchor (block N+1, txIndex 0) ──────────────────
const baseReader = {
  async getBlock(ref) {
    if (ref.network !== BASE_NETWORK) return null;
    if (ref.blockNumber === DEMO_BLOCK_NUMBER + 1) {
      return {
        network: BASE_NETWORK,
        number: DEMO_BLOCK_NUMBER + 1,
        hash: NEXT_BLOCK_HASH,
        canonical: true,
        finalityDepth: 11,
      };
    }
    if (ref.blockNumber === DEMO_BLOCK_NUMBER) {
      return {
        network: BASE_NETWORK,
        number: DEMO_BLOCK_NUMBER,
        hash: DEMO_BLOCK_HASH,
        canonical: true,
        finalityDepth: 12,
      };
    }
    return null;
  },
};
const boundedReader = createBoundedBlockReader(baseReader, { poolSize: 2, timeoutMs: 200 });
const anchorResolver = createEndOfBlockAnchorResolver(boundedReader, { maxEntries: 16 });
const endOfBlockAnchor = await anchorResolver.resolve({
  network: BASE_NETWORK,
  blockNumber: DEMO_BLOCK_NUMBER,
});
assert.equal(endOfBlockAnchor.anchorBlockNumber, DEMO_BLOCK_NUMBER + 1);
assert.equal(endOfBlockAnchor.anchorBlockHash, NEXT_BLOCK_HASH);
assert.equal(endOfBlockAnchor.txIndex, 0);
assert.equal(isValidEndOfBlockAnchor(endOfBlockAnchor), true);
assert.equal(assertEndOfBlockAnchor(endOfBlockAnchor, { snapshotBlockNumber: DEMO_BLOCK_NUMBER }), true);
out("[0] end-of-block anchor (synthetic Base block headers)");
kv("snapshot block", `${DEMO_BLOCK_NUMBER} ${DEMO_BLOCK_HASH.slice(0, 12)}…`);
kv("anchor block", `${endOfBlockAnchor.anchorBlockNumber} ${endOfBlockAnchor.anchorBlockHash.slice(0, 12)}… txIndex=${endOfBlockAnchor.txIndex}`);
kv("state time", endOfBlockAnchor.stateTime);
out("    → end-of-block storage of block N is anchored on block N+1 at txIndex 0.");
out("");

// ── 1. the same payment as x402, MPP, A2A and UCP ────────────────────────────
const baseProfile = getChainProfile(BASE_NETWORK);
const baseReceipt = syntheticTransferReceipt({ assetAddress: evmAddressOf(BASE_USDC) });
const PAYMENT_METHODS = {
  x402: "x402",
  MPP: "evm-charge",
  A2A: "a2a-x402",
  UCP: "ucp-checkout",
};
const priorRecords = {};
for (const standard of PAYMENT_STANDARDS) {
  priorRecords[standard] = createRecipientRecord({
    realm: REALM,
    paymentMethod: PAYMENT_METHODS[standard],
    network: BASE_NETWORK,
    recipient: DEMO_PAYEE,
    methodSpecificState: METHOD_STATE,
    paymentId: `pay-demo-${standard}`,
    recordedAt: "2026-12-29T10:00:00Z",
  });
}
const revocationPass = {
  verifierIdentity: "verifier-demo",
  receivedAt: "2026-12-30T10:00:00.000Z",
  appliedAt: "2026-12-30T10:00:05.000Z",
  position: {
    verifierIdentity: "verifier-demo",
    epoch: "e1",
    sequence: 42,
    contentHash: "application-record-hash-42",
  },
  ordering: { commit: true, quorum: true, positionAuthenticated: true },
  delayBoundSeconds: 60,
};
const baseTransfer = {
  profile: baseProfile,
  receiptId: "rcpt_demo_v2_base_usdc",
  intentId: "intent_demo_v2_base_usdc",
  rawReceipt: baseReceipt,
  expectation: {
    expectedPayee: DEMO_PAYEE,
    expectedPayer: DEMO_PAYER,
    expectedAmountMinor: DEMO_AMOUNT_MINOR,
  },
  anchor: DEMO_PAYCHAIN_ANCHOR,
};

function bindingFor(standard, overrides = {}) {
  return {
    realm: REALM,
    paymentMethod: PAYMENT_METHODS[standard],
    network: BASE_NETWORK,
    recipient: DEMO_PAYEE,
    priorRecords: [priorRecords[standard]],
    methodState: {
      completed: true,
      value: { implementation: IMPL_OLD, codeHash: CODE_HASH },
    },
    publishedBindings: {
      completed: true,
      records: [{ source: "dns", recipient: DEMO_PAYEE }],
    },
    ...overrides,
  };
}

out("[1] same payment, four standards → one canonical receipt");
const envelopes = {};
const rows = [];
for (const standard of PAYMENT_STANDARDS) {
  const envelope = buildStandardReceipt({
    standard,
    binding: bindingFor(standard),
    transfer: baseTransfer,
    revocation: revocationPass,
    endOfBlockAnchor,
  });
  envelopes[standard] = envelope;
  assert.equal(envelope.schema, STANDARD_RECEIPT_SCHEMA);
  assert.equal(envelope.standard, standard);
  assert.equal(envelope.verdict, STANDARD_VERDICT.SETTLED);
  assert.equal(envelope.settled, true);
  assert.equal(envelope.credential, "PERMITTED");
  assert.equal(envelope.recipientBinding.decision, "EXPECTED");
  assert.equal(envelope.recipientBinding.basis, "PRIOR_PAYMENT_RECORD");
  assert.equal(envelope.revocationLayer, "PASS");
  assert.equal(envelope.endOfBlockAnchorStatus, "VALID");
  assert.equal(envelope.receiptVerdict.verdict, "SETTLED");
  assert.equal(envelope.actionable, false);
  assert.equal(envelope.fundMovementByEvidenceChain, 0);
  assert.equal(envelope.crossChainAssetTransferClaimed, false);
  assert.deepEqual(envelope.compatibility.standards, [...PAYMENT_STANDARDS]);
  assert.equal(
    envelope.standardProfile.recipientField,
    STANDARD_ADAPTER_PROFILES[standard].recipientField,
  );
  rows.push([
    standard,
    envelope.paymentMethod,
    envelope.verdict,
    envelope.credential,
    envelope.recipientBinding.reason,
    envelope.revocationLayer,
    envelope.endOfBlockAnchorStatus,
    envelope.receiptVerdict.receiptPayloadHash.slice(0, 12) + "…",
  ]);
}
const payloadHashes = new Set(
  PAYMENT_STANDARDS.map((standard) => envelopes[standard].receiptVerdict.receiptPayloadHash),
);
assert.equal(payloadHashes.size, 1);
out("    standard  method          verdict    credential  binding reason              revocation  anchor   payload hash");
for (const row of rows) {
  out(`    ${row[0].padEnd(8)}  ${row[1].padEnd(14)}  ${row[2].padEnd(9)}  ${row[3].padEnd(10)}  ${row[4].padEnd(27)}  ${row[5].padEnd(10)}  ${row[6].padEnd(7)}  ${row[7]}`);
}
out(`    → all four share one CrossChainReceiptV1 payload hash: ${[...payloadHashes][0].slice(0, 16)}…`);
out("      the standard changes the vocabulary, not the receipt or the verdict.");
out("");

// ── 2. first payment: a published record naming another recipient declines ───
out("[2] MPP first payment — the published record exists but names another recipient");
const firstPaymentBinding = {
  realm: REALM,
  paymentMethod: "mpp-fresh-method",
  network: BASE_NETWORK,
  recipient: DEMO_PAYEE,
  // A record under another payment method is a different key and does not vouch.
  priorRecords: [priorRecords.MPP],
  firstPaymentPolicy: "require-published-binding",
  publishedBindings: {
    completed: true,
    records: [{ source: "dns", recipient: DEMO_TREASURY }],
  },
};
const declined = buildStandardReceipt({
  standard: "MPP",
  binding: firstPaymentBinding,
  transfer: baseTransfer,
});
assert.equal(declined.recipientBinding.firstPayment, true);
assert.equal(declined.recipientBinding.decision, "NOT_EXPECTED");
assert.equal(declined.recipientBinding.reason, "PUBLISHED_BINDING_NAMES_OTHER_RECIPIENT");
assert.equal(declined.credential, "NOT_PERMITTED");
assert.equal(declined.verdict, "HOLD");
assert.equal(declined.receipt, null);
assert.ok(declined.reasons.includes("RECIPIENT_BINDING_NOT_EXPECTED"));
{
  const b = declined.recipientBinding;
  kv("first payment", b.firstPayment);
  kv("decision", `${b.decision} (${b.reason})`);
  kv("credential", declined.credential);
  kv("envelope verdict", `${declined.verdict} — no credential, no transfer evaluated`);
  out("    → a record that exists is not enough: it must NAME the recipient.");
}
out("");

// ── 3. proxy implementation swap: same code hash, changed implementation ─────
out("[3] A2A later payment — proxy bytecode unchanged, implementation slot changed");
const swapped = buildStandardReceipt({
  standard: "A2A",
  binding: bindingFor("A2A", {
    methodState: {
      completed: true,
      value: { codeHash: CODE_HASH, implementation: IMPL_NEW },
    },
  }),
  transfer: baseTransfer,
});
assert.equal(swapped.recipientBinding.decision, "NOT_EXPECTED");
assert.equal(swapped.recipientBinding.reason, "METHOD_SPECIFIC_STATE_CHANGED");
assert.equal(swapped.credential, "NOT_PERMITTED");
assert.equal(swapped.verdict, "HOLD");
kv("decision", `${swapped.recipientBinding.decision} (${swapped.recipientBinding.reason})`);
kv("code hash", `${CODE_HASH.slice(0, 12)}… (unchanged)`);
kv("implementation", `${IMPL_OLD.slice(0, 10)}… → ${IMPL_NEW.slice(0, 10)}…`);
kv("envelope verdict", `${swapped.verdict} credential=${swapped.credential}`);
out("    → comparing method-specific state catches an upgradeable proxy swap that a code check misses.");
out("");

// ── 4. revocation promptness: over bound FAIL, unknown order NOT_EVALUABLE ──
out("[4] revocation promptness — nti.revocation.promptness/1");
const slowRevocation = {
  ...revocationPass,
  appliedAt: "2026-12-30T11:00:00.000Z",
};
const overBound = buildStandardReceipt({
  standard: "UCP",
  binding: bindingFor("UCP"),
  transfer: baseTransfer,
  revocation: slowRevocation,
  endOfBlockAnchor,
});
assert.equal(overBound.revocationPromptness.verdict, "FAIL");
assert.equal(overBound.revocationPromptness.reason, "DELAY_EXCEEDS_BOUND");
assert.equal(overBound.revocationPromptness.delayMs, 3600000);
assert.equal(overBound.revocationPromptness.layerOnly, true);
assert.equal(overBound.receiptVerdict.verdict, "SETTLED");
assert.equal(overBound.verdict, "HOLD");
assert.ok(overBound.reasons.includes("REVOCATION_PROMPTNESS_FAIL"));
kv("over-bound delay", `${overBound.revocationPromptness.verdict} (${overBound.revocationPromptness.delayMs} ms > 60000 ms bound)`);
kv("receipt verdict", `${overBound.receiptVerdict.verdict} (post-application correctness untouched)`);
kv("envelope verdict", `${overBound.verdict} (${overBound.reasons.join(", ")})`);

const unknownOrder = buildStandardReceipt({
  standard: "x402",
  binding: bindingFor("x402"),
  transfer: baseTransfer,
  revocation: {
    ...revocationPass,
    ordering: { commit: false, quorum: true, positionAuthenticated: true },
  },
  endOfBlockAnchor,
});
assert.equal(unknownOrder.revocationPromptness.verdict, "NOT_EVALUABLE");
assert.equal(unknownOrder.revocationPromptness.reason, "ORDERING_NOT_ESTABLISHED");
assert.equal(unknownOrder.revocationPromptness.delayMs, null);
assert.equal(unknownOrder.receiptVerdict.verdict, "SETTLED");
assert.equal(unknownOrder.verdict, "NOT_EVALUABLE");
assert.ok(unknownOrder.reasons.includes("REVOCATION_PROMPTNESS_NOT_EVALUABLE"));
kv("unknown order", `${unknownOrder.revocationPromptness.verdict} (${unknownOrder.revocationPromptness.reason}), delayMs=null`);
kv("envelope verdict", `${unknownOrder.verdict} — never a pass over unknown order`);
out("");

// ── 5. end-of-block anchor guard: block-start anchor rejected, N+1 missing ──
out("[5] end-of-block anchor guard");
const classicAnchor = {
  schema: END_OF_BLOCK_ANCHOR_SCHEMA,
  network: BASE_NETWORK,
  snapshotBlockNumber: DEMO_BLOCK_NUMBER,
  anchorBlockNumber: DEMO_BLOCK_NUMBER,
  anchorBlockHash: DEMO_BLOCK_HASH,
  txIndex: 0,
  stateTime: "block_end",
};
assert.equal(isValidEndOfBlockAnchor(classicAnchor), false);
assert.throws(
  () => assertEndOfBlockAnchor(classicAnchor, { snapshotBlockNumber: DEMO_BLOCK_NUMBER }),
  (error) =>
    error instanceof BlockSnapshotError &&
    error.code === BLOCK_SNAPSHOT_ERROR.STATE_TIME_MISMATCH,
);
const withClassic = buildStandardReceipt({
  standard: "UCP",
  binding: bindingFor("UCP"),
  transfer: baseTransfer,
  revocation: revocationPass,
  endOfBlockAnchor: classicAnchor,
});
assert.equal(withClassic.endOfBlockAnchorStatus, "INVALID");
assert.equal(withClassic.verdict, "NOT_EVALUABLE");
assert.ok(withClassic.reasons.includes("END_OF_BLOCK_ANCHOR_INVALID"));
kv("classic hash(N), txIndex 0", "rejected — STATE_TIME_MISMATCH");
kv("envelope verdict", `${withClassic.verdict} (${withClassic.reasons.join(", ")})`);

const headReader = {
  async getBlock(ref) {
    return ref.blockNumber === DEMO_BLOCK_NUMBER ? { ...baseReaderHeader() } : null;
  },
};
function baseReaderHeader() {
  return {
    network: BASE_NETWORK,
    number: DEMO_BLOCK_NUMBER,
    hash: DEMO_BLOCK_HASH,
    canonical: true,
    finalityDepth: 12,
  };
}
let missingCode = null;
try {
  await resolveEndOfBlockAnchor(headReader, {
    network: BASE_NETWORK,
    blockNumber: DEMO_BLOCK_NUMBER,
  });
} catch (error) {
  missingCode = error.code;
}
assert.equal(missingCode, BLOCK_SNAPSHOT_ERROR.NEXT_BLOCK_UNAVAILABLE);
kv("block N+1 unavailable", `fail closed — ${missingCode}`);
out("    → never falls back to block N (which would read block-start storage).");
out("");

// ── 6. bounded block reader: saturated pool times out instead of hanging ────
out("[6] bounded block reader — no unbounded wait");
let releaseSlow = null;
const slowReader = {
  getBlock() {
    return new Promise((resolve) => {
      releaseSlow = () =>
        resolve({
          network: BASE_NETWORK,
          number: 1,
          hash: "0x" + "ef".repeat(32),
        });
    });
  },
};
const bounded = createBoundedBlockReader(slowReader, { poolSize: 1, timeoutMs: 30 });
const firstCall = bounded.getBlock({ network: BASE_NETWORK, blockNumber: 1 });
await sleep(5);
const started = Date.now();
const secondCall = await bounded.getBlock({ network: BASE_NETWORK, blockNumber: 2 });
const waited = Date.now() - started;
assert.equal(secondCall, null);
assert.ok(waited >= 15, `waited ${waited} ms`);
assert.equal(bounded.pool.stats().inFlight, 1);
releaseSlow();
const firstResult = await firstCall;
assert.equal(firstResult.number, 1);
assert.equal(bounded.pool.stats().inFlight, 0);
kv("saturated pool", `returns null after ${waited} ms (timeout 30 ms) — resolves NEXT_BLOCK_UNAVAILABLE`);
kv("after cleanup", `permit released, inFlight=${bounded.pool.stats().inFlight}`);
out("");

out("Summary");
out("--------------------------------------------------------------------------------");
out("  x402 · MPP · A2A · UCP      SETTLED    same CrossChainReceiptV1 payload hash");
out("  MPP first payment (other)   HOLD       PUBLISHED_BINDING_NAMES_OTHER_RECIPIENT — no credential");
out("  A2A proxy swap              HOLD       METHOD_SPECIFIC_STATE_CHANGED — no credential");
out("  UCP revocation over bound   HOLD       REVOCATION_PROMPTNESS_FAIL (receipt still SETTLED)");
out("  x402 revocation unknown     NOT_EVALUABLE  ORDERING_NOT_ESTABLISHED");
out("  block-start anchor          NOT_EVALUABLE  END_OF_BLOCK_ANCHOR_INVALID");
out("");
out("All standards demo assertions passed.");
