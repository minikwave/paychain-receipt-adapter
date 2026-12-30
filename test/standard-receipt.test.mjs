import { test } from "node:test";
import assert from "node:assert/strict";

import { createRecipientRecord } from "@softledgers/verify/mpp-binding";
import {
  resolveEndOfBlockAnchor,
  END_OF_BLOCK_ANCHOR_SCHEMA,
} from "@softledgers/verify/block-snapshot";
import {
  BASE_NETWORK,
  BASE_USDC,
  PAYCHAIN_TESTNET_PROFILE,
  USD_TEST,
  evmAddressOf,
  getChainProfile,
} from "../src/paychain-profile.js";
import {
  buildStandardReceipt,
  evaluateStandardBinding,
  PAYMENT_STANDARDS,
  STANDARD_RECEIPT_SCHEMA,
  STANDARD_RECEIPT_REASON,
  STANDARD_VERDICT,
} from "../src/standard-receipt.js";
import {
  DEMO_AMOUNT_MINOR,
  DEMO_BLOCK_HASH,
  DEMO_BLOCK_NUMBER,
  DEMO_PAYCHAIN_ANCHOR,
  DEMO_PAYEE,
  DEMO_PAYER,
  DEMO_TREASURY,
  syntheticTransferReceipt,
} from "../demo/demo-data.mjs";

const REALM = "merchant.example";
const NEXT_HASH = "0x" + "ce".repeat(32);
const CODE_HASH = "0x" + "aa".repeat(32);
const IMPL = "0x" + "11".repeat(20);
const IMPL_SWAPPED = "0x" + "22".repeat(20);
const METHODS = { x402: "x402", MPP: "evm-charge", A2A: "a2a-x402", UCP: "ucp-checkout" };

const baseProfile = getChainProfile(BASE_NETWORK);
const baseReceipt = syntheticTransferReceipt({ assetAddress: evmAddressOf(BASE_USDC) });

const reader = {
  async getBlock(ref) {
    if (ref.network !== BASE_NETWORK) return null;
    if (ref.blockNumber === DEMO_BLOCK_NUMBER + 1) {
      return { network: BASE_NETWORK, number: DEMO_BLOCK_NUMBER + 1, hash: NEXT_HASH };
    }
    return null;
  },
};

async function validAnchor() {
  return resolveEndOfBlockAnchor(reader, {
    network: BASE_NETWORK,
    blockNumber: DEMO_BLOCK_NUMBER,
  });
}

function prior(standard, overrides = {}) {
  return createRecipientRecord({
    realm: REALM,
    paymentMethod: METHODS[standard],
    network: BASE_NETWORK,
    recipient: DEMO_PAYEE,
    methodSpecificState: { codeHash: CODE_HASH, implementation: IMPL },
    paymentId: `pay-${standard}`,
    recordedAt: "2026-12-29T10:00:00Z",
    ...overrides,
  });
}

function binding(standard, overrides = {}) {
  return {
    realm: REALM,
    paymentMethod: METHODS[standard],
    network: BASE_NETWORK,
    recipient: DEMO_PAYEE,
    priorRecords: [prior(standard)],
    methodState: {
      completed: true,
      value: { implementation: IMPL, codeHash: CODE_HASH },
    },
    publishedBindings: {
      completed: true,
      records: [{ source: "dns", recipient: DEMO_PAYEE }],
    },
    ...overrides,
  };
}

function transferFor(profile = baseProfile, rawReceipt = baseReceipt) {
  return {
    profile,
    receiptId: "rcpt_test_v2",
    intentId: "intent_test_v2",
    rawReceipt,
    expectation: {
      expectedPayee: DEMO_PAYEE,
      expectedPayer: DEMO_PAYER,
      expectedAmountMinor: DEMO_AMOUNT_MINOR,
    },
    anchor: DEMO_PAYCHAIN_ANCHOR,
  };
}

const passRevocation = {
  verifierIdentity: "verifier-test",
  receivedAt: "2026-12-30T10:00:00.000Z",
  appliedAt: "2026-12-30T10:00:05.000Z",
  position: { verifierIdentity: "verifier-test", epoch: "e1", sequence: 42 },
  ordering: { commit: true, quorum: true, positionAuthenticated: true },
  delayBoundSeconds: 60,
};

test("x402, MPP, A2A and UCP share one canonical receipt payload hash", async () => {
  const endOfBlockAnchor = await validAnchor();
  const payloadHashes = new Set();
  for (const standard of PAYMENT_STANDARDS) {
    const envelope = buildStandardReceipt({
      standard,
      binding: binding(standard),
      transfer: transferFor(),
      revocation: passRevocation,
      endOfBlockAnchor,
    });
    assert.equal(envelope.schema, STANDARD_RECEIPT_SCHEMA, standard);
    assert.equal(envelope.standard, standard);
    assert.equal(envelope.verdict, STANDARD_VERDICT.SETTLED, standard);
    assert.equal(envelope.settled, true, standard);
    assert.equal(envelope.credential, "PERMITTED", standard);
    assert.equal(envelope.recipientBinding.decision, "EXPECTED", standard);
    assert.equal(envelope.recipientBinding.firstPayment, false, standard);
    assert.equal(envelope.revocationLayer, "PASS", standard);
    assert.equal(envelope.endOfBlockAnchorStatus, "VALID", standard);
    assert.equal(envelope.receiptVerdict.verdict, "SETTLED", standard);
    assert.equal(envelope.actionable, false, standard);
    assert.equal(envelope.fundMovementByEvidenceChain, 0, standard);
    assert.equal(envelope.crossChainAssetTransferClaimed, false, standard);
    assert.deepEqual(envelope.compatibility.standards, [...PAYMENT_STANDARDS]);
    payloadHashes.add(envelope.receiptVerdict.receiptPayloadHash);
  }
  assert.equal(payloadHashes.size, 1);
});

test("standard defaults: x402, A2A and UCP derive a payment method; MPP does not", () => {
  const x402 = evaluateStandardBinding("x402", { ...binding("x402"), paymentMethod: undefined });
  assert.equal(x402.verdict.decision, "EXPECTED");
  assert.equal(x402.input.paymentMethod, "x402");

  const lower = evaluateStandardBinding("mpp", { ...binding("MPP"), paymentMethod: undefined });
  assert.equal(lower.standard, "MPP");
  assert.equal(lower.verdict.decision, "NOT_EVALUABLE");
  assert.equal(lower.verdict.reason, "BINDING_KEY_INVALID");

  const a2a = evaluateStandardBinding("A2A", { ...binding("A2A"), paymentMethod: undefined });
  assert.equal(a2a.verdict.decision, "EXPECTED");
  assert.equal(a2a.input.paymentMethod, "a2a-x402");

  const ucp = evaluateStandardBinding("UCP", { ...binding("UCP"), paymentMethod: undefined });
  assert.equal(ucp.verdict.decision, "EXPECTED");
  assert.equal(ucp.input.paymentMethod, "ucp-checkout");

  const unknown = evaluateStandardBinding("ACP", binding("x402"));
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, STANDARD_RECEIPT_REASON.UNSUPPORTED_STANDARD);
});

test("an unknown standard yields a NOT_EVALUABLE envelope", () => {
  const envelope = buildStandardReceipt({
    standard: "unknown-standard",
    binding: binding("x402"),
    transfer: transferFor(),
  });
  assert.equal(envelope.verdict, STANDARD_VERDICT.NOT_EVALUABLE);
  assert.ok(envelope.reasons.includes(STANDARD_RECEIPT_REASON.UNSUPPORTED_STANDARD));
  assert.equal(envelope.receipt, null);
  assert.equal(envelope.credential, "NOT_PERMITTED");
});

test("a declined first-payment recipient produces no credential and no transfer evaluation", () => {
  const envelope = buildStandardReceipt({
    standard: "MPP",
    binding: {
      realm: REALM,
      paymentMethod: "mpp-fresh-method",
      network: BASE_NETWORK,
      recipient: DEMO_PAYEE,
      priorRecords: [prior("MPP")],
      firstPaymentPolicy: "require-published-binding",
      publishedBindings: {
        completed: true,
        records: [{ source: "dns", recipient: DEMO_TREASURY }],
      },
    },
    transfer: transferFor(),
  });
  assert.equal(envelope.recipientBinding.firstPayment, true);
  assert.equal(envelope.recipientBinding.decision, "NOT_EXPECTED");
  assert.equal(
    envelope.recipientBinding.reason,
    "PUBLISHED_BINDING_NAMES_OTHER_RECIPIENT",
  );
  assert.equal(envelope.credential, "NOT_PERMITTED");
  assert.equal(envelope.verdict, STANDARD_VERDICT.HOLD);
  assert.ok(envelope.reasons.includes(STANDARD_RECEIPT_REASON.RECIPIENT_BINDING_NOT_EXPECTED));
  assert.equal(envelope.receipt, null);
});

test("first payment with a published record that names the recipient is expected", () => {
  const envelope = buildStandardReceipt({
    standard: "MPP",
    binding: {
      realm: REALM,
      paymentMethod: "mpp-first",
      network: BASE_NETWORK,
      recipient: DEMO_PAYEE,
      priorRecords: [],
      firstPaymentPolicy: "require-published-binding",
      publishedBindings: {
        completed: true,
        records: [{ source: "dns", recipient: DEMO_PAYEE }],
      },
    },
    transfer: transferFor(),
  });
  assert.equal(envelope.recipientBinding.firstPayment, true);
  assert.equal(envelope.recipientBinding.decision, "EXPECTED");
  assert.equal(envelope.credential, "PERMITTED");
  assert.equal(envelope.verdict, STANDARD_VERDICT.SETTLED);
});

test("a proxy implementation swap holds with no credential", () => {
  const envelope = buildStandardReceipt({
    standard: "A2A",
    binding: binding("A2A", {
      methodState: {
        completed: true,
        value: { codeHash: CODE_HASH, implementation: IMPL_SWAPPED },
      },
    }),
    transfer: transferFor(),
  });
  assert.equal(envelope.recipientBinding.decision, "NOT_EXPECTED");
  assert.equal(envelope.recipientBinding.reason, "METHOD_SPECIFIC_STATE_CHANGED");
  assert.equal(envelope.credential, "NOT_PERMITTED");
  assert.equal(envelope.verdict, STANDARD_VERDICT.HOLD);
  assert.equal(envelope.receipt, null);
});

test("an uncompleted method-state observation is NOT_EVALUABLE", () => {
  const envelope = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402", { methodState: { completed: false } }),
    transfer: transferFor(),
  });
  assert.equal(envelope.recipientBinding.decision, "NOT_EVALUABLE");
  assert.equal(envelope.recipientBinding.reason, "STATE_OBSERVATION_INCOMPLETE");
  assert.equal(envelope.credential, "NOT_PERMITTED");
  assert.equal(envelope.verdict, STANDARD_VERDICT.NOT_EVALUABLE);
  assert.ok(envelope.reasons.includes(STANDARD_RECEIPT_REASON.RECIPIENT_BINDING_NOT_EVALUABLE));
});

test("missing transfer input is NOT_EVALUABLE after an expected binding", () => {
  const envelope = buildStandardReceipt({
    standard: "UCP",
    binding: binding("UCP"),
  });
  assert.equal(envelope.credential, "PERMITTED");
  assert.equal(envelope.verdict, STANDARD_VERDICT.NOT_EVALUABLE);
  assert.ok(envelope.reasons.includes(STANDARD_RECEIPT_REASON.TRANSFER_INPUT_REQUIRED));
});

test("revocation without promptness evidence is not applicable, over bound holds, unknown order is NOT_EVALUABLE", async () => {
  const noRevocation = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402"),
    transfer: transferFor(),
  });
  assert.equal(noRevocation.revocationPromptness, null);
  assert.equal(noRevocation.revocationLayer, "NOT_APPLICABLE");
  assert.equal(noRevocation.verdict, STANDARD_VERDICT.SETTLED);

  const over = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402"),
    transfer: transferFor(),
    revocation: { ...passRevocation, appliedAt: "2026-12-30T11:00:00.000Z" },
  });
  assert.equal(over.revocationPromptness.verdict, "FAIL");
  assert.equal(over.revocationPromptness.layerOnly, true);
  assert.equal(over.receiptVerdict.verdict, "SETTLED");
  assert.equal(over.verdict, STANDARD_VERDICT.HOLD);
  assert.ok(over.reasons.includes(STANDARD_RECEIPT_REASON.REVOCATION_PROMPTNESS_FAIL));

  const unknownOrder = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402"),
    transfer: transferFor(),
    revocation: {
      ...passRevocation,
      ordering: { commit: false, quorum: true, positionAuthenticated: true },
    },
  });
  assert.equal(unknownOrder.revocationPromptness.verdict, "NOT_EVALUABLE");
  assert.equal(unknownOrder.revocationPromptness.reason, "ORDERING_NOT_ESTABLISHED");
  assert.equal(unknownOrder.revocationPromptness.delayMs, null);
  assert.equal(unknownOrder.receiptVerdict.verdict, "SETTLED");
  assert.equal(unknownOrder.verdict, STANDARD_VERDICT.NOT_EVALUABLE);
  assert.ok(unknownOrder.reasons.includes(STANDARD_RECEIPT_REASON.REVOCATION_PROMPTNESS_NOT_EVALUABLE));

  const noBound = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402"),
    transfer: transferFor(),
    revocation: { ...passRevocation, delayBoundSeconds: undefined },
  });
  assert.equal(noBound.revocationPromptness.verdict, "ALLOW_CONDITIONAL");
  assert.equal(noBound.verdict, STANDARD_VERDICT.HOLD);
  assert.ok(noBound.reasons.includes(STANDARD_RECEIPT_REASON.REVOCATION_PROMPTNESS_ALLOW_CONDITIONAL));
});

test("the end-of-block anchor guard accepts N+1 txIndex 0 and rejects block-start or mismatched anchors", async () => {
  const valid = await validAnchor();
  const ok = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402"),
    transfer: transferFor(),
    endOfBlockAnchor: valid,
  });
  assert.equal(ok.endOfBlockAnchorStatus, "VALID");
  assert.equal(ok.verdict, STANDARD_VERDICT.SETTLED);

  const classic = {
    schema: END_OF_BLOCK_ANCHOR_SCHEMA,
    network: BASE_NETWORK,
    snapshotBlockNumber: DEMO_BLOCK_NUMBER,
    anchorBlockNumber: DEMO_BLOCK_NUMBER,
    anchorBlockHash: DEMO_BLOCK_HASH,
    txIndex: 0,
    stateTime: "block_end",
  };
  const invalid = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402"),
    transfer: transferFor(),
    endOfBlockAnchor: classic,
  });
  assert.equal(invalid.endOfBlockAnchorStatus, "INVALID");
  assert.equal(invalid.verdict, STANDARD_VERDICT.NOT_EVALUABLE);
  assert.ok(invalid.reasons.includes(STANDARD_RECEIPT_REASON.END_OF_BLOCK_ANCHOR_INVALID));
  assert.equal(invalid.endOfBlockAnchor, null);

  const mismatched = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402"),
    transfer: transferFor(),
    endOfBlockAnchor: { ...valid, snapshotBlockNumber: DEMO_BLOCK_NUMBER + 5, anchorBlockNumber: DEMO_BLOCK_NUMBER + 6 },
  });
  assert.equal(mismatched.endOfBlockAnchorStatus, "MISMATCH");
  assert.equal(mismatched.verdict, STANDARD_VERDICT.HOLD);
  assert.ok(mismatched.reasons.includes(STANDARD_RECEIPT_REASON.END_OF_BLOCK_ANCHOR_MISMATCH));
});

test("PayChain Testnet USD-TEST keeps the asset guard HOLD in a standard receipt", () => {
  const rawReceipt = syntheticTransferReceipt({ assetAddress: evmAddressOf(USD_TEST) });
  const envelope = buildStandardReceipt({
    standard: "MPP",
    binding: binding("MPP"),
    transfer: {
      profile: PAYCHAIN_TESTNET_PROFILE,
      receiptId: "rcpt_test_usdtest",
      intentId: "intent_test_usdtest",
      rawReceipt,
      expectation: {
        expectedPayee: DEMO_PAYEE,
        expectedPayer: DEMO_PAYER,
        expectedAmountMinor: DEMO_AMOUNT_MINOR,
      },
    },
  });
  assert.equal(envelope.credential, "PERMITTED");
  assert.equal(envelope.receiptVerdict.verdict, "HOLD");
  assert.equal(envelope.receiptVerdict.reasons[0], "SETTLEMENT_ASSET_UNAVAILABLE");
  assert.equal(envelope.verdict, STANDARD_VERDICT.HOLD);
});

test("a redirected payout holds at the transfer layer with an expected binding", () => {
  const redirected = syntheticTransferReceipt({
    assetAddress: evmAddressOf(BASE_USDC),
    to: DEMO_TREASURY,
  });
  const envelope = buildStandardReceipt({
    standard: "x402",
    binding: binding("x402"),
    transfer: transferFor(baseProfile, redirected),
  });
  assert.equal(envelope.credential, "PERMITTED");
  assert.equal(envelope.verdict, STANDARD_VERDICT.HOLD);
  assert.ok(envelope.reasons.includes("payout_redirected"));
  assert.equal(envelope.receipt, null);
});
