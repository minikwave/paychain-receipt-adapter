/**
 * Standard receipt v2 — one compatible receipt envelope across x402, MPP,
 * A2A and UCP.
 *
 * Each standard has its own challenge and credential vocabulary, but the
 * decision a payer or auditor needs is the same one:
 *
 *   - is the recipient expected for this (realm, paymentMethod, network)?
 *     → `evaluateExpectedRecipient` from `@softledgers/verify/mpp-binding`
 *       (key separation, method-specific state comparison, `NOT_EVALUABLE`
 *       for an uncompleted check, first-payment `require-published-binding`
 *       must NAME the recipient, declined recipient → no credential)
 *   - was the authorization revocation applied promptly?
 *     → `evaluateRevocationPromptness` (`nti.revocation.promptness/1`,
 *       ordering prerequisite, missing time is never zero delay)
 *   - is the storage snapshot anchored at the end of block N?
 *     → `isValidEndOfBlockAnchor` (block N+1, txIndex 0)
 *   - did the execution transfer settle?
 *     → `buildPaychainReceiptFromTransfer` → CrossChainReceiptV1 verdict
 *
 * The envelope embeds the standard-independent `CrossChainReceiptV1` as
 * `receipt` and carries the layer verdicts beside it. `actionable` is always
 * false and no cross-chain asset transfer is claimed.
 *
 * Nothing here performs network I/O, reads an environment variable, or moves
 * funds.
 */
import {
  evaluateExpectedRecipient,
  MPP_BINDING_SCHEMA,
} from "@softledgers/verify/mpp-binding";
import {
  evaluateRevocationPromptness,
  NTI_PROMPTNESS_PROFILE,
} from "@softledgers/verify/nti-revocation-promptness";
import { isValidEndOfBlockAnchor } from "@softledgers/verify/block-snapshot";
import { buildPaychainReceiptFromTransfer } from "./receipt-adapter.js";
import { describeX402Resource } from "./x402-resource.js";

export const STANDARD_RECEIPT_SCHEMA = "softledger.standard-receipt.v2";

export const PAYMENT_STANDARDS = Object.freeze(["x402", "MPP", "A2A", "UCP"]);

export const STANDARD_VERDICT = Object.freeze({
  SETTLED: "SETTLED",
  RECONCILED: "RECONCILED",
  HOLD: "HOLD",
  FAILED: "FAILED",
  NOT_EVALUABLE: "NOT_EVALUABLE",
});

export const STANDARD_RECEIPT_REASON = Object.freeze({
  UNSUPPORTED_STANDARD: "UNSUPPORTED_STANDARD",
  RECIPIENT_BINDING_NOT_EXPECTED: "RECIPIENT_BINDING_NOT_EXPECTED",
  RECIPIENT_BINDING_NOT_EVALUABLE: "RECIPIENT_BINDING_NOT_EVALUABLE",
  TRANSFER_INPUT_REQUIRED: "TRANSFER_INPUT_REQUIRED",
  REVOCATION_PROMPTNESS_FAIL: "REVOCATION_PROMPTNESS_FAIL",
  REVOCATION_PROMPTNESS_ALLOW_CONDITIONAL:
    "REVOCATION_PROMPTNESS_ALLOW_CONDITIONAL",
  REVOCATION_PROMPTNESS_NOT_EVALUABLE: "REVOCATION_PROMPTNESS_NOT_EVALUABLE",
  END_OF_BLOCK_ANCHOR_INVALID: "END_OF_BLOCK_ANCHOR_INVALID",
  END_OF_BLOCK_ANCHOR_MISMATCH: "END_OF_BLOCK_ANCHOR_MISMATCH",
});

/**
 * How each standard names the canonical fields. These are descriptive labels
 * for the mapping, not wire-format claims; the caller always supplies the
 * normalized observation.
 */
export const STANDARD_ADAPTER_PROFILES = Object.freeze({
  x402: Object.freeze({
    standard: "x402",
    label: "x402 payment-required challenge",
    challengeField: "payment-required challenge",
    credentialField: "x402 payment credential",
    recipientField: "payTo",
    defaultPaymentMethod: "x402",
  }),
  MPP: Object.freeze({
    standard: "MPP",
    label: "MPP Payment challenge",
    challengeField: "Payment challenge",
    credentialField: "Payment credential",
    recipientField: "recipient",
    defaultPaymentMethod: null,
  }),
  A2A: Object.freeze({
    standard: "A2A",
    label: "A2A task payment through the x402 extension",
    challengeField: "task payment request",
    credentialField: "task payment credential",
    recipientField: "payTo",
    defaultPaymentMethod: "a2a-x402",
  }),
  UCP: Object.freeze({
    standard: "UCP",
    label: "UCP checkout payment handler",
    challengeField: "checkout payment request",
    credentialField: "checkout payment credential",
    recipientField: "payee",
    defaultPaymentMethod: "ucp-checkout",
  }),
});

const TRANSFER_FAILURE_NOT_EVALUABLE = new Set([
  "invalid_observation",
  "unsupported_chain_network",
  "evm_profile_required",
  "network_mismatch",
  "expectation_required",
  "asset_network_mismatch",
  "asset_descriptor_invalid",
  "canonical_unknown",
  "finality_depth_unknown",
  "source_view_incomplete",
  "invalid_receipt",
  "invalid_asset_descriptor",
  "invalid_transaction_hash",
  "invalid_status",
  "invalid_block_number",
  "block_hash_required",
  "receipt_logs_missing",
  "invalid_transfer_log",
]);

/** Canonical standard label: "x402", "MPP", "A2A" or "UCP"; null otherwise. */
export function canonicalStandard(value) {
  if (typeof value !== "string") return null;
  return (
    PAYMENT_STANDARDS.find(
      (standard) => standard.toLowerCase() === value.toLowerCase(),
    ) ?? null
  );
}

/**
 * Evaluate only the recipient-binding layer for a standard. Defaults the
 * payment method from the standard profile when the caller omits it (MPP has
 * no default: its paymentMethod comes from the challenge).
 */
export function evaluateStandardBinding(standard, bindingInput = {}) {
  const canonical = canonicalStandard(standard);
  if (!canonical) {
    return {
      ok: false,
      standard: null,
      profile: null,
      input: null,
      verdict: null,
      reason: STANDARD_RECEIPT_REASON.UNSUPPORTED_STANDARD,
    };
  }
  const profile = STANDARD_ADAPTER_PROFILES[canonical];
  const input = { ...(bindingInput ?? {}) };
  if (input.paymentMethod === undefined && profile.defaultPaymentMethod) {
    input.paymentMethod = profile.defaultPaymentMethod;
  }
  const verdict = evaluateExpectedRecipient(input);
  return { ok: true, standard: canonical, profile, input, verdict };
}

function profileView(profile) {
  if (!profile) return null;
  return {
    standard: profile.standard,
    label: profile.label,
    challengeField: profile.challengeField,
    credentialField: profile.credentialField,
    recipientField: profile.recipientField,
    defaultPaymentMethod: profile.defaultPaymentMethod,
  };
}

function envelope(parts) {
  const {
    standard = null,
    profile = null,
    bindingInput = null,
    recipientBinding = null,
    resourceBinding = null,
    revocationPromptness = null,
    endOfBlockAnchor = null,
    endOfBlockAnchorStatus = "ABSENT",
    receipt = null,
    receiptVerdict = null,
    verdict,
    reasons = [],
  } = parts;
  const paymentMethod =
    bindingInput?.paymentMethod ?? profile?.defaultPaymentMethod ?? null;
  return {
    schema: STANDARD_RECEIPT_SCHEMA,
    standard,
    standardProfile: profileView(profile),
    realm: bindingInput?.realm ?? null,
    paymentMethod,
    network: bindingInput?.network ?? null,
    // x402 PR #5011: the resource is recorded as supplied (never normalized)
    // and an MCP tool identity is built from the first-# base plus the
    // extension toolName. null when the binding carries no resource.
    resourceBinding,
    verdict,
    settled: verdict === STANDARD_VERDICT.SETTLED,
    hold: verdict === STANDARD_VERDICT.HOLD,
    failed: verdict === STANDARD_VERDICT.FAILED,
    notEvaluable: verdict === STANDARD_VERDICT.NOT_EVALUABLE,
    reasons: [...new Set(reasons.filter((reason) => typeof reason === "string" && reason.length > 0))],
    credential: recipientBinding?.credential ?? "NOT_PERMITTED",
    recipientBinding,
    revocationPromptness,
    revocationLayer: revocationPromptness
      ? revocationPromptness.verdict
      : "NOT_APPLICABLE",
    endOfBlockAnchor:
      endOfBlockAnchorStatus === "VALID" ? endOfBlockAnchor : null,
    endOfBlockAnchorStatus,
    receipt,
    receiptVerdict,
    compatibility: {
      schema: STANDARD_RECEIPT_SCHEMA,
      standards: [...PAYMENT_STANDARDS],
      canonicalReceiptSchema:
        receipt?.schema ?? "softledger.cross-chain-receipt.v1",
      recipientBindingSchema:
        recipientBinding?.schema ?? MPP_BINDING_SCHEMA,
      revocationProfile:
        revocationPromptness?.profile ?? NTI_PROMPTNESS_PROFILE,
      verdictVocabulary: Object.values(STANDARD_VERDICT),
    },
    actionable: false,
    fundMovementByEvidenceChain: 0,
    crossChainAssetTransferClaimed: false,
  };
}

/**
 * Build one standard-compatible receipt envelope.
 *
 * @param {{
 *   standard: "x402" | "MPP" | "A2A" | "UCP" | string,
 *   binding: object,
 *   transfer?: object,
 *   revocation?: object,
 *   endOfBlockAnchor?: object
 * }} input
 */
export function buildStandardReceipt(input) {
  const binding = evaluateStandardBinding(input?.standard, input?.binding);
  if (!binding.ok) {
    return envelope({
      standard: typeof input?.standard === "string" ? input.standard : null,
      verdict: STANDARD_VERDICT.NOT_EVALUABLE,
      reasons: [
        STANDARD_RECEIPT_REASON.UNSUPPORTED_STANDARD,
        `standard:${String(input?.standard ?? null)}`,
      ],
    });
  }
  const { standard, profile, input: bindingInput, verdict: recipientBinding } =
    binding;
  const resourceBinding =
    standard === "x402" &&
    (typeof bindingInput?.resource === "string" ||
      (bindingInput?.resource &&
        typeof bindingInput.resource === "object" &&
        !Array.isArray(bindingInput.resource)))
      ? describeX402Resource(
          typeof bindingInput.resource === "string" &&
            bindingInput.resourceType !== undefined
            ? {
                resource: bindingInput.resource,
                type: bindingInput.resourceType,
                extensions: bindingInput.resourceExtensions,
              }
            : bindingInput.resource,
        )
      : null;

  const revocationPromptness =
    input?.revocation !== undefined && input?.revocation !== null
      ? evaluateRevocationPromptness(input.revocation)
      : null;

  // Declined recipient → no credential, no transfer evaluation.
  if (recipientBinding.decision !== "EXPECTED") {
    const notEvaluable =
      recipientBinding.decision === "NOT_EVALUABLE";
    return envelope({
      standard,
      profile,
      bindingInput,
      recipientBinding,
      resourceBinding,
      revocationPromptness,
      verdict: notEvaluable
        ? STANDARD_VERDICT.NOT_EVALUABLE
        : STANDARD_VERDICT.HOLD,
      reasons: [
        notEvaluable
          ? STANDARD_RECEIPT_REASON.RECIPIENT_BINDING_NOT_EVALUABLE
          : STANDARD_RECEIPT_REASON.RECIPIENT_BINDING_NOT_EXPECTED,
        recipientBinding.reason,
      ],
    });
  }

  if (!input?.transfer || typeof input.transfer !== "object") {
    return envelope({
      standard,
      profile,
      bindingInput,
      recipientBinding,
      resourceBinding,
      revocationPromptness,
      verdict: STANDARD_VERDICT.NOT_EVALUABLE,
      reasons: [STANDARD_RECEIPT_REASON.TRANSFER_INPUT_REQUIRED],
    });
  }

  const built = buildPaychainReceiptFromTransfer(input.transfer);
  if (!built.ok) {
    const notEvaluable = TRANSFER_FAILURE_NOT_EVALUABLE.has(built.reason);
    return envelope({
      standard,
      profile,
      bindingInput,
      recipientBinding,
      resourceBinding,
      revocationPromptness,
      verdict: notEvaluable
        ? STANDARD_VERDICT.NOT_EVALUABLE
        : STANDARD_VERDICT.HOLD,
      reasons: [built.reason, ...(built.reasons ?? [])],
    });
  }

  let anchorStatus = "ABSENT";
  let anchor = null;
  let anchorIssue = null;
  if (input.endOfBlockAnchor !== undefined && input.endOfBlockAnchor !== null) {
    const candidate = input.endOfBlockAnchor;
    if (!isValidEndOfBlockAnchor(candidate)) {
      anchorStatus = "INVALID";
      anchorIssue = {
        level: STANDARD_VERDICT.NOT_EVALUABLE,
        reason: STANDARD_RECEIPT_REASON.END_OF_BLOCK_ANCHOR_INVALID,
      };
    } else if (
      candidate.network !== built.execution.network ||
      candidate.snapshotBlockNumber !== built.execution.sourceView.blockNumber
    ) {
      anchorStatus = "MISMATCH";
      anchorIssue = {
        level: STANDARD_VERDICT.HOLD,
        reason: STANDARD_RECEIPT_REASON.END_OF_BLOCK_ANCHOR_MISMATCH,
      };
    } else {
      anchorStatus = "VALID";
      anchor = candidate;
    }
  }

  const receiptVerdict = built.verdict;
  const reasons = [...(receiptVerdict.reasons ?? [])];
  const layerIssues = [];
  if (revocationPromptness && revocationPromptness.verdict !== "PASS") {
    if (revocationPromptness.verdict === "FAIL") {
      layerIssues.push({
        level: STANDARD_VERDICT.HOLD,
        reason: STANDARD_RECEIPT_REASON.REVOCATION_PROMPTNESS_FAIL,
        detail: revocationPromptness.reason,
      });
    } else if (revocationPromptness.verdict === "ALLOW_CONDITIONAL") {
      layerIssues.push({
        level: STANDARD_VERDICT.HOLD,
        reason: STANDARD_RECEIPT_REASON.REVOCATION_PROMPTNESS_ALLOW_CONDITIONAL,
        detail: revocationPromptness.reason,
      });
    } else {
      layerIssues.push({
        level: STANDARD_VERDICT.NOT_EVALUABLE,
        reason: STANDARD_RECEIPT_REASON.REVOCATION_PROMPTNESS_NOT_EVALUABLE,
        detail: revocationPromptness.reason,
      });
    }
  }
  if (anchorIssue) layerIssues.push(anchorIssue);

  let verdict = receiptVerdict.verdict;
  const hasNotEvaluableIssue = layerIssues.some(
    (issue) => issue.level === STANDARD_VERDICT.NOT_EVALUABLE,
  );
  if (
    (verdict === STANDARD_VERDICT.RECONCILED ||
      verdict === STANDARD_VERDICT.SETTLED) &&
    layerIssues.length > 0
  ) {
    verdict = hasNotEvaluableIssue
      ? STANDARD_VERDICT.NOT_EVALUABLE
      : STANDARD_VERDICT.HOLD;
  } else if (verdict === STANDARD_VERDICT.HOLD && hasNotEvaluableIssue) {
    // A receipt that is already held stays held; the layer reason is kept.
    verdict = STANDARD_VERDICT.HOLD;
  }
  for (const issue of layerIssues) {
    reasons.push(issue.reason, ...(issue.detail ? [issue.detail] : []));
  }

  return envelope({
    standard,
    profile,
    bindingInput,
    recipientBinding,
    resourceBinding,
    revocationPromptness,
    endOfBlockAnchor: anchor,
    endOfBlockAnchorStatus: anchorStatus,
    receipt: built.receipt,
    receiptVerdict,
    verdict,
    reasons,
  });
}
