import { test } from "node:test";
import assert from "node:assert/strict";

import {
  validateSettlementAssetDescriptor,
  evaluateSettlementAsset,
} from "@softledgers/verify/settlement-asset";
import {
  CHAIN_PROFILES,
  PAYCHAIN_TESTNET_NETWORK,
  PAYCHAIN_TESTNET_CHAIN_ID,
  PAYCHAIN_TESTNET_PROFILE,
  USD_TEST,
  BASE_USDC,
  ETHEREUM_USDC,
  BNB_USDC,
  SOLANA_USDC,
  listChainProfiles,
  listEvmProfiles,
  getChainProfile,
  assertChainProfile,
  evmAddressOf,
} from "../src/paychain-profile.js";

test("PayChain Testnet (eip155:42472) is the first-class reference profile", () => {
  assert.equal(PAYCHAIN_TESTNET_NETWORK, "eip155:42472");
  assert.equal(PAYCHAIN_TESTNET_CHAIN_ID, 42472);
  assert.equal(CHAIN_PROFILES[0], PAYCHAIN_TESTNET_PROFILE);
  assert.equal(PAYCHAIN_TESTNET_PROFILE.reference, true);
  assert.equal(PAYCHAIN_TESTNET_PROFILE.family, "eip155");
  assert.equal(PAYCHAIN_TESTNET_PROFILE.transport, "INJECTED");
  assert.equal(PAYCHAIN_TESTNET_PROFILE.finalityDepth, 12);
  assert.equal(PAYCHAIN_TESTNET_PROFILE.canonicalRule, "eip155-tx-hash");

  const profiles = listChainProfiles();
  assert.equal(profiles.length, 5);
  assert.deepEqual(
    profiles.map((p) => p.network),
    ["eip155:42472", "eip155:8453", "eip155:1", "solana:mainnet", "eip155:56"],
  );
  assert.equal(profiles.filter((p) => p.reference).length, 1);
  assert.equal(profiles.filter((p) => p.transport === "INJECTED").length, 5);
});

test("USD-TEST is a valid TEST descriptor and never settlement-ready", () => {
  assert.deepEqual(validateSettlementAssetDescriptor(USD_TEST), []);
  assert.equal(USD_TEST.symbol, "USD-TEST");
  assert.equal(USD_TEST.officiality, "TEST");
  assert.equal(USD_TEST.decimals, 6);
  assert.equal(USD_TEST.networkId, PAYCHAIN_TESTNET_NETWORK);

  const evaluation = evaluateSettlementAsset(USD_TEST);
  assert.equal(evaluation.status, "SETTLEMENT_ASSET_UNAVAILABLE");
  assert.equal(evaluation.eligible, false);
  assert.equal(evaluation.settledAllowed, false);

  const address = evmAddressOf(USD_TEST);
  assert.equal(address, "0xfac1f0f37b35c21933d1f941d409a754308c22cd");
  assert.ok(USD_TEST.assetId.endsWith(`/erc20:${address}`));
});

test("peer profiles carry OFFICIAL stablecoin descriptors on their own network", () => {
  const peers = [
    [getChainProfile("eip155:8453"), BASE_USDC, 6],
    [getChainProfile("eip155:1"), ETHEREUM_USDC, 6],
    [getChainProfile("solana:mainnet"), SOLANA_USDC, 6],
    [getChainProfile("eip155:56"), BNB_USDC, 18],
  ];
  for (const [profile, asset, decimals] of peers) {
    assert.deepEqual(validateSettlementAssetDescriptor(asset), []);
    assert.equal(asset.officiality, "OFFICIAL");
    assert.equal(asset.symbol, "USDC");
    assert.equal(asset.decimals, decimals);
    assert.equal(asset.networkId, profile.network);
    assert.equal(profile.settlementAsset, asset);
    assert.equal(profile.reference, false);
    assert.equal(evaluateSettlementAsset(asset).status, "SETTLEMENT_ASSET_READY");
  }
  assert.equal(listEvmProfiles().length, 4);
  assert.ok(listEvmProfiles().every((p) => p.family === "eip155"));
});

test("no RPC endpoint, URL or host is stored in the chain profiles", () => {
  const text = JSON.stringify(CHAIN_PROFILES);
  assert.equal(/https?:\/\//.test(text), false);
  assert.equal(/rpc\./i.test(text), false);
  assert.equal(/ws:\/\//i.test(text), false);
});

test("profile lookup helpers", () => {
  assert.equal(getChainProfile("eip155:42472"), PAYCHAIN_TESTNET_PROFILE);
  assert.equal(getChainProfile("eip155:999"), undefined);
  assert.throws(() => assertChainProfile("eip155:999"), /unsupported_chain_network/);
  assert.equal(assertChainProfile("eip155:8453").label, "Base");
});
