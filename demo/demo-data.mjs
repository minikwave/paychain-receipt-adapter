/**
 * Synthetic demo inputs.
 *
 * Every identifier below is built from repeated hex bytes so the offline demo
 * is reproducible. None of it is on-chain data: the demo does not connect to
 * any network and does not claim any real transaction or balance.
 */
import { ERC20_TRANSFER_TOPIC } from "../src/evm-transfer.js";
import { PAYCHAIN_TESTNET_NETWORK } from "../src/paychain-profile.js";

export const DEMO_TX_HASH = "0x" + "ab".repeat(32);
export const DEMO_BLOCK_HASH = "0x" + "cd".repeat(32);
export const DEMO_ANCHOR_BLOCK_HASH = "0x" + "de".repeat(32);
export const DEMO_PAYER = "0x" + "11".repeat(20);
export const DEMO_PAYEE = "0x" + "2a".repeat(20);
export const DEMO_TREASURY = "0x" + "33".repeat(20);
export const DEMO_BLOCK_NUMBER = 21000000;
export const DEMO_ANCHOR_BLOCK_NUMBER = 21000005;
/** 10.000000 at six decimals. */
export const DEMO_AMOUNT_MINOR = "10000000";

function pad32(address) {
  return "0x" + "0".repeat(24) + address.slice(2).toLowerCase();
}

/**
 * Build a synthetic EVM transaction receipt carrying one ERC-20 Transfer log
 * for the given token contract address.
 */
export function syntheticTransferReceipt({
  assetAddress,
  amountMinor = DEMO_AMOUNT_MINOR,
  from = DEMO_PAYER,
  to = DEMO_PAYEE,
  txHash = DEMO_TX_HASH,
  blockNumber = DEMO_BLOCK_NUMBER,
  blockHash = DEMO_BLOCK_HASH,
  confirmations = 12,
  canonical = true,
  status = "success",
  logs,
} = {}) {
  const transferLog = {
    address: assetAddress,
    topics: [ERC20_TRANSFER_TOPIC, pad32(from), pad32(to)],
    data: "0x" + BigInt(amountMinor).toString(16).padStart(64, "0"),
    logIndex: "0x0",
    removed: false,
  };
  return {
    transactionHash: txHash,
    status,
    blockNumber: "0x" + blockNumber.toString(16),
    blockHash,
    confirmations,
    canonical,
    logs: logs ?? [transferLog],
  };
}

/** Anchor leg recorded on a PayChain Testnet block (synthetic). */
export const DEMO_PAYCHAIN_ANCHOR = Object.freeze({
  anchorRef: "anchor:demo-receipt-1",
  network: PAYCHAIN_TESTNET_NETWORK,
  sourceView: Object.freeze({
    network: PAYCHAIN_TESTNET_NETWORK,
    blockNumber: DEMO_ANCHOR_BLOCK_NUMBER,
    blockHash: DEMO_ANCHOR_BLOCK_HASH,
    finalityDepth: 12,
    canonical: true,
  }),
  finalityState: "SETTLED",
});
