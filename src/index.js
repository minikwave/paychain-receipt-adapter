/**
 * @softledgers/paychain-receipt-adapter — independent reference receipt
 * adapter for PayChain Testnet (eip155:42472). Apache-2.0.
 *
 *   paychain-profile   chain profiles + settlement asset descriptors
 *   evm-transfer       EVM receipt / ERC-20 Transfer log → observation
 *   receipt-adapter    observation → CrossChainReceiptV1 execution leg,
 *                      optional PayChain anchor leg, verdict via
 *                      @softledgers/verify
 */
export * from "./paychain-profile.js";
export * from "./evm-transfer.js";
export * from "./receipt-adapter.js";
