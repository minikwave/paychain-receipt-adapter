import { test } from "node:test";
import assert from "node:assert/strict";

import {
  evaluateCrossChainReceipt,
  validateCrossChainReceipt,
  crossChainReceiptPayloadHash,
} from "@softledgers/verify/cross-chain-receipt";
import {
  USD_TEST,
  BASE_USDC,
  evmAddressOf,
  getChainProfile,
} from "../src/paychain-profile.js";
import {
  buildPaychainReceiptFromTransfer,
  buildExecutionLeg,
  buildCrossChainReceipt,
  attachPaychainAnchor,
  finalityStateFromObservation,
} from "../src/receipt-adapter.js";
import {
  DEMO_AMOUNT_MINOR,
  DEMO_PAYCHAIN_ANCHOR,
  DEMO_PAYEE,
  DEMO_PAYER,
  DEMO_TREASURY,
  syntheticTransferReceipt,
} from "../demo/demo-data.mjs";

const EXPECTATION = {
  expectedPayee: DEMO_PAYEE,
  expectedPayer: DEMO_PAYER,
  expectedAmountMinor: DEMO_AMOUNT_MINOR,
};

function paychainTransfer(overrides = {}) {
  return buildPaychainReceiptFromTransfer({
    receiptId: "rcpt_test_paychain_1",
    intentId: "intent_test_paychain_1",
    rawReceipt: syntheticTransferReceipt({
      assetAddress: evmAddressOf(USD_TEST),
      ...overrides.rawReceipt,
    }),
    expectation: overrides.expectation ?? EXPECTATION,
    ...(overrides.anchor ? { anchor: overrides.anchor } : {}),
  });
}

function baseTransfer(overrides = {}) {
  const profile = getChainProfile("eip155:8453");
  return buildPaychainReceiptFromTransfer({
    profile,
    receiptId: "rcpt_test_base_1",
    intentId: "intent_test_base_1",
    rawReceipt: syntheticTransferReceipt({
      assetAddress: evmAddressOf(BASE_USDC),
      ...overrides.rawReceipt,
    }),
    expectation: overrides.expectation ?? EXPECTATION,
    ...(overrides.anchor ? { anchor: overrides.anchor } : {}),
    ...(overrides.settlement ? { settlement: overrides.settlement } : {}),
  });
}

test("PayChain USD-TEST transfer is accepted and final, and still HOLD (SETTLEMENT_ASSET_UNAVAILABLE)", () => {
  const result = paychainTransfer();
  assert.equal(result.ok, true);
  assert.equal(result.execution.finalityState, "SETTLED");
  assert.equal(result.referenceGrade, "accepted");
  assert.equal(result.execution.reference.canonicalRule, "eip155-tx-hash");
  assert.equal(result.execution.asset.officiality, "TEST");
  assert.equal(result.execution.adapterId, "eip155:42472:evm-transfer-log");
  assert.equal(result.execution.requiredFinalityDepth, 12);
  assert.equal(result.settlementAssetStatus, "SETTLEMENT_ASSET_UNAVAILABLE");
  assert.equal(result.assetEligible, false);

  const verdict = result.verdict;
  assert.equal(verdict.verdict, "HOLD");
  assert.equal(verdict.settled, false);
  assert.equal(verdict.hold, true);
  assert.equal(verdict.reasons[0], "SETTLEMENT_ASSET_UNAVAILABLE");
  assert.equal(verdict.fundMovementByEvidenceChain, 0);
  assert.equal(verdict.crossChainAssetTransferClaimed, false);
  assert.equal(verdict.actionable, false);
  assert.match(verdict.receiptPayloadHash, /^[0-9a-f]{64}$/);

  assert.deepEqual(validateCrossChainReceipt(result.receipt), []);
  assert.equal(result.receipt.fundMovementByEvidenceChain, 0);
  assert.equal(result.receipt.crossChainAssetTransferClaimed, false);
  assert.equal(result.receipt.anchor, null);
});

test("a PayChain anchor commits to the payload hash but cannot settle a TEST asset", () => {
  const plain = paychainTransfer();
  const anchored = paychainTransfer({ anchor: DEMO_PAYCHAIN_ANCHOR });
  assert.equal(anchored.ok, true);
  assert.equal(anchored.receipt.anchor.network, "eip155:42472");
  assert.equal(anchored.receipt.anchor.anchorRef, DEMO_PAYCHAIN_ANCHOR.anchorRef);
  assert.equal(
    anchored.receipt.anchor.anchoredPayloadHash,
    plain.verdict.receiptPayloadHash,
  );
  assert.equal(anchored.verdict.verdict, "HOLD");
  assert.equal(anchored.verdict.reasons[0], "SETTLEMENT_ASSET_UNAVAILABLE");
  assert.equal(anchored.verdict.settled, false);
});

test("OFFICIAL stablecoin on Base: RECONCILED without anchor, SETTLED with a matching PayChain anchor", () => {
  const noAnchor = baseTransfer();
  assert.equal(noAnchor.ok, true);
  assert.equal(noAnchor.settlementAssetStatus, "SETTLEMENT_ASSET_READY");
  assert.equal(noAnchor.verdict.verdict, "RECONCILED");
  assert.equal(noAnchor.verdict.settled, false);
  assert.equal(noAnchor.verdict.hold, false);
  assert.equal(noAnchor.verdict.evidenceAgreement.anchor, "ABSENT");

  const anchored = baseTransfer({ anchor: DEMO_PAYCHAIN_ANCHOR });
  assert.equal(anchored.verdict.verdict, "SETTLED");
  assert.equal(anchored.verdict.settled, true);
  assert.equal(anchored.verdict.hold, false);
  assert.deepEqual(anchored.verdict.reasons, []);
  assert.equal(anchored.verdict.evidenceAgreement.anchor, "MATCH");
  assert.equal(
    anchored.receipt.anchor.anchoredPayloadHash,
    noAnchor.verdict.receiptPayloadHash,
  );
  assert.equal(anchored.verdict.fundMovementByEvidenceChain, 0);
  assert.equal(anchored.verdict.crossChainAssetTransferClaimed, false);
  assert.equal(anchored.verdict.actionable, false);
});

test("an anchor that commits to another payload is HOLD (ANCHOR_MISMATCH)", () => {
  const anchored = baseTransfer({ anchor: DEMO_PAYCHAIN_ANCHOR });
  const tampered = {
    ...anchored.receipt,
    anchor: { ...anchored.receipt.anchor, anchoredPayloadHash: "0".repeat(64) },
  };
  const verdict = evaluateCrossChainReceipt(tampered);
  assert.equal(verdict.verdict, "HOLD");
  assert.equal(verdict.reasons[0], "ANCHOR_MISMATCH");
  assert.equal(verdict.evidenceAgreement.anchor, "MISMATCH");
});

test("an anchor that is not final or not canonical holds", () => {
  const notFinal = baseTransfer({
    anchor: { ...DEMO_PAYCHAIN_ANCHOR, finalityState: "CAPTURED" },
  });
  assert.equal(notFinal.verdict.verdict, "HOLD");
  assert.equal(notFinal.verdict.reasons[0], "ANCHOR_NOT_FINAL");

  const notCanonical = baseTransfer({
    anchor: {
      ...DEMO_PAYCHAIN_ANCHOR,
      sourceView: { ...DEMO_PAYCHAIN_ANCHOR.sourceView, canonical: false },
    },
  });
  assert.equal(notCanonical.verdict.verdict, "HOLD");
  assert.equal(notCanonical.verdict.reasons[0], "ANCHOR_NOT_CANONICAL");
});

test("INDETERMINATE finality stays HOLD and is never FAILED", () => {
  // A reorged block is INDETERMINATE at the observation layer.
  const reorged = baseTransfer({ rawReceipt: { canonical: false } });
  assert.equal(reorged.ok, true);
  assert.equal(reorged.execution.finalityState, "INDETERMINATE");
  assert.equal(reorged.verdict.verdict, "HOLD");
  assert.equal(reorged.verdict.reasons[0], "SOURCE_VIEW_NOT_CANONICAL");
  assert.notEqual(reorged.verdict.verdict, "FAILED");

  // An observation-layer INDETERMINATE with a canonical block also holds.
  const indeterminate = {
    ...reorged.receipt,
    execution: {
      ...reorged.receipt.execution,
      finalityState: "INDETERMINATE",
      sourceView: { ...reorged.receipt.execution.sourceView, canonical: true },
    },
  };
  const verdict = evaluateCrossChainReceipt(indeterminate);
  assert.equal(verdict.verdict, "HOLD");
  assert.equal(verdict.reasons[0], "FINALITY_INDETERMINATE");
  assert.equal(verdict.settled, false);
  assert.equal(verdict.actionable, false);

  const profile = getChainProfile("eip155:42472");
  assert.equal(
    finalityStateFromObservation({ canonical: false, finalityDepth: 99 }, profile),
    "INDETERMINATE",
  );
  assert.equal(
    finalityStateFromObservation({ canonical: true, finalityDepth: null }, profile),
    "INDETERMINATE",
  );
});

test("short finality depth is CAPTURED and holds (INSUFFICIENT_FINALITY_DEPTH)", () => {
  const short = baseTransfer({ rawReceipt: { confirmations: 3 } });
  assert.equal(short.ok, true);
  assert.equal(short.execution.finalityState, "CAPTURED");
  assert.equal(short.verdict.verdict, "HOLD");
  assert.equal(short.verdict.reasons[0], "INSUFFICIENT_FINALITY_DEPTH");
});

test("redirected destination, wrong amount and wrong payer are rejected before a receipt exists", () => {
  const redirected = paychainTransfer({
    expectation: { ...EXPECTATION, expectedPayee: DEMO_TREASURY },
  });
  assert.equal(redirected.ok, false);
  assert.equal(redirected.reason, "payout_redirected");

  const wrongAmount = paychainTransfer({
    expectation: { ...EXPECTATION, expectedAmountMinor: "9999999" },
  });
  assert.equal(wrongAmount.ok, false);
  assert.equal(wrongAmount.reason, "amount_mismatch");

  const wrongPayer = paychainTransfer({
    expectation: { ...EXPECTATION, expectedPayer: DEMO_TREASURY },
  });
  assert.equal(wrongPayer.ok, false);
  assert.equal(wrongPayer.reason, "payer_mismatch");
});

test("a blank or non-canonical transaction hash is never accepted (S1)", () => {
  const base = paychainTransfer().observation;
  const blank = buildExecutionLeg({ ...base, txHash: " " }, EXPECTATION);
  assert.equal(blank.ok, false);
  assert.equal(blank.reason, "reference_malformed");
  assert.equal(blank.referenceVerdict.hold, true);

  const truncated = buildExecutionLeg({ ...base, txHash: "0x1234" }, EXPECTATION);
  assert.equal(truncated.ok, false);
  assert.equal(truncated.reason, "reference_malformed");
});

test("a reverted transaction is refused and produces no execution leg", () => {
  const reverted = paychainTransfer({ rawReceipt: { status: "reverted" } });
  assert.equal(reverted.ok, false);
  assert.equal(reverted.reason, "transaction_reverted");
});

test("two transfers of the settlement token in one receipt are ambiguous and refused", () => {
  const receipt = syntheticTransferReceipt({ assetAddress: evmAddressOf(USD_TEST) });
  const second = {
    ...receipt.logs[0],
    logIndex: "0x1",
    topics: [receipt.logs[0].topics[0], receipt.logs[0].topics[2], receipt.logs[0].topics[1]],
  };
  receipt.logs = [receipt.logs[0], second];
  const result = buildPaychainReceiptFromTransfer({
    receiptId: "rcpt_test_multi",
    intentId: "intent_test_multi",
    rawReceipt: receipt,
    expectation: EXPECTATION,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "multiple_transfer_logs");
});

test("counterfactual: flipping only officiality to OFFICIAL makes the same 42472 leg settle with a matching anchor", () => {
  const officialOn42472 = {
    ...USD_TEST,
    officiality: "OFFICIAL",
    registrySource: "counterfactual-test-only",
  };
  const raw = syntheticTransferReceipt({ assetAddress: evmAddressOf(USD_TEST) });
  const noAnchor = buildPaychainReceiptFromTransfer({
    receiptId: "rcpt_test_cf",
    intentId: "intent_test_cf",
    rawReceipt: raw,
    asset: officialOn42472,
    expectation: EXPECTATION,
  });
  assert.equal(noAnchor.ok, true);
  assert.equal(noAnchor.settlementAssetStatus, "SETTLEMENT_ASSET_READY");
  assert.equal(noAnchor.verdict.verdict, "RECONCILED");

  const anchored = buildPaychainReceiptFromTransfer({
    receiptId: "rcpt_test_cf",
    intentId: "intent_test_cf",
    rawReceipt: raw,
    asset: officialOn42472,
    expectation: EXPECTATION,
    anchor: DEMO_PAYCHAIN_ANCHOR,
  });
  assert.equal(anchored.verdict.verdict, "SETTLED");
  assert.equal(anchored.verdict.evidenceAgreement.anchor, "MATCH");
});

test("optional settlement leg: a pending record holds the receipt, a settled one reconciles", () => {
  const base = {
    network: "internal:settlement",
    provider: "demo-settlement-provider",
    settlementId: "stl_test_1",
    status: "PROCESSING",
    correlationId: "intent_test_base_1",
    recordFingerprint: "c".repeat(64),
    occurredAt: "2026-12-30T00:00:00.000Z",
  };
  const pending = baseTransfer({ settlement: base });
  assert.equal(pending.ok, true);
  assert.equal(pending.verdict.verdict, "HOLD");
  assert.equal(pending.verdict.reasons[0], "SETTLEMENT_LEG_NOT_SETTLED");

  const settled = baseTransfer({ settlement: { ...base, status: "SETTLED" } });
  assert.equal(settled.verdict.verdict, "RECONCILED");

  const mismatch = baseTransfer({
    settlement: { ...base, status: "SETTLED", correlationId: "intent_other" },
  });
  assert.equal(mismatch.verdict.verdict, "NOT_EVALUABLE");
  assert.ok(mismatch.verdict.reasons.includes("settlement_correlation_mismatch"));
});

test("receipt payload hash excludes the anchor and matches the verify core", () => {
  const anchored = baseTransfer({ anchor: DEMO_PAYCHAIN_ANCHOR });
  const withoutAnchor = { ...anchored.receipt, anchor: null };
  assert.equal(
    anchored.receipt.anchor.anchoredPayloadHash,
    crossChainReceiptPayloadHash(withoutAnchor),
  );
  // Same receipt, different anchor ref: the payload hash does not change.
  const otherAnchor = attachPaychainAnchor(withoutAnchor, {
    ...DEMO_PAYCHAIN_ANCHOR,
    anchorRef: "anchor:demo-receipt-2",
  });
  assert.equal(
    otherAnchor.receipt.anchor.anchoredPayloadHash,
    anchored.receipt.anchor.anchoredPayloadHash,
  );
  assert.equal(otherAnchor.verdict.verdict, "SETTLED");
});

test("attachPaychainAnchor rejects incomplete anchor inputs", () => {
  const built = buildCrossChainReceipt({
    receiptId: "rcpt_test_anchor",
    intentId: "intent_test_anchor",
    execution: baseTransfer().execution,
  });
  assert.throws(
    () => attachPaychainAnchor(built.receipt, { ...DEMO_PAYCHAIN_ANCHOR, sourceView: { network: "eip155:42472" } }),
    /ANCHOR_INPUT_INVALID/,
  );
  assert.throws(
    () => attachPaychainAnchor(built.receipt, { ...DEMO_PAYCHAIN_ANCHOR, anchorRef: "  " }),
    /ANCHOR_INPUT_INVALID/,
  );
});
