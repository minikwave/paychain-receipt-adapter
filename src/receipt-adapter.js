/**
 * PayChain receipt adapter — glue between a PayChain Testnet transfer
 * observation and the chain-agnostic CrossChainReceiptV1 in
 * `@softledgers/verify`.
 *
 * Everything that decides a verdict lives in `@softledgers/verify`:
 *
 *   x402-settlement       grades the settlement reference (S1, section 5.3.3)
 *   x402-payto            checks the payout reached the expected payTo (S2)
 *   block-snapshot        checks the five-field sourceView is complete
 *   softledger-finality   finality state machine (INDETERMINATE is not FAILED)
 *   settlement-asset      only an OFFICIAL asset can be settled
 *   cross-chain-receipt   the CrossChainReceiptV1 schema, payload hash and
 *                         verdict ladder
 *
 * This module only adds what is PayChain-specific: the profile lookup, the
 * mapping of an ERC-20 transfer observation to an execution leg, and the
 * optional anchor leg committed to a PayChain block.
 *
 * Nothing here performs network I/O, reads an environment variable, or moves
 * funds. Every verdict carries actionability false.
 */
import {
  evaluateSettlementReference,
} from "@softledgers/verify/x402-settlement";
import { classifyPayoutDestination } from "@softledgers/verify/x402-payto";
import { isCompleteSourceView } from "@softledgers/verify/block-snapshot";
import { evaluateSettlementAsset } from "@softledgers/verify/settlement-asset";
import {
  CROSS_CHAIN_RECEIPT_SCHEMA,
  crossChainReceiptPayloadHash,
  evaluateCrossChainReceipt,
  validateCrossChainReceipt,
} from "@softledgers/verify/cross-chain-receipt";
import {
  PAYCHAIN_TESTNET_NETWORK,
  PAYCHAIN_TESTNET_PROFILE,
  getChainProfile,
} from "./paychain-profile.js";
import { mapEvmTransferReceipt } from "./evm-transfer.js";

export {
  evaluateCrossChainReceipt,
  validateCrossChainReceipt,
  crossChainReceiptPayloadHash,
  CROSS_CHAIN_RECEIPT_SCHEMA,
};

function sameEvmPrincipal(a, b) {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

/**
 * Finality state from an observation: a reorged block or an unobserved depth
 * is INDETERMINATE (held, never FAILED); a depth short of the policy depth is
 * CAPTURED; only a canonical block at or past the policy depth is SETTLED.
 */
export function finalityStateFromObservation(observation, profile) {
  if (observation.canonical === false) return "INDETERMINATE";
  if (observation.finalityDepth === null || observation.finalityDepth === undefined) {
    return "INDETERMINATE";
  }
  return observation.finalityDepth >= profile.finalityDepth ? "SETTLED" : "CAPTURED";
}

/**
 * Evaluate one normalized transfer observation into a CrossChainReceiptV1
 * execution leg.
 *
 * @param {object} observation normalized observation from mapEvmTransferReceipt
 * @param {{ expectedPayee: string, expectedAmountMinor: string,
 *           expectedPayer?: string }} expectation
 * @param {{ profile?: object }} [options]
 */
export function buildExecutionLeg(observation, expectation, options = {}) {
  if (!observation || typeof observation !== "object") {
    return { ok: false, reason: "invalid_observation", reasons: ["invalid_observation"] };
  }
  const profile = options.profile ?? getChainProfile(observation.network);
  if (!profile) {
    return { ok: false, reason: "unsupported_chain_network", reasons: ["unsupported_chain_network"] };
  }
  if (profile.family !== "eip155") {
    return { ok: false, reason: "evm_profile_required", reasons: ["evm_profile_required"] };
  }
  if (observation.network !== profile.network) {
    return { ok: false, reason: "network_mismatch", reasons: ["network_mismatch"] };
  }
  if (observation.status === "REVERTED") {
    return { ok: false, reason: "transaction_reverted", reasons: ["transaction_reverted"] };
  }
  if (observation.status !== "INCLUDED") {
    return {
      ok: false,
      reason: "transaction_status_invalid",
      reasons: ["transaction_status_invalid"],
    };
  }
  if (!expectation || !expectation.expectedPayee || !expectation.expectedAmountMinor) {
    return {
      ok: false,
      reason: "expectation_required",
      reasons: ["expectedPayee_and_expectedAmountMinor_required"],
    };
  }

  // S1 — x402 settlement reference grader (section 5.3.3). No trimming, no
  // normalization: a non-canonical hash is malformed, never accepted.
  const referenceVerdict = evaluateSettlementReference({
    response: {
      success: true,
      transaction: observation.txHash,
      network: profile.network,
      reference: { type: "tx_hash", value: observation.txHash },
    },
    request: { network: profile.network },
  });
  if (referenceVerdict.referenceGrade !== "accepted") {
    const reason = `reference_${referenceVerdict.referenceGrade}`;
    return {
      ok: false,
      reason,
      referenceVerdict,
      reasons: [reason, referenceVerdict.gradeReason],
    };
  }

  if (
    expectation.expectedPayer !== undefined &&
    !sameEvmPrincipal(observation.from, expectation.expectedPayer)
  ) {
    return {
      ok: false,
      reason: "payer_mismatch",
      referenceVerdict,
      reasons: ["payer_mismatch"],
    };
  }

  // S2 — the transfer must reach the expected payTo, for the expected amount.
  const destination = classifyPayoutDestination({
    expectedPayTo: String(expectation.expectedPayee).toLowerCase(),
    destination: String(observation.to).toLowerCase(),
    amountMinor: observation.amountMinor,
    expectedAmountMinor: expectation.expectedAmountMinor,
  });
  if (destination.verdict !== "matches_payto") {
    return {
      ok: false,
      reason: destination.verdict,
      referenceVerdict,
      reasons: [destination.verdict],
    };
  }

  // Source view — the five fields must all be observed, never assumed.
  if (observation.canonical === null || observation.canonical === undefined) {
    return {
      ok: false,
      reason: "canonical_unknown",
      referenceVerdict,
      reasons: ["canonical_unknown"],
    };
  }
  if (observation.finalityDepth === null || observation.finalityDepth === undefined) {
    return {
      ok: false,
      reason: "finality_depth_unknown",
      referenceVerdict,
      reasons: ["finality_depth_unknown"],
    };
  }
  const sourceView = {
    network: observation.network,
    blockNumber: observation.blockNumber,
    blockHash: observation.blockHash,
    finalityDepth: observation.finalityDepth,
    canonical: observation.canonical,
  };
  if (!isCompleteSourceView(sourceView)) {
    return {
      ok: false,
      reason: "source_view_incomplete",
      referenceVerdict,
      reasons: ["source_view_incomplete"],
    };
  }

  // S0 — finality state. INDETERMINATE is never FAILED.
  const finalityState = finalityStateFromObservation(observation, profile);

  // Officiality guard — TEST and UNOFFICIAL assets are recorded, never settled.
  const asset = observation.asset ?? profile.settlementAsset;
  if (asset.networkId !== profile.network) {
    return {
      ok: false,
      reason: "asset_network_mismatch",
      referenceVerdict,
      reasons: ["asset_network_mismatch"],
    };
  }
  const assetEval = evaluateSettlementAsset(asset);
  if (assetEval.reasons.includes("invalid_descriptor")) {
    return {
      ok: false,
      reason: "asset_descriptor_invalid",
      referenceVerdict,
      reasons: assetEval.reasons,
    };
  }

  const execution = {
    kind: "EXECUTION",
    network: profile.network,
    asset,
    sourceView,
    finalityState,
    reference: {
      type: "tx_hash",
      value: observation.txHash,
      grade: referenceVerdict.referenceGrade,
      gradeReason: referenceVerdict.gradeReason,
      canonicalRule: referenceVerdict.canonicalRule,
    },
    requiredFinalityDepth: profile.finalityDepth,
    transfer: {
      from: observation.from,
      to: observation.to,
      amountMinor: observation.amountMinor,
      decimals: observation.decimals,
    },
    adapterId: `${profile.network}:evm-transfer-log`,
  };

  return {
    ok: true,
    execution,
    finalityState,
    referenceGrade: referenceVerdict.referenceGrade,
    referenceVerdict,
    settlementAssetStatus: assetEval.status,
    assetEligible: assetEval.eligible,
    reasons: assetEval.reasons,
  };
}

/**
 * Build a CrossChainReceiptV1 from an execution leg and an optional settlement
 * leg, with no anchor yet, and evaluate it through the verify core.
 */
export function buildCrossChainReceipt(parts) {
  const receipt = {
    schema: CROSS_CHAIN_RECEIPT_SCHEMA,
    receiptId: parts.receiptId,
    intentId: parts.intentId,
    execution: parts.execution,
    settlement: parts.settlement ?? null,
    anchor: null,
    fundMovementByEvidenceChain: 0,
    crossChainAssetTransferClaimed: false,
  };
  return { receipt, verdict: evaluateCrossChainReceipt(receipt) };
}

/**
 * Attach an optional anchor leg recorded on a PayChain block. The anchor
 * commits to the exact receipt payload hash (which excludes the anchor leg
 * itself); an anchor that commits to anything else is ANCHOR_MISMATCH.
 *
 * @param {object} receipt CrossChainReceiptV1 without an anchor
 * @param {{ anchorRef: string, sourceView: object, finalityState: string,
 *           network?: string }} anchor
 */
export function attachPaychainAnchor(receipt, anchor) {
  if (!isCompleteSourceView(anchor?.sourceView)) {
    throw new Error("ANCHOR_INPUT_INVALID:source_view_incomplete");
  }
  if (typeof anchor?.anchorRef !== "string" || anchor.anchorRef.trim().length === 0) {
    throw new Error("ANCHOR_INPUT_INVALID:anchorRef_required");
  }
  const base = { ...receipt, anchor: null };
  const anchoredPayloadHash = crossChainReceiptPayloadHash(base);
  const withAnchor = {
    ...base,
    anchor: {
      network: anchor.network ?? PAYCHAIN_TESTNET_NETWORK,
      sourceView: anchor.sourceView,
      finalityState: anchor.finalityState,
      anchorRef: anchor.anchorRef,
      anchoredPayloadHash,
    },
  };
  return { receipt: withAnchor, verdict: evaluateCrossChainReceipt(withAnchor) };
}

/**
 * Convenience path used by the demo and tests: raw EVM receipt on PayChain
 * Testnet (or a peer EVM profile) → observation → execution leg → receipt →
 * optional PayChain anchor → verdict.
 */
export function buildPaychainReceiptFromTransfer(input) {
  const profile = input?.profile ?? PAYCHAIN_TESTNET_PROFILE;
  if (!profile || profile.family !== "eip155") {
    return { ok: false, reason: "evm_profile_required", reasons: ["evm_profile_required"] };
  }
  const asset = input.asset ?? profile.settlementAsset;
  const mapped = mapEvmTransferReceipt(input.rawReceipt, { network: profile.network, asset });
  if (!mapped.ok) {
    return { ok: false, reason: mapped.reason, reasons: [mapped.reason] };
  }
  if (mapped.observations.length === 0) {
    return { ok: false, reason: "transfer_log_not_found", reasons: ["transfer_log_not_found"] };
  }
  if (mapped.observations.length > 1) {
    // More than one transfer of the settlement asset in the same receipt is
    // ambiguous: refuse to pick one.
    return { ok: false, reason: "multiple_transfer_logs", reasons: ["multiple_transfer_logs"] };
  }
  const observation = mapped.observations[0];
  const leg = buildExecutionLeg(observation, input.expectation, { profile });
  if (!leg.ok) return leg;

  const built = buildCrossChainReceipt({
    receiptId: input.receiptId,
    intentId: input.intentId,
    execution: leg.execution,
    settlement: input.settlement ?? null,
  });

  let receipt = built.receipt;
  let verdict = built.verdict;
  if (input.anchor) {
    const attached = attachPaychainAnchor(receipt, input.anchor);
    receipt = attached.receipt;
    verdict = attached.verdict;
  }

  return {
    ok: true,
    profile,
    observation,
    execution: leg.execution,
    finalityState: leg.finalityState,
    referenceGrade: leg.referenceGrade,
    settlementAssetStatus: leg.settlementAssetStatus,
    assetEligible: leg.assetEligible,
    receipt,
    verdict,
  };
}
