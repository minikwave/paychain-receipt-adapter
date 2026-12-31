# Architecture — PayChain v2 Receipt Adapter

This document describes how the PayChain v2 receipt adapter connects to the
neutral `@softledgers/verify` core, how the same receipt spec applies to
PayChain Testnet and to Base, Ethereum, Solana and BNB Smart Chain, and how
`x402`, `MPP`, `A2A` and `UCP` payments share one `StandardReceiptV2` envelope.

## 1. Where this repository sits

Blockwave Labs' corporate card for AI agents is built in three layers:
**SoftAgent** (intent → policy → approval → execution → verification),
**SoftLedger** (limits, budget reservation, idempotent kill switch, ledger,
reconciliation — and the neutral `@softledgers/verify` core) and **PayChain
v2** (the settlement rail and the shared receipt envelope, this repository),
with **SoftCard** as the card product on top of the third layer and
**SoftAccess** as the browser review surface. The diagram below shows this
repository beside the neutral core.


```
                      ┌────────────────────────────────────────────────────────────┐
                      │  PayChain Testnet · eip155:42472 · (chainId 42472)         │
                      │  first-class reference profile                             │
                      │  settlement asset: USD-TEST — officiality "TEST"           │
                      └───────────────────────┬────────────────────────────────────┘
                                              │ caller-injected observation
                                              │ (ERC-20 Transfer log, block, depth)
                                              ▼
    ┌──────────────────────────────┐    ┌──────────────────────────────────────────────┐
    │  THIS REPOSITORY             │    │  @softledgers/verify — NEUTRAL CORE           │
    │  paychain-receipt-adapter    │───▶│  (Apache-2.0, zero dependencies, offline)    │
    │                              │    │                                              │
    │  · PayChain profile +        │    │  x402-settlement       S1 reference grade    │
    │    USD-TEST descriptor       │    │  x402-payto            S2 destination check  │
    │  · EVM Transfer log mapping  │◀───│  softledger-finality   S0 finality machine   │
    │  · execution leg builder     │    │  block-snapshot        five-field sourceView │
    │  · PayChain anchor leg       │    │  settlement-asset      officiality guard     │
    │  · verdict readout           │    │  cross-chain-receipt   CrossChainReceiptV1   │
    └───────────────┬──────────────┘    └──────────────────────────────────────────────┘
                    │
                    │ CrossChainReceiptV1 + verdict (actionable: false)
                    ▼
        execution leg  ── where the settlement asset actually moved (required)
        settlement leg ── merchant / provider settlement record (optional)
        anchor leg     ── anchor of this receipt on an evidence chain (optional)
```

The core contains no chain id, no asset symbol and no partner knowledge. This
repository contains no verdict logic of its own: every decision is delegated to
the core, and this layer only supplies the PayChain profile, maps an EVM
transfer observation to an execution leg, and commits an optional anchor leg.

## 2. Same spec on every chain

The rule set is identical on every chain; only the profile row changes.

```
            same CrossChainReceiptV1 · same verdict ladder · same officiality guard
       ┌───────────────┬───────────────┬───────────────┬───────────────┬───────────────┐
       ▼               ▼               ▼               ▼               ▼
 PayChain Testnet     Base          Ethereum         Solana      BNB Smart Chain
  eip155:42472       eip155:8453    eip155:1      solana:mainnet    eip155:56
  USD-TEST (TEST)    USDC (OFFICIAL) USDC (OFFICIAL) USDC (OFFICIAL) USDC (OFFICIAL)
  first-class ref.   peer profile   peer profile   peer profile    peer profile
```

| Network | CAIP-2 | Family | Settlement asset | Officiality | Policy finality depth | Canonical reference rule | Role |
|---|---|---|---|---|---|---|---|
| PayChain Testnet | `eip155:42472` | `eip155` | USD-TEST (6 decimals) | `TEST` | 12 | `eip155-tx-hash` | first-class reference |
| Base | `eip155:8453` | `eip155` | USDC (6 decimals) | `OFFICIAL` | 12 | `eip155-tx-hash` | peer profile |
| Ethereum | `eip155:1` | `eip155` | USDC (6 decimals) | `OFFICIAL` | 12 | `eip155-tx-hash` | peer profile |
| Solana | `solana:mainnet` | `solana` | USDC (6 decimals) | `OFFICIAL` | 32 | `solana-signature-base58-64bytes` | peer profile |
| BNB Smart Chain | `eip155:56` | `eip155` | USDC (18 decimals) | `OFFICIAL` | 15 | `eip155-tx-hash` | peer profile |

- The adapter's EVM receipt mapping serves the four `eip155` profiles from one
  implementation.
- A Solana execution leg uses the same receipt shape; only the reference
  canonical form and the transfer observation differ.
- PayChain Testnet is the reference because it is the chain this showcase was
  built around — not because its asset is official. Its listed asset is the
  only `TEST` asset in the table, which is exactly why it can never settle.
- Official USDC addresses are cited from public contract registries;
  `registrySource` names the source class. No RPC URL, host or key is stored in
  any profile (`transport: "INJECTED"`).

## 3. One payment event, three legs

`CrossChainReceiptV1` binds independent evidence for one payment event
(`receiptId`, `intentId`) without claiming an asset moved between chains:

```
  execution  (required)  network · asset descriptor · sourceView · finalityState
                         reference {type, value, grade, gradeReason, canonicalRule}
                         requiredFinalityDepth · transfer {from, to, amountMinor, decimals}
                         adapterId
  settlement (optional)  network · provider · settlementId · status · correlationId
                         recordFingerprint · occurredAt
  anchor     (optional)  network · sourceView · finalityState · anchorRef
                         anchoredPayloadHash
```

Invariants carried by every receipt and verdict:

- `fundMovementByEvidenceChain: 0` — the evidence chain moved no funds.
- `crossChainAssetTransferClaimed: false` — no bridge or asset transfer is claimed.
- `actionable: false` — a verdict never authorizes a spend by itself.
- `settlement.correlationId` must equal `intentId` (otherwise `NOT_EVALUABLE`).

### Anchor commitment

The anchor commits to the receipt **without** the anchor leg:

```
payload = canonicalJSON({ schema, receiptId, intentId, execution, settlement,
                          fundMovementByEvidenceChain, crossChainAssetTransferClaimed })
anchoredPayloadHash = sha256("softledger:cross-chain-receipt:v1:" + payload)
```

- A matching anchor on a PayChain block turns `RECONCILED` into `SETTLED`.
- An anchor that commits to another payload is `HOLD` / `ANCHOR_MISMATCH`.
- An anchor on a non-canonical block or with `finalityState` other than
  `SETTLED` holds (`ANCHOR_NOT_CANONICAL`, `ANCHOR_NOT_FINAL`,
  `ANCHOR_FINALITY_INDETERMINATE`).
- The anchor is optional: without it the best possible verdict is `RECONCILED`.

## 4. The officiality guard

A chain can carry test tokens, wrapped tokens and look-alike tokens beside the
official settlement asset. The `SettlementAssetDescriptor` makes that explicit:

| `officiality` | Meaning | Asset evaluation |
|---|---|---|
| `OFFICIAL` | listed by the issuing registry | `SETTLEMENT_ASSET_READY` |
| `TEST` | test faucet asset (e.g. USD-TEST on PayChain Testnet) | `SETTLEMENT_ASSET_UNAVAILABLE` (HOLD) |
| `UNOFFICIAL` | bridged, wrapped or unknown | `SETTLEMENT_ASSET_UNAVAILABLE` (HOLD) |

The guard is checked before anything else in the verdict ladder. A matching
anchor cannot lift it: a test asset stays HOLD. This is the first gap the
showcase closes — the chain has no official stablecoin, so the receipt records
the fact instead of calling USD-TEST "settled".

## 5. Verdict ladder (fail-closed)

`evaluateCrossChainReceipt` in `@softledgers/verify/cross-chain-receipt`
evaluates in this order and stops at the first blocking condition:

| Step | Condition | Verdict | First reason |
|---|---|---|---|
| 0 | receipt shape invalid, or a forbidden claim | `NOT_EVALUABLE` | shape error (`cross_chain_asset_transfer_claim_forbidden`, …) |
| 1 | asset is not `OFFICIAL` | `HOLD` | `SETTLEMENT_ASSET_UNAVAILABLE` |
| 2 | execution reference is not `tx_hash`, or not graded `accepted` | `HOLD` | `EXECUTION_REFERENCE_NOT_TX_HASH` / `REFERENCE_NOT_ACCEPTED` |
| 3 | `sourceView.canonical !== true` | `HOLD` | `SOURCE_VIEW_NOT_CANONICAL` |
| 4 | `sourceView.finalityDepth < requiredFinalityDepth` | `HOLD` | `INSUFFICIENT_FINALITY_DEPTH` |
| 5 | `finalityState` is `INDETERMINATE` | `HOLD` | `FINALITY_INDETERMINATE` |
| 5 | `finalityState` is `FAILED` or `CANCELLED` | `FAILED` | `FINALITY_FAILED` / `FINALITY_CANCELLED` |
| 5 | `finalityState` is `REFUNDED` or not yet `SETTLED` | `HOLD` | `FINALITY_REFUNDED` / `FINALITY_NOT_SETTLED` |
| 6 | optional settlement leg status is not `SETTLED` | `HOLD` | `SETTLEMENT_LEG_NOT_SETTLED` |
| 7 | anchor present and `anchoredPayloadHash` differs | `HOLD` | `ANCHOR_MISMATCH` |
| 7 | anchor present and not canonical / not final | `HOLD` | `ANCHOR_NOT_CANONICAL` / `ANCHOR_NOT_FINAL` |
| 8 | anchor present, canonical, final and matching | `SETTLED` | — |
| 8 | no anchor | `RECONCILED` | — |

`INDETERMINATE` is never `FAILED`. A reorged block is `INDETERMINATE` and holds.

## 6. Standards wiring

| Surface | Rule in one line | Core module | Where this adapter uses it |
|---|---|---|---|
| **S1** x402 settlement reference (§5.3.3) | outcome first; closed reference types; no trimming; byte equality between `reference.value` and `transaction`; malformed always holds | `x402-settlement` | execution leg `reference.grade` |
| **S2** x402 payTo | a transfer that reached another account is `payout_redirected`, even for the right amount | `x402-payto` | pre-receipt destination check |
| **S2b** expected recipient binding | record key `(realm, paymentMethod, network)`; method-specific state unchanged (proxy implementation swap changes a slot, not the code); uncompleted check is `NOT_EVALUABLE`; first-payment `require-published-binding` must name the recipient; declined recipient → no credential | `mpp-binding` | `StandardReceiptV2` recipient binding layer |
| **S2c** revocation promptness | `nti.revocation.promptness/1`: evaluated only where ordering is established; missing time is not zero delay; no bound → at most `ALLOW_CONDITIONAL`; FAIL on this layer only | `nti-revocation-promptness` | optional promptness layer in `StandardReceiptV2` |
| **S3** WIMSE attempt receipt | `attemptId` idempotency, unknown = `HOLD_RECONCILE`, withdrawn = `FINAL_DECLINE`, late re-presentation | `wimse-attempt` | chain-independent — stays in the core; a receipt may cite an attempt-independent `intentId` |
| **S4** W3C `NOT_EVALUABLE` | conflicting authority order never chooses a side | `w3c-not-evaluable` | chain-independent — stays in the core |
| **S5** CFRG ML-DSA context | omitted and explicit-empty context are different cases | `cfrg-mldsa-context` | chain-independent — stays in the core |
| **S0** SoftLedger finality | `INDETERMINATE ≠ FAILED`; only `SETTLED` may settle | `softledger-finality` | execution/anchor `finalityState` |
| block snapshot | one verdict reads one `{blockNumber, blockHash, stateTime}`; five-field source view | `block-snapshot` | `sourceView` completeness |
| end-of-block anchor | block N's end-of-block storage is anchored on block N+1 with `txIndex` 0; missing N+1 fails closed (`NEXT_BLOCK_UNAVAILABLE`), never block N | `block-snapshot` | optional `endOfBlockAnchor` in `StandardReceiptV2` |
| bounded wait | every permit wait carries a positive finite timeout; precheck before permit; cleanup awaited before release | `bounded-wait` | `createBoundedBlockReader` |
| settlement asset | only `OFFICIAL` is settlement-ready | `settlement-asset` | asset guard |
| `CrossChainReceiptV1` | one event across execution / settlement / anchor legs; no bridge claim | `cross-chain-receipt` | receipt + verdict |

## 7. Data flow (what happens to one PayChain transfer)

```
raw EVM receipt (caller supplied)
   │
   ├─ mapEvmTransferReceipt (src/evm-transfer.js)
   │     ERC-20 Transfer log of the expected token → normalized observation
   │     (ignores removed logs, other tokens, other topics)
   │
   ├─ buildExecutionLeg (src/receipt-adapter.js)
   │     S1  evaluateSettlementReference     → reference.grade = accepted?
   │     S2  classifyPayoutDestination       → matches_payto?
   │     block-snapshot isCompleteSourceView → five fields observed?
   │     S0  finalityStateFromObservation    → SETTLED / CAPTURED / INDETERMINATE
   │     settlement-asset evaluateSettlementAsset → READY / UNAVAILABLE
   │
   ├─ buildCrossChainReceipt → evaluateCrossChainReceipt
   │
   └─ attachPaychainAnchor (optional)
         anchoredPayloadHash = crossChainReceiptPayloadHash(receipt without anchor)
         evaluateCrossChainReceipt(withAnchor)
```

Two outcomes on PayChain Testnet today:

- **USD-TEST execution leg**: accepted, final, canonical — `HOLD`,
  `SETTLEMENT_ASSET_UNAVAILABLE`.
- **OFFICIAL stablecoin execution leg (e.g. USDC on Base) + matching PayChain
  anchor**: `SETTLED`. Without the anchor: `RECONCILED`.

The counterfactual scene in the demo flips only the descriptor's officiality
on the same `eip155:42472` leg (`SETTLEMENT_ASSET_READY` → `RECONCILED` without
anchor, `SETTLED` with anchor) to show that the registry decides, not the chain
id. No official stablecoin is issued on PayChain Testnet today.

## 7-A. StandardReceiptV2 — x402 · MPP · A2A · UCP

`buildStandardReceipt(input)` in `src/standard-receipt.js` produces one envelope
(`softledger.standard-receipt.v2`) regardless of the standard. Each standard
profile only describes how its own vocabulary maps to the canonical fields:

| Standard | Challenge (descriptive) | Recipient field | Default payment method |
|---|---|---|---|
| `x402` | payment-required challenge | `payTo` | `x402` |
| `MPP` | Payment challenge | `recipient` | from the challenge |
| `A2A` | task payment request through the x402 extension | `payTo` | `a2a-x402` |
| `UCP` | checkout payment request | `payee` | `ucp-checkout` |

Evaluation order:

```
standard profile
   │
   ├─ 1. recipient binding      evaluateExpectedRecipient (mpp-binding)
   │        decision != EXPECTED → credential NOT_PERMITTED, stop
   │
   ├─ 2. revocation promptness  evaluateRevocationPromptness (optional)
   │        nti.revocation.promptness/1, ordering prerequisite
   │
   ├─ 3. execution receipt      buildPaychainReceiptFromTransfer → CrossChainReceiptV1
   │
   └─ 4. end-of-block anchor    isValidEndOfBlockAnchor (optional)
            block N+1, txIndex 0, for the execution snapshot block N
   ▼
StandardReceiptV2 { verdict, reasons, credential, recipientBinding,
                    revocationPromptness, endOfBlockAnchor, receipt,
                    receiptVerdict, compatibility, actionable: false, ... }
```

- A binding that is `NOT_EXPECTED` holds the envelope (`HOLD`); one that is
  `NOT_EVALUABLE` gives `NOT_EVALUABLE`. Neither creates a credential.
- A revocation promptness `FAIL` / `ALLOW_CONDITIONAL` downgrades a settled or
  reconciled receipt to `HOLD`; `NOT_EVALUABLE` downgrades it to `NOT_EVALUABLE`.
- A classic block-start anchor is rejected (`END_OF_BLOCK_ANCHOR_INVALID`); a
  valid anchor for another block is `END_OF_BLOCK_ANCHOR_MISMATCH`.
- Every envelope carries `actionable: false`, `fundMovementByEvidenceChain: 0`
  and `crossChainAssetTransferClaimed: false`.

`demo/run-standards-demo.mjs` (run by `npm run demo`) reproduces this flow for
all four standards in one command, including a declined first payment, a proxy
implementation swap, a revocation promptness failure and the end-of-block
anchor guard.

## 8. Trust boundaries and what is intentionally absent

- **No network client.** No RPC URL, host, transport, API key or signer exists
  in this repository. The caller injects the observation.
- **No funds.** The adapter returns verdicts only (`actionable: false`).
- **No registry service.** Descriptors are caller-supplied; official addresses
  in the profile table are cited from public registries.
- **No bridge claim.** `crossChainAssetTransferClaimed: false` and
  `fundMovementByEvidenceChain: 0` are fixed on every receipt.
- **Synthetic demo data.** Every hash, address and block number in `demo/` is
  made of repeated hex bytes; nothing is on-chain data.
- **Independence.** This is an independent reference adapter, not an official
  PayChain project and not endorsed by PayChain or its operators.

## 9. File map

```
paychain-receipt-adapter/
├── LICENSE                      Apache-2.0 (Copyright 2026 Blockwave Labs Co., Ltd., PayChain v2)
├── README.md                    overview, PayChain v2 positioning, upstream work, honest limits
├── SECURITY.md                  scope, reporting, verdict-breaking bugs
├── package.json                 @softledgers/paychain-receipt-adapter 0.2.0
├── docs/ARCHITECTURE.md         this document
├── src/
│   ├── index.js
│   ├── paychain-profile.js      chain profiles + asset descriptors (no URLs)
│   ├── evm-transfer.js          EVM receipt → transfer observation
│   ├── receipt-adapter.js       observation → CrossChainReceiptV1 → verdict
│   ├── standard-receipt.js      x402 · MPP · A2A · UCP → StandardReceiptV2
│   └── bounded-reader.js        permit-bounded block reader wrapper
├── demo/
│   ├── run-demo.mjs             offline base demo with assertions
│   ├── run-standards-demo.mjs   offline x402/MPP/A2A/UCP receipt demo
│   └── demo-data.mjs            synthetic inputs
└── test/
    ├── paychain-profile.test.mjs
    ├── evm-transfer.test.mjs
    ├── receipt-adapter.test.mjs
    ├── standard-receipt.test.mjs
    ├── bounded-reader.test.mjs
    ├── demo.test.mjs
    └── package-hygiene.test.mjs
```
