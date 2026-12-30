/**
 * EVM ERC-20 Transfer log → normalized transfer observation.
 *
 * Pure function: it takes a caller-supplied transaction receipt object (the
 * shape an EVM `eth_getTransactionReceipt` returns, plus the two fields a
 * block lookup adds: `canonical` and `confirmations`/`finalityDepth`) and
 * returns observations. It performs no network I/O and reads no environment.
 *
 * Only a non-removed log emitted by the expected token contract with the
 * ERC-20 `Transfer(address,address,uint256)` topic is mapped. Everything
 * else in the receipt is ignored.
 */
import { isEvmTransactionHash } from "@softledgers/verify/x402-settlement";
import { evmAddressOf } from "./paychain-profile.js";

/** keccak256("Transfer(address,address,uint256)") */
export const ERC20_TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export function normalizeHexNumber(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === "string") {
    if (/^0x[0-9a-fA-F]+$/.test(value)) {
      const n = Number.parseInt(value, 16);
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    }
    if (/^(0|[1-9][0-9]{0,15})$/.test(value)) {
      const n = Number(value);
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    }
  }
  return null;
}

function normalizeDepth(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function topicToAddress(topic) {
  if (typeof topic !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(topic)) {
    return null;
  }
  return `0x${topic.slice(-40)}`.toLowerCase();
}

function statusIncluded(status) {
  if (status === true || status === "success" || status === "0x1" || status === "0x01") {
    return true;
  }
  if (status === false || status === "reverted" || status === "0x0" || status === "0x00") {
    return false;
  }
  return null;
}

/**
 * Map a raw EVM transaction receipt to transfer observations for one token.
 *
 * @param {unknown} raw transaction receipt
 * @param {{ network: string, asset: object, canonical?: boolean | null,
 *           finalityDepth?: number | null }} options
 * @returns {{ ok: true, observations: object[] } | { ok: false, reason: string }}
 */
export function mapEvmTransferReceipt(raw, options) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "invalid_receipt" };
  }
  const asset = options?.asset;
  const assetAddress = evmAddressOf(asset);
  if (!assetAddress || !Number.isInteger(asset?.decimals)) {
    return { ok: false, reason: "invalid_asset_descriptor" };
  }
  if (typeof options?.network !== "string" || asset.networkId !== options.network) {
    return { ok: false, reason: "asset_network_mismatch" };
  }

  const receipt = raw;
  const txHash = receipt.transactionHash ?? receipt.hash;
  if (!isEvmTransactionHash(txHash)) {
    return { ok: false, reason: "invalid_transaction_hash" };
  }
  const included = statusIncluded(receipt.status);
  if (included === null) {
    return { ok: false, reason: "invalid_status" };
  }
  const blockNumber = normalizeHexNumber(receipt.blockNumber);
  if (blockNumber === null) {
    return { ok: false, reason: "invalid_block_number" };
  }
  if (typeof receipt.blockHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(receipt.blockHash)) {
    return { ok: false, reason: "block_hash_required" };
  }
  const canonical =
    typeof receipt.canonical === "boolean" ? receipt.canonical : (options.canonical ?? null);
  const finalityDepth =
    normalizeDepth(receipt.finalityDepth ?? receipt.confirmations) ??
    normalizeDepth(options.finalityDepth ?? null);

  if (!included) {
    return {
      ok: true,
      observations: [
        {
          network: options.network,
          txHash,
          status: "REVERTED",
          blockNumber,
          blockHash: receipt.blockHash,
          canonical,
          finalityDepth,
          from: "",
          to: "",
          amountMinor: "0",
          decimals: asset.decimals,
          asset,
        },
      ],
    };
  }

  if (!Array.isArray(receipt.logs)) {
    return { ok: false, reason: "receipt_logs_missing" };
  }

  const observations = [];
  for (const log of receipt.logs) {
    if (!log || typeof log !== "object") continue;
    if (log.removed === true) continue;
    if (typeof log.address !== "string" || log.address.toLowerCase() !== assetAddress) {
      continue;
    }
    if (!Array.isArray(log.topics) || log.topics.length !== 3) continue;
    if (String(log.topics[0]).toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;
    const from = topicToAddress(log.topics[1]);
    const to = topicToAddress(log.topics[2]);
    if (typeof log.data !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(log.data)) {
      return { ok: false, reason: "invalid_transfer_log" };
    }
    if (!from || !to) {
      return { ok: false, reason: "invalid_transfer_log" };
    }
    const logIndex = normalizeHexNumber(log.logIndex);
    observations.push({
      network: options.network,
      txHash,
      status: "INCLUDED",
      blockNumber,
      blockHash: receipt.blockHash,
      canonical,
      finalityDepth,
      from,
      to,
      amountMinor: BigInt(log.data).toString(),
      decimals: asset.decimals,
      asset,
      ...(logIndex !== null ? { logIndex } : {}),
    });
  }
  return { ok: true, observations };
}
