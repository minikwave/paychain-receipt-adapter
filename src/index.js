/**
 * @softledgers/paychain-receipt-adapter — PayChain v2: a SoftLedger-based,
 * standards-compatible payment and settlement receipt layer. Apache-2.0.
 *
 *   paychain-profile   chain profiles + settlement asset descriptors
 *   evm-transfer       EVM receipt / ERC-20 Transfer log → observation
 *   receipt-adapter    observation → CrossChainReceiptV1 execution leg,
 *                      optional PayChain anchor leg, verdict via
 *                      @softledgers/verify
 *   standard-receipt   x402 · MPP · A2A · UCP → one StandardReceiptV2 envelope
 *                      with recipient binding, revocation promptness and
 *                      end-of-block anchor layers
 *   bounded-reader     permit-bounded wrapper around a caller-supplied block reader
 */
export * from "./paychain-profile.js";
export * from "./evm-transfer.js";
export * from "./receipt-adapter.js";
export * from "./standard-receipt.js";
export * from "./bounded-reader.js";
