# paychain-receipt-adapter

**An independent reference receipt adapter that connects the PayChain Testnet
(`eip155:42472`) to the neutral [softledger-verify](https://github.com/minikwave/softledger-verify)
core.**

Part of Blockwave Labs' SoftLedger showcase around **The corporate card for AI agents** —
the verification primitives live in a chain-agnostic, Apache-2.0 core, and the
PayChain-specific glue lives here, nowhere else.

> **AI-assisted:** This repository was drafted with AI assistance and reviewed
> by a human maintainer before publication.

> **Independent reference adapter — not an official PayChain project.**
> This repository is an independent, unofficial reference adapter maintained by
> Blockwave Labs. It is **not affiliated with, sponsored by, or endorsed by**
> PayChain or its operators. "PayChain" and chain ID 42472 identify the public
> testnet network this adapter demonstrates; nothing here is a statement on
> anyone's behalf.

## What it shows

A PayChain Testnet transfer of **USD-TEST** is accepted, final and canonical —
and still catches at **`SETTLEMENT_ASSET_UNAVAILABLE` (`HOLD`)** in
`CrossChainReceiptV1`, because USD-TEST is a test asset (`officiality: "TEST"`),
not an official stablecoin.

The contrast is one descriptor away:

| Execution leg | Asset officiality | Anchor on PayChain | Verdict |
|---|---|---|---|
| PayChain Testnet `eip155:42472`, USD-TEST | `TEST` | none | **HOLD** · `SETTLEMENT_ASSET_UNAVAILABLE` |
| PayChain Testnet `eip155:42472`, USD-TEST | `TEST` | matching | **HOLD** · `SETTLEMENT_ASSET_UNAVAILABLE` |
| Base `eip155:8453`, USDC | `OFFICIAL` | none | **RECONCILED** |
| Base `eip155:8453`, USDC | `OFFICIAL` | matching | **SETTLED** |
| counterfactual: `eip155:42472` with `officiality: "OFFICIAL"` | `OFFICIAL` | matching | **SETTLED** |

No official stablecoin is issued on PayChain Testnet today — USD-TEST is a test
faucet asset and is not USDC. The last row flips only the descriptor's
`officiality` to show which input the guard reads: the asset registry decides,
not the chain id.

## Quick start (offline)

Requires Node.js 20+.

```bash
npm install        # pulls the pinned @softledgers/verify core from GitHub
npm run demo       # the offline walkthrough (no RPC, no key, no wallet)
npm test           # unit tests
```

The demo and the tests run entirely offline. All identifiers in them are
synthetic (repeated hex bytes) and are not on-chain data. The only network step
is `npm install`, which fetches the pinned `@softledgers/verify` commit until
the core is published to npm.

## What is in this repository

| Path | What it does |
|---|---|
| `src/paychain-profile.js` | Chain profiles: PayChain Testnet (`eip155:42472`) first-class reference, plus Base, Ethereum, Solana and BNB Smart Chain with the same fields; the USD-TEST descriptor (`officiality: "TEST"`) and public official stablecoin descriptors. No RPC URL, host or key is stored. |
| `src/evm-transfer.js` | Pure mapping of an EVM transaction receipt (ERC-20 `Transfer` log) to a normalized transfer observation. Ignores removed logs, other tokens and other topics. |
| `src/receipt-adapter.js` | Observation → `CrossChainReceiptV1` execution leg (x402 settlement reference grade + payTo destination + source view + finality state + officiality guard) → receipt → optional PayChain anchor leg → verdict from the core. |
| `src/index.js` | Package exports. |
| `demo/run-demo.mjs` | Offline demo with assertions: standard checks, USD-TEST HOLD, anchor, OFFICIAL contrast, counterfactual. |
| `demo/demo-data.mjs` | Synthetic demo inputs (clearly not chain data). |
| `docs/ARCHITECTURE.md` | Connection diagram, verdict ladder, same-spec symmetry across chains, standards wiring. |
| `test/` | Tests for the profile table, receipt mapping, adapter verdicts, the demo and package hygiene. |

## How a receipt is decided

1. **Execution observation** — an ERC-20 `Transfer` log emitted by the expected
   token contract in a caller-supplied transaction receipt becomes a normalized
   observation (`from`, `to`, `amountMinor`, `decimals`, block, depth).
2. **S1 · x402 settlement reference (section 5.3.3)** — the transaction hash
   must grade `accepted` under the `eip155-tx-hash` canonical form. Nothing is
   trimmed or normalized; a whitespace-only transaction is `malformed`.
3. **S2 · payTo destination** — the transfer must reach the expected payee for
   the expected amount. A payout to another account is `payout_redirected`.
4. **Source view** — `{network, blockNumber, blockHash, finalityDepth, canonical}`
   must all be observed; an unobserved field fails closed.
5. **S0 · finality state** — a reorged block or unobserved depth is
   `INDETERMINATE` (HOLD, never FAILED); a depth short of policy is `CAPTURED`;
   only a canonical block at or past the policy depth is `SETTLED`.
6. **Officiality guard** — only `officiality: "OFFICIAL"` is
   `SETTLEMENT_ASSET_READY`. `TEST` and `UNOFFICIAL` are
   `SETTLEMENT_ASSET_UNAVAILABLE` (HOLD).
7. **`CrossChainReceiptV1`** — execution leg + optional settlement record +
   optional anchor. Without an anchor the best verdict is `RECONCILED`; with an
   anchor that commits to the exact receipt payload hash it is `SETTLED`.

Every verdict carries `actionable: false`, `fundMovementByEvidenceChain: 0` and
`crossChainAssetTransferClaimed: false`.

## Standards wired

The chain-agnostic rules come from the public standard texts and live in
`@softledgers/verify`. This adapter wires the ones a receipt needs:

| Surface | Module in `@softledgers/verify` | Used here for |
|---|---|---|
| x402 settlement reference (§5.3.3) | `x402-settlement` | grading the execution transaction hash |
| x402 payTo readiness | `x402-payto` | payout destination check |
| SoftLedger finality | `softledger-finality` | `INDETERMINATE` ≠ `FAILED` |
| Block snapshot / source view | `block-snapshot` | complete five-field source view |
| Settlement asset descriptor | `settlement-asset` | `OFFICIAL` / `TEST` / `UNOFFICIAL` guard |
| CrossChainReceiptV1 | `cross-chain-receipt` | schema, payload hash, verdict ladder |

WIMSE attempt receipts, W3C `NOT_EVALUABLE` authority-order verdicts and CFRG
ML-DSA context cases are chain-independent and remain in the core; this adapter
neither re-implements nor duplicates them.

## What this adapter does not do

- It does **not** move funds and holds no key, signer or wallet.
- It does **not** connect to any network and stores no RPC URL or host — the
  transport is injected by the caller.
- It does **not** claim a cross-chain asset transfer or bridge. An anchor is
  evidence of one receipt on another chain, nothing more.
- It does **not** call a test asset a stablecoin, and it does not treat
  `indeterminate` as failed.

## Honest limits

- The demo uses synthetic receipts, block hashes and transaction hashes. No
  real testnet transaction is included or claimed.
- Finality depths in the profile table are illustrative policy defaults
  (PayChain Testnet 12, Base 12, Ethereum 12, Solana 32, BNB Smart Chain 15)
  and must be re-checked against each network's current guidance before any
  production use.
- Official USDC contract addresses are cited from public contract registries
  and should be re-verified before use.
- Whether an asset is `OFFICIAL` is supplied by the caller's registry; this
  package ships no registry service.

## License and naming

Apache-2.0. See [LICENSE](LICENSE). SoftLedger is not affiliated with SoftLedger
Inc. (softledger.com). The public npm scope is `@softledgers`.

Security reports: see [SECURITY.md](SECURITY.md).
