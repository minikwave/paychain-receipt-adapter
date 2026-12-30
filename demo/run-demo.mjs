#!/usr/bin/env node
/**
 * Offline demo — PayChain Receipt Adapter.
 *
 * Runs with no network, no RPC endpoint, no key and no wallet. All inputs are
 * synthetic (see demo/demo-data.mjs). Every verdict is produced by the
 * neutral `@softledgers/verify` core; this adapter only maps a transfer
 * observation to CrossChainReceiptV1 and attaches the optional anchor leg.
 *
 *   node demo/run-demo.mjs
 */
import assert from "node:assert/strict";
import { evaluateSettlementReference } from "@softledgers/verify/x402-settlement";
import { classifyPayoutDestination } from "@softledgers/verify/x402-payto";
import {
  BASE_NETWORK,
  USD_TEST,
  BASE_USDC,
  evmAddressOf,
  getChainProfile,
} from "../src/paychain-profile.js";
import { buildPaychainReceiptFromTransfer } from "../src/receipt-adapter.js";
import {
  DEMO_AMOUNT_MINOR,
  DEMO_PAYCHAIN_ANCHOR,
  DEMO_PAYEE,
  DEMO_PAYER,
  DEMO_TX_HASH,
  DEMO_TREASURY,
  syntheticTransferReceipt,
} from "./demo-data.mjs";

const out = (text = "") => console.log(text);
const kv = (label, value) => out(`    ${label.padEnd(22)} ${value}`);
const money = (amountMinor, decimals) => {
  const s = String(amountMinor).padStart(decimals + 1, "0");
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
};

out("PayChain Receipt Adapter — offline demo");
out("--------------------------------------------------------------------------------");
out("  neutral core : @softledgers/verify 0.2.0 (zero dependencies, no network)");
out("  network      : PayChain Testnet (eip155:42472) — first-class reference profile");
out("  inputs       : synthetic only (no RPC, no key, no chain data)");
out("");

// ── 1. x402 settlement reference grader on PayChain Testnet ──────────────────
out("[1] x402 settlement reference (section 5.3.3) on PayChain Testnet");
{
  const canonical = evaluateSettlementReference({
    response: {
      success: true,
      transaction: DEMO_TX_HASH,
      network: "eip155:42472",
      reference: { type: "tx_hash", value: DEMO_TX_HASH },
    },
    request: { network: "eip155:42472" },
  });
  const blank = evaluateSettlementReference({
    response: {
      success: true,
      transaction: " ",
      network: "eip155:42472",
      reference: { type: "tx_hash", value: DEMO_TX_HASH },
    },
    request: { network: "eip155:42472" },
  });

  kv("canonical tx_hash", `referenceGrade=${canonical.referenceGrade} gradeReason=${canonical.gradeReason} canonicalRule=${canonical.canonicalRule}`);
  kv("whitespace-only tx", `referenceGrade=${blank.referenceGrade} gradeReason=${blank.gradeReason} outcome=${blank.outcome} hold=${blank.hold}`);

  assert.equal(canonical.referenceGrade, "accepted");
  assert.equal(canonical.canonicalRule, "eip155-tx-hash");
  assert.equal(blank.referenceGrade, "malformed");
  assert.equal(blank.hold, true);
  out("    → a whitespace-only transaction is never repaired into a hash and never accepted.");
}
out("");

// ── 2. x402 payTo destination check ──────────────────────────────────────────
out("[2] x402 payTo destination check");
{
  const reached = classifyPayoutDestination({
    expectedPayTo: DEMO_PAYEE,
    destination: DEMO_PAYEE,
    amountMinor: DEMO_AMOUNT_MINOR,
    expectedAmountMinor: DEMO_AMOUNT_MINOR,
  });
  const redirected = classifyPayoutDestination({
    expectedPayTo: DEMO_PAYEE,
    destination: DEMO_TREASURY,
    amountMinor: DEMO_AMOUNT_MINOR,
    expectedAmountMinor: DEMO_AMOUNT_MINOR,
  });
  kv("paid to expected payTo", `verdict=${reached.verdict} reachesPayTo=${reached.reachesPayTo}`);
  kv("paid to other account", `verdict=${redirected.verdict} reachesPayTo=${redirected.reachesPayTo}`);
  assert.equal(reached.verdict, "matches_payto");
  assert.equal(redirected.verdict, "payout_redirected");
}
out("");

// ── 3. PayChain Testnet USD-TEST receipt → HOLD (SETTLEMENT_ASSET_UNAVAILABLE) ─
out("[3] PayChain Testnet (42472) — USD-TEST transfer, accepted and final");
const usdTestReceipt = syntheticTransferReceipt({
  assetAddress: evmAddressOf(USD_TEST),
});
const usdTest = buildPaychainReceiptFromTransfer({
  receiptId: "rcpt_demo_paychain_usdtest",
  intentId: "intent_demo_paychain_usdtest",
  rawReceipt: usdTestReceipt,
  expectation: {
    expectedPayee: DEMO_PAYEE,
    expectedPayer: DEMO_PAYER,
    expectedAmountMinor: DEMO_AMOUNT_MINOR,
  },
});
assert.equal(usdTest.ok, true);
assert.equal(usdTest.verdict.verdict, "HOLD");
assert.equal(usdTest.verdict.settled, false);
assert.equal(usdTest.verdict.hold, true);
assert.equal(usdTest.verdict.reasons[0], "SETTLEMENT_ASSET_UNAVAILABLE");
{
  const leg = usdTest.execution;
  kv("execution leg", `${leg.network} ${leg.asset.symbol} (officiality=${leg.asset.officiality}, decimals=${leg.asset.decimals})`);
  kv("transfer", `${money(leg.transfer.amountMinor, leg.transfer.decimals)} ${leg.asset.symbol} ${leg.transfer.from.slice(0, 10)}… → ${leg.transfer.to.slice(0, 10)}…`);
  kv("reference", `${leg.reference.type}/${leg.reference.grade} (${leg.reference.canonicalRule})`);
  kv("sourceView", `block ${leg.sourceView.blockNumber} depth ${leg.sourceView.finalityDepth}/${leg.requiredFinalityDepth} canonical=${leg.sourceView.canonical}`);
  kv("finalityState", leg.finalityState);
  kv("asset guard", `${usdTest.settlementAssetStatus} (${usdTest.verdict.reasons[1]})`);
  kv("verdict", usdTest.verdict.verdict);
  kv("reasons", usdTest.verdict.reasons.join(", "));
  kv("flags", `settled=${usdTest.verdict.settled} hold=${usdTest.verdict.hold} anchor=${usdTest.verdict.evidenceAgreement.anchor} fundMovementByEvidenceChain=${usdTest.verdict.fundMovementByEvidenceChain} actionable=${usdTest.verdict.actionable}`);
  kv("receiptPayloadHash", usdTest.verdict.receiptPayloadHash);
}
out("");

// ── 4. same receipt + matching PayChain anchor → still HOLD ──────────────────
out("[4] same PayChain receipt + matching PayChain anchor");
const usdTestAnchored = buildPaychainReceiptFromTransfer({
  receiptId: "rcpt_demo_paychain_usdtest",
  intentId: "intent_demo_paychain_usdtest",
  rawReceipt: usdTestReceipt,
  expectation: {
    expectedPayee: DEMO_PAYEE,
    expectedPayer: DEMO_PAYER,
    expectedAmountMinor: DEMO_AMOUNT_MINOR,
  },
  anchor: DEMO_PAYCHAIN_ANCHOR,
});
assert.equal(usdTestAnchored.ok, true);
assert.equal(usdTestAnchored.verdict.verdict, "HOLD");
assert.equal(usdTestAnchored.verdict.reasons[0], "SETTLEMENT_ASSET_UNAVAILABLE");
assert.equal(
  usdTestAnchored.receipt.anchor.anchoredPayloadHash,
  usdTest.verdict.receiptPayloadHash,
);
{
  const anchor = usdTestAnchored.receipt.anchor;
  kv("anchor", `${anchor.network} ${anchor.anchorRef} finalityState=${anchor.finalityState}`);
  kv("anchoredPayloadHash", anchor.anchoredPayloadHash);
  kv("anchor agreement", `${usdTestAnchored.verdict.evidenceAgreement.anchor} (not reached: the asset guard holds first)`);
  kv("verdict", `${usdTestAnchored.verdict.verdict} (${usdTestAnchored.verdict.reasons.join(", ")})`);
  out("    → the anchor leg is attached and commits to this exact receipt payload hash,");
  out("      but a matching anchor cannot turn a TEST asset into a settled payment.");
}
out("");

// ── 5. contrast: OFFICIAL stablecoin on Base + PayChain anchor → SETTLED ─────
out("[5] contrast — OFFICIAL stablecoin (USDC on Base, eip155:8453)");
const baseProfile = getChainProfile(BASE_NETWORK);
const baseReceipt = syntheticTransferReceipt({
  assetAddress: evmAddressOf(BASE_USDC),
});
const baseNoAnchor = buildPaychainReceiptFromTransfer({
  profile: baseProfile,
  receiptId: "rcpt_demo_base_usdc",
  intentId: "intent_demo_base_usdc",
  rawReceipt: baseReceipt,
  expectation: {
    expectedPayee: DEMO_PAYEE,
    expectedPayer: DEMO_PAYER,
    expectedAmountMinor: DEMO_AMOUNT_MINOR,
  },
});
const baseAnchored = buildPaychainReceiptFromTransfer({
  profile: baseProfile,
  receiptId: "rcpt_demo_base_usdc",
  intentId: "intent_demo_base_usdc",
  rawReceipt: baseReceipt,
  expectation: {
    expectedPayee: DEMO_PAYEE,
    expectedPayer: DEMO_PAYER,
    expectedAmountMinor: DEMO_AMOUNT_MINOR,
  },
  anchor: DEMO_PAYCHAIN_ANCHOR,
});
assert.equal(baseNoAnchor.ok, true);
assert.equal(baseAnchored.ok, true);
assert.equal(baseNoAnchor.verdict.verdict, "RECONCILED");
assert.equal(baseAnchored.verdict.verdict, "SETTLED");
assert.equal(baseAnchored.verdict.evidenceAgreement.anchor, "MATCH");
{
  kv("execution leg", `${baseAnchored.execution.network} ${baseAnchored.execution.asset.symbol} (officiality=${baseAnchored.execution.asset.officiality})`);
  kv("asset guard", `${baseAnchored.settlementAssetStatus} (officiality=OFFICIAL)`);
  kv("a. no anchor", `verdict=${baseNoAnchor.verdict.verdict} anchor=${baseNoAnchor.verdict.evidenceAgreement.anchor} settled=${baseNoAnchor.verdict.settled} hold=${baseNoAnchor.verdict.hold}`);
  kv("b. PayChain anchor", `verdict=${baseAnchored.verdict.verdict} anchor=${baseAnchored.verdict.evidenceAgreement.anchor} settled=${baseAnchored.verdict.settled} hold=${baseAnchored.verdict.hold}`);
  out("    → execution happens where the OFFICIAL asset lives; PayChain records the anchor, not the funds.");
  out("      fundMovementByEvidenceChain stays 0 and crossChainAssetTransferClaimed stays false.");
}
out("");

// ── 6. counterfactual: the same 42472 leg with an OFFICIAL officiality ───────
out("[6] counterfactual — the same 42472 execution leg with officiality OFFICIAL");
out("    (no official stablecoin is issued on PayChain Testnet today; USD-TEST is a test asset.");
out("     only the descriptor's officiality is flipped, to show which input the guard reads.)");
const counterfactualAsset = {
  ...USD_TEST,
  officiality: "OFFICIAL",
  registrySource: "counterfactual-demo-only",
};
const counterfactual = buildPaychainReceiptFromTransfer({
  receiptId: "rcpt_demo_paychain_officialif",
  intentId: "intent_demo_paychain_officialif",
  rawReceipt: usdTestReceipt,
  asset: counterfactualAsset,
  expectation: {
    expectedPayee: DEMO_PAYEE,
    expectedPayer: DEMO_PAYER,
    expectedAmountMinor: DEMO_AMOUNT_MINOR,
  },
  anchor: DEMO_PAYCHAIN_ANCHOR,
});
assert.equal(counterfactual.ok, true);
assert.equal(counterfactual.verdict.verdict, "SETTLED");
assert.equal(counterfactual.settlementAssetStatus, "SETTLEMENT_ASSET_READY");
{
  kv("asset guard", `${counterfactual.settlementAssetStatus} (officiality=${counterfactual.execution.asset.officiality})`);
  kv("with PayChain anchor", `verdict=${counterfactual.verdict.verdict} anchor=${counterfactual.verdict.evidenceAgreement.anchor} settled=${counterfactual.verdict.settled}`);
  out("    → the chain id alone does not settle or hold a payment: the asset registry's officiality does.");
}
out("");

// ── summary ──────────────────────────────────────────────────────────────────
out("Summary");
out("--------------------------------------------------------------------------------");
const rows = [
  ["PayChain Testnet USD-TEST, no anchor", usdTest.verdict],
  ["PayChain Testnet USD-TEST + anchor attached", usdTestAnchored.verdict],
  ["Base USDC, no anchor", baseNoAnchor.verdict],
  ["Base USDC + PayChain anchor MATCH", baseAnchored.verdict],
  ["counterfactual 42472 OFFICIAL + anchor MATCH", counterfactual.verdict],
];
for (const [label, verdict] of rows) {
  const reason = verdict.reasons.length > 0 ? verdict.reasons[0] : "—";
  out(`  ${label.padEnd(46)} ${verdict.verdict.padEnd(10)} ${reason}`);
}
out("");
out("All demo assertions passed.");
