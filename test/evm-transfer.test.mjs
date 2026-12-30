import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ERC20_TRANSFER_TOPIC,
  normalizeHexNumber,
  mapEvmTransferReceipt,
} from "../src/evm-transfer.js";
import { USD_TEST, BASE_USDC, evmAddressOf } from "../src/paychain-profile.js";
import {
  DEMO_AMOUNT_MINOR,
  DEMO_BLOCK_HASH,
  DEMO_BLOCK_NUMBER,
  DEMO_PAYEE,
  DEMO_PAYER,
  DEMO_TX_HASH,
  syntheticTransferReceipt,
} from "../demo/demo-data.mjs";

const USD_TEST_ADDRESS = evmAddressOf(USD_TEST);
const BASE_USDC_ADDRESS = evmAddressOf(BASE_USDC);

function map(raw, asset = USD_TEST) {
  return mapEvmTransferReceipt(raw, { network: asset.networkId, asset });
}

test("maps an ERC-20 Transfer log to a normalized INCLUDED observation", () => {
  const raw = syntheticTransferReceipt({ assetAddress: USD_TEST_ADDRESS });
  const mapped = map(raw);
  assert.equal(mapped.ok, true);
  assert.equal(mapped.observations.length, 1);
  const obs = mapped.observations[0];
  assert.equal(obs.network, "eip155:42472");
  assert.equal(obs.txHash, DEMO_TX_HASH);
  assert.equal(obs.status, "INCLUDED");
  assert.equal(obs.blockNumber, DEMO_BLOCK_NUMBER);
  assert.equal(obs.blockHash, DEMO_BLOCK_HASH);
  assert.equal(obs.canonical, true);
  assert.equal(obs.finalityDepth, 12);
  assert.equal(obs.from, DEMO_PAYER);
  assert.equal(obs.to, DEMO_PAYEE);
  assert.equal(obs.amountMinor, DEMO_AMOUNT_MINOR);
  assert.equal(obs.decimals, 6);
  assert.equal(obs.logIndex, 0);
  assert.equal(obs.asset, USD_TEST);
});

test("ignores logs of other tokens, removed logs and logs with a different topic", () => {
  const valid = syntheticTransferReceipt({ assetAddress: USD_TEST_ADDRESS }).logs[0];
  const otherToken = { ...valid, address: BASE_USDC_ADDRESS };
  const removed = { ...valid, removed: true };
  const wrongTopic = {
    ...valid,
    topics: ["0x" + "00".repeat(32), valid.topics[1], valid.topics[2]],
  };
  const shortTopics = { ...valid, topics: valid.topics.slice(0, 2) };

  const mixed = syntheticTransferReceipt({
    assetAddress: USD_TEST_ADDRESS,
    logs: [otherToken, removed, wrongTopic, shortTopics, valid],
  });
  const mapped = map(mixed);
  assert.equal(mapped.ok, true);
  assert.equal(mapped.observations.length, 1);
  assert.equal(mapped.observations[0].to, DEMO_PAYEE);

  const none = syntheticTransferReceipt({
    assetAddress: USD_TEST_ADDRESS,
    logs: [otherToken, removed],
  });
  const mappedNone = map(none);
  assert.equal(mappedNone.ok, true);
  assert.deepEqual(mappedNone.observations, []);
});

test("a reverted transaction maps to a REVERTED observation, never INCLUDED", () => {
  const raw = syntheticTransferReceipt({
    assetAddress: USD_TEST_ADDRESS,
    status: "0x0",
  });
  const mapped = map(raw);
  assert.equal(mapped.ok, true);
  assert.equal(mapped.observations.length, 1);
  assert.equal(mapped.observations[0].status, "REVERTED");
  assert.equal(mapped.observations[0].from, "");
  assert.equal(mapped.observations[0].to, "");
  assert.equal(mapped.observations[0].amountMinor, "0");
});

test("unobserved canonicality or finality depth stays null (fail-closed later)", () => {
  const raw = syntheticTransferReceipt({ assetAddress: USD_TEST_ADDRESS });
  delete raw.canonical;
  delete raw.confirmations;
  const mapped = map(raw);
  assert.equal(mapped.ok, true);
  assert.equal(mapped.observations[0].canonical, null);
  assert.equal(mapped.observations[0].finalityDepth, null);

  // Extra context from a block lookup can fill the same two fields.
  const filled = mapEvmTransferReceipt(raw, {
    network: USD_TEST.networkId,
    asset: USD_TEST,
    canonical: true,
    finalityDepth: 4,
  });
  assert.equal(filled.observations[0].canonical, true);
  assert.equal(filled.observations[0].finalityDepth, 4);
});

test("rejects malformed receipts and mismatched assets", () => {
  assert.equal(map(null).reason, "invalid_receipt");
  assert.equal(
    map(syntheticTransferReceipt({ assetAddress: USD_TEST_ADDRESS, txHash: "0x1234" })).reason,
    "invalid_transaction_hash",
  );
  assert.equal(
    map(syntheticTransferReceipt({ assetAddress: USD_TEST_ADDRESS, status: "weird" })).reason,
    "invalid_status",
  );
  const noBlockHash = syntheticTransferReceipt({ assetAddress: USD_TEST_ADDRESS });
  delete noBlockHash.blockHash;
  assert.equal(map(noBlockHash).reason, "block_hash_required");
  assert.equal(
    map(syntheticTransferReceipt({ assetAddress: USD_TEST_ADDRESS, blockNumber: -1 })).reason,
    "invalid_block_number",
  );

  // USD-TEST receipt evaluated against the Base profile is an asset mismatch.
  const raw = syntheticTransferReceipt({ assetAddress: USD_TEST_ADDRESS });
  const mismatched = mapEvmTransferReceipt(raw, {
    network: "eip155:8453",
    asset: USD_TEST,
  });
  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.reason, "asset_network_mismatch");

  const invalidAsset = mapEvmTransferReceipt(raw, {
    network: "eip155:42472",
    asset: { ...USD_TEST, assetId: "not-an-asset-id" },
  });
  assert.equal(invalidAsset.ok, false);
  assert.equal(invalidAsset.reason, "invalid_asset_descriptor");
});

test("hex quantity and transfer data normalization", () => {
  assert.equal(normalizeHexNumber("0x0"), 0);
  assert.equal(normalizeHexNumber("0x1406f40"), DEMO_BLOCK_NUMBER);
  assert.equal(normalizeHexNumber("12"), 12);
  assert.equal(normalizeHexNumber(-1), null);
  assert.equal(normalizeHexNumber("nope"), null);
  assert.match(ERC20_TRANSFER_TOPIC, /^0x[0-9a-f]{64}$/);
});
