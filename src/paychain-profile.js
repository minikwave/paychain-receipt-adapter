/**
 * Chain profiles for the PayChain receipt adapter.
 *
 * PayChain Testnet (`eip155:42472`) is the first-class reference profile.
 * Base, Ethereum, Solana and BNB Smart Chain are listed beside it with the
 * same fields, so the same CrossChainReceiptV1 shape and the same verdict
 * ladder apply on every chain; only the profile table differs.
 *
 * No RPC URL, host, API key or transport is stored here. The transport is
 * always injected by the caller. The registry carries public identifiers only
 * (CAIP-2 network, CAIP-19 asset id, symbol, decimals, officiality and a
 * policy finality depth).
 *
 * USD-TEST is a test faucet asset on PayChain Testnet, not USDC, and is
 * marked `officiality: "TEST"`. That mark is what keeps it out of `settled`.
 */

export const PAYCHAIN_TESTNET_NETWORK = "eip155:42472";
export const PAYCHAIN_TESTNET_CHAIN_ID = 42472;

export const BASE_NETWORK = "eip155:8453";
export const ETHEREUM_NETWORK = "eip155:1";
export const SOLANA_MAINNET_NETWORK = "solana:mainnet";
export const BNB_NETWORK = "eip155:56";

/**
 * PayChain Testnet settlement asset. USD-TEST is a test faucet asset (six
 * decimals) and is NOT an official stablecoin. `officiality: "TEST"` is the
 * guard that holds it at SETTLEMENT_ASSET_UNAVAILABLE.
 */
export const USD_TEST = Object.freeze({
  networkId: PAYCHAIN_TESTNET_NETWORK,
  assetId: "eip155:42472/erc20:0xfac1f0f37b35c21933d1f941d409a754308c22cd",
  symbol: "USD-TEST",
  decimals: 6,
  officiality: "TEST",
  registrySource: "paychain-testnet-asset-registry",
});

/** Official stablecoin descriptors cited from public contract registries. */
export const BASE_USDC = Object.freeze({
  networkId: BASE_NETWORK,
  assetId: "eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  symbol: "USDC",
  decimals: 6,
  officiality: "OFFICIAL",
  registrySource: "official-usdc-contract-registry",
});

export const ETHEREUM_USDC = Object.freeze({
  networkId: ETHEREUM_NETWORK,
  assetId: "eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  symbol: "USDC",
  decimals: 6,
  officiality: "OFFICIAL",
  registrySource: "official-usdc-contract-registry",
});

export const BNB_USDC = Object.freeze({
  networkId: BNB_NETWORK,
  assetId: "eip155:56/erc20:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
  symbol: "USDC",
  decimals: 18,
  officiality: "OFFICIAL",
  registrySource: "official-usdc-contract-registry",
});

export const SOLANA_USDC = Object.freeze({
  networkId: SOLANA_MAINNET_NETWORK,
  assetId:
    "solana:mainnet/spl:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  symbol: "USDC",
  decimals: 6,
  officiality: "OFFICIAL",
  registrySource: "official-usdc-contract-registry",
});

/**
 * Profiles in verification order: the PayChain Testnet reference profile
 * first, then Base, Ethereum, Solana and BNB Smart Chain on the same
 * contract. `chainId` is null for non-EVM networks.
 */
export const CHAIN_PROFILES = Object.freeze([
  Object.freeze({
    network: PAYCHAIN_TESTNET_NETWORK,
    chainId: PAYCHAIN_TESTNET_CHAIN_ID,
    family: "eip155",
    label: "PayChain Testnet",
    reference: true,
    settlementAsset: USD_TEST,
    finalityDepth: 12,
    canonicalRule: "eip155-tx-hash",
    transport: "INJECTED",
  }),
  Object.freeze({
    network: BASE_NETWORK,
    chainId: 8453,
    family: "eip155",
    label: "Base",
    reference: false,
    settlementAsset: BASE_USDC,
    finalityDepth: 12,
    canonicalRule: "eip155-tx-hash",
    transport: "INJECTED",
  }),
  Object.freeze({
    network: ETHEREUM_NETWORK,
    chainId: 1,
    family: "eip155",
    label: "Ethereum",
    reference: false,
    settlementAsset: ETHEREUM_USDC,
    finalityDepth: 12,
    canonicalRule: "eip155-tx-hash",
    transport: "INJECTED",
  }),
  Object.freeze({
    network: SOLANA_MAINNET_NETWORK,
    chainId: null,
    family: "solana",
    label: "Solana",
    reference: false,
    settlementAsset: SOLANA_USDC,
    finalityDepth: 32,
    canonicalRule: "solana-signature-base58-64bytes",
    transport: "INJECTED",
  }),
  Object.freeze({
    network: BNB_NETWORK,
    chainId: 56,
    family: "eip155",
    label: "BNB Smart Chain",
    reference: false,
    settlementAsset: BNB_USDC,
    finalityDepth: 15,
    canonicalRule: "eip155-tx-hash",
    transport: "INJECTED",
  }),
]);

export const PAYCHAIN_TESTNET_PROFILE = CHAIN_PROFILES[0];

export function listChainProfiles() {
  return [...CHAIN_PROFILES];
}

export function getChainProfile(network) {
  return CHAIN_PROFILES.find((profile) => profile.network === network);
}

export function assertChainProfile(network) {
  const profile = getChainProfile(network);
  if (!profile) {
    throw new Error(`unsupported_chain_network:${network}`);
  }
  return profile;
}

/** Profiles whose execution legs this adapter can map from an EVM receipt. */
export function listEvmProfiles() {
  return CHAIN_PROFILES.filter((profile) => profile.family === "eip155");
}

/** Extract the lowercase erc20 contract address from a CAIP-19 asset id. */
export function evmAddressOf(asset) {
  const match = /\/erc20:(0x[0-9a-fA-F]{40})$/.exec(asset?.assetId ?? "");
  return match ? match[1].toLowerCase() : null;
}
