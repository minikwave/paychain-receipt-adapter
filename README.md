# PayChain v2 · paychain-receipt-adapter

**PayChain v2 — a SoftLedger-based, standards-compatible payment and settlement receipt layer.**
Open source under **Apache-2.0**, copyright 2026 **Blockwave Labs Co., Ltd.**, owned and
maintained by **Blockwave Labs** ([@minikwave](https://github.com/minikwave)).

This repository is the receipt adapter of PayChain v2: an independent reference adapter
that connects the PayChain Testnet (`eip155:42472`) to the neutral
[softledger-verify](https://github.com/minikwave/softledger-verify) core, and binds
**x402 · MPP · A2A · UCP** payments into one compatible receipt envelope.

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

## Where this sits: the three layers

Blockwave Labs builds the **corporate card for AI agents** in three layers.
This repository is the third one; it delegates every decision to the
chain-agnostic core and owns only the PayChain-specific glue.

| Layer | What it decides | Public artifact |
|---|---|---|
| 1 · **SoftAgent** | intent → policy → approval → execution → verification; `UNKNOWN` / `HOLD` goes to a person, only a pass runs once | `softagent-examples`, `softagent-report-recovery` |
| 2 · **SoftLedger** | limits, budget reservation, idempotent kill switch, ledger, reconciliation — and the neutral verification core | `softledger-verify` |
| 3 · **PayChain v2** | the settlement rail and the shared receipt envelope (`x402 · MPP · A2A · UCP`); on top of it sits **SoftCard**, the corporate card for AI agents — every payment is checked against policy, approved, and receipted before it runs | this repository (`paychain-receipt-adapter`) |

**SoftAccess** is the browser review surface that picks which verification a
developer session may run and blocks paid fallback. Standards mapping for each
layer: the core carries the rule-to-code tables in its
[`docs/STANDARDS-MAPPING.md`](https://github.com/minikwave/softledger-verify/blob/main/docs/STANDARDS-MAPPING.md);
this repository wires the chain and receipt side of that map (see
[Standards wired](#standards-wired) below).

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
npm install          # pulls the pinned @softledgers/verify core from GitHub
npm run demo         # both offline walkthroughs (base receipt + x402/MPP/A2A/UCP)
npm test             # unit tests
```

`npm run demo` runs `demo/run-demo.mjs` (the asset-guard and anchor walkthrough)
and then `demo/run-standards-demo.mjs` (one command that reproduces the
`x402 · MPP · A2A · UCP` compatible receipt flow). They can also be run alone as
`npm run demo:base` and `npm run demo:standards`.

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
| `src/standard-receipt.js` | `StandardReceiptV2`: one envelope for `x402`, `MPP`, `A2A` and `UCP` — recipient binding (`mpp-binding`), revocation promptness (`nti.revocation.promptness/1`), end-of-block anchor guard, and the shared `CrossChainReceiptV1` verdict. |
| `src/bounded-reader.js` | Wraps a caller-supplied block reader in a permit pool with a deadline; a timed-out call returns no header and the anchor lookup holds instead of hanging. |
| `src/index.js` | Package exports. |
| `demo/run-demo.mjs` | Offline demo with assertions: standard checks, USD-TEST HOLD, anchor, OFFICIAL contrast, counterfactual. |
| `demo/run-standards-demo.mjs` | Offline one-command demo: the same payment as x402, MPP, A2A and UCP receipts, plus binding decline, revocation promptness and end-of-block anchor guard. |
| `demo/demo-data.mjs` | Synthetic demo inputs (clearly not chain data). |
| `docs/ARCHITECTURE.md` | Connection diagram, verdict ladder, same-spec symmetry across chains, standards wiring. |
| `test/` | Tests for the profile table, receipt mapping, adapter verdicts, standard receipt envelope, bounded reader, the demos and package hygiene. |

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

## Cross-standard compatible receipt (PayChain v2)

`buildStandardReceipt` in `src/standard-receipt.js` turns the same payment into one
`StandardReceiptV2` envelope (`softledger.standard-receipt.v2`) for **x402, MPP, A2A
and UCP**. Each standard keeps its own challenge and credential vocabulary; the
canonical fields and the verdict words are shared.

| Standard | Challenge (descriptive) | Recipient field | Default payment method |
|---|---|---|---|
| `x402` | payment-required challenge | `payTo` | `x402` |
| `MPP` | Payment challenge | `recipient` | from the challenge (no default) |
| `A2A` | task payment request through the x402 extension | `payTo` | `a2a-x402` |
| `UCP` | checkout payment request | `payee` | `ucp-checkout` |

One call evaluates four layers and keeps them separate:

1. **Recipient binding** — `evaluateExpectedRecipient` from `@softledgers/verify/mpp-binding`.
   The record key is `(realm, paymentMethod, network)`. A later payment compares the
   recipient and the method-specific state (a proxy implementation swap changes a
   storage slot, not the code); an uncompleted state or published-record lookup is
   `NOT_EVALUABLE`, never a pass; a published record naming another recipient is
   `NOT_EXPECTED`. At a first payment the policy decides, and
   `require-published-binding` pays only if a published record **names** the
   recipient. Only `EXPECTED` carries `credential: "PERMITTED"`; a declined
   recipient stops before any credential or transfer evaluation.
2. **Revocation promptness** (optional) — `evaluateRevocationPromptness`
   (`nti.revocation.promptness/1`). Promptness is evaluated only where ordering is
   established (commit, quorum, authenticated verifier position); a missing time is
   `NOT_EVALUABLE` with `delayMs: null`, never zero; no bound named is at most
   `ALLOW_CONDITIONAL`. A `FAIL` applies to the promptness layer only and downgrades
   the envelope to `HOLD`.
3. **Execution receipt** — `buildPaychainReceiptFromTransfer` produces the same
   `CrossChainReceiptV1` verdict ladder used everywhere else (`SETTLED`,
   `RECONCILED`, `HOLD`, `FAILED`, `NOT_EVALUABLE`).
4. **End-of-block anchor** (optional) — when supplied, it must be a valid
   end-of-block anchor: block N+1 with `txIndex` 0 for the execution snapshot block N
   (`resolveEndOfBlockAnchor` in the core). Block N at `txIndex` 0 is
   `STATE_TIME_MISMATCH`; block N+1 unavailable is `NEXT_BLOCK_UNAVAILABLE` and never
   falls back to block N.

The envelope carries `recipientBinding`, `revocationPromptness`,
`endOfBlockAnchor` and `endOfBlockAnchorStatus`, `receipt` (the
`CrossChainReceiptV1`), `receiptVerdict`, `reasons`, `compatibility` (shared
schemas, profile and verdict vocabulary) and the fixed flags `actionable: false`,
`fundMovementByEvidenceChain: 0`, `crossChainAssetTransferClaimed: false`.

`createBoundedBlockReader` in `src/bounded-reader.js` wraps a caller-supplied
block reader in a permit pool from `@softledgers/verify/bounded-wait`: every call
carries a positive finite timeout, a saturated pool answers `TIMEOUT` instead of
hanging, and a failed call returns `null` so the anchor lookup holds.

## Built from our upstream work

PayChain v2 applies lessons from standards and open-source work done by Blockwave
Labs (`@minikwave`) on December 30, 2026. The state column is what the public
record showed on that day: an open pull request is not a merged change, and
bitcoin/bips #2430 was reviewed by us, not authored by us.

| Upstream work | Role | State | Link |
|---|---|---|---|
| `bitcoin/bips` #2430 — BIP-360 `p2mr.py` structure checks and empty expectations (author: BitcoinHODLiday) | Reviewer (two independent reruns; two review points adopted before merge) | MERGED | https://github.com/bitcoin/bips/pull/2430 |
| `paradigmxyz/iron-proxy` #364 — configurable MITM leaf certificate key algorithm (`ecdsa-p384`) | Author | MERGED | https://github.com/paradigmxyz/iron-proxy/pull/364 |
| `tempoxyz/mpp-specs` #451 — what an expected recipient means for an automated client | Review comment (per-payment-method record key, method-specific state, first payment must name the recipient) | OPEN | https://github.com/tempoxyz/mpp-specs/pull/451 |
| `google-agentic-commerce/a2a-x402` #267 — 10-point payment security checklist in §10 | Author | OPEN | https://github.com/google-agentic-commerce/a2a-x402/pull/267 |
| `propeller-heads/tycho` #2116 — read full storage snapshots at the end of the block | Author | OPEN | https://github.com/propeller-heads/tycho/pull/2116 |
| `propeller-heads/tycho` #2117 — skip stale updates behind the cached RPC head | Author | OPEN | https://github.com/propeller-heads/tycho/pull/2117 |
| `SorellaLabs/brontes` #865 — stop passing overlapping `&mut` in `modify_node_spans` | Author | OPEN | https://github.com/SorellaLabs/brontes/pull/865 |

What each one contributes here:

- **mpp-specs #451** → `mpp-binding` in the core and the recipient-binding layer
  of `StandardReceiptV2`.
- **tycho #2116** → the end-of-block N+1 anchor guard (`resolveEndOfBlockAnchor`,
  `assertEndOfBlockAnchor`, `createEndOfBlockAnchorResolver`).
- **tycho #2117** → a bounded, shared header lookup in the anchor resolver
  (one lookup per block across a batch, failed lookup evicted).
- **a2a-x402 #267** → the A2A profile of the standard receipt envelope and the
  payment-security gates it shares with the other standards.
- **iron-proxy #364**, **bitcoin/bips #2430** and **brontes #865** → the same
  day's upstream work; they have no direct code mapping here beyond the
  fail-closed, verified-before-merge posture these modules follow.

## Standards wired

The chain-agnostic rules come from the public standard texts and live in
`@softledgers/verify`. This adapter wires the ones a receipt needs:

| Surface | Module in `@softledgers/verify` | Used here for |
|---|---|---|
| x402 settlement reference (§5.3.3) | `x402-settlement` | grading the execution transaction hash |
| x402 discovery record (§8.3, PR #5011) | `x402-discovery` (core) and `src/x402-resource.js` | the stored `resource` is kept verbatim; an MCP tool identity is (`resource` cut at the first `#`, `extensions.bazaar.info.input.toolName`); no normalization |
| x402 payTo readiness | `x402-payto` | payout destination check |
| Expected recipient binding | `mpp-binding` | recipient binding per `(realm, paymentMethod, network)` in `StandardReceiptV2` |
| NTI revocation promptness (`nti.revocation.promptness/1`) | `nti-revocation-promptness` | optional promptness layer in `StandardReceiptV2` |
| SoftLedger finality | `softledger-finality` | `INDETERMINATE` ≠ `FAILED` |
| Block snapshot / source view / end-of-block anchor | `block-snapshot` | complete five-field source view; block N+1 anchor guard |
| Settlement asset descriptor | `settlement-asset` | `OFFICIAL` / `TEST` / `UNOFFICIAL` guard |
| CrossChainReceiptV1 | `cross-chain-receipt` | schema, payload hash, verdict ladder |
| Bounded wait | `bounded-wait` | deadline-bounded permit pool behind `createBoundedBlockReader` |

WIMSE attempt receipts, the WIMSE receiver verdict (`ALLOW` / `REFUSE` /
`STALE` / `NOT_EVALUABLE`), WIMSE `field_bindings` (RFC 6901 pointers,
`uses_remaining`), the handoff profile (v0.4.0: receiver-pinned
`required_fields` with table provenance, receiver `revocationPolicy` and an
exact clock), the NIST PQC transition guard (ML-DSA parameter-set pins, JOSE
composite `-07` and per-hop algorithm visibility), the v0.5.0 `two-level-verdict`
(`final_verdict` beside `enforcement_decision`), `evidence-binding` and
`signature-evidence` modules, W3C `NOT_EVALUABLE` authority-order verdicts and
CFRG ML-DSA context cases are chain-independent and remain in the core; this
adapter neither re-implements nor duplicates them.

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
- The standard-receipt demo's binding records, method states, published records,
  revocation times, verifier positions and block headers are synthetic too; the
  demo evaluates synthetic inputs only.
- Upstream pull-request states in "Built from our upstream work" were checked on
  December 30, 2026; only #2430 (reviewed) and #364 (authored) were merged.
- Finality depths in the profile table are illustrative policy defaults
  (PayChain Testnet 12, Base 12, Ethereum 12, Solana 32, BNB Smart Chain 15)
  and must be re-checked against each network's current guidance before any
  production use.
- Official USDC contract addresses are cited from public contract registries
  and should be re-verified before use.
- Whether an asset is `OFFICIAL` is supplied by the caller's registry; this
  package ships no registry service.
- The pinned `@softledgers/verify` dependency is v0.5.0 (commit
  `dd01c2e43f916ff227e3ff435f371a1980ec607c`); a newer core commit is adopted
  deliberately, not automatically.
- The pinned core's v0.5.0 modules (`two-level-verdict`, `evidence-binding`,
  `signature-evidence`) and the v0.4.0 `handoff-profile` module are available
  to callers, but this adapter's receipt envelope does not call them: a
  receipt records a payment, not a conformance grading or an approval
  handoff, so those modules are used from the core directly.

## License and naming

Apache-2.0. See [LICENSE](LICENSE). PayChain v2 is copyright 2026 Blockwave
Labs Co., Ltd. and maintained by Blockwave Labs (@minikwave). SoftLedger is not
affiliated with SoftLedger Inc. (softledger.com). The public npm scope is
`@softledgers`.

Security reports: see [SECURITY.md](SECURITY.md).
