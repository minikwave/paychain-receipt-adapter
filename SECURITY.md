# Security Policy

## Scope

`@softledgers/paychain-receipt-adapter` is PayChain v2 — a SoftLedger-based,
standards-compatible payment and settlement receipt layer — and a pure, offline
reference adapter. It opens no network connections, reads no environment
variables, holds no keys and moves no funds. Every verdict is delegated to the
dependency-free `@softledgers/verify` core, which is published separately at
https://github.com/minikwave/softledger-verify.

A bug that makes a receipt verdict wrong is a security issue, because
downstream callers rely on these verdicts before treating an agent payment as
settled.

## Reporting a vulnerability

Please report suspected vulnerabilities to **contact@blockwavelabs.io** with:

- the affected module and version,
- a minimal input that reproduces the issue,
- the observed verdict and the verdict you expected,
- any impact you believe it has on a caller.

Do not open a public issue for a security report before we have confirmed and
fixed it. We will acknowledge receipt and keep you updated on the fix and
disclosure timeline. We do not currently run a paid bounty program.

If the issue is in a rule implemented by `@softledgers/verify` itself, please
also follow the security policy of that repository.

## What counts as a vulnerability

Examples of verdict-breaking behavior in this adapter:

- a `TEST` or `UNOFFICIAL` asset produces a `SETTLED` or `RECONCILED` verdict,
  or `SETTLEMENT_ASSET_UNAVAILABLE` is not reported for a non-official asset;
- a transfer to a destination other than the expected payee, or for a
  different amount, is accepted as execution evidence;
- a blank, whitespace-only or non-canonical transaction hash is accepted as an
  execution reference;
- an anchor leg that does not commit to the exact receipt payload hash is
  treated as a match, or a non-canonical / non-final anchor settles a receipt;
- a reorged or unobserved block is turned into a `FAILED` verdict instead of
  `INDETERMINATE` and HOLD;
- more than one transfer of the settlement token in one receipt is silently
  reduced to one;
- a standard receipt gives `credential: "PERMITTED"` or a non-hold verdict for
a recipient that is `NOT_EXPECTED` / `NOT_EVALUABLE`, a changed
method-specific state (for example a proxy implementation swap), or a first
payment without a published record naming the recipient;
- a revocation promptness `FAIL` or `NOT_EVALUABLE` is turned into a pass, or
a missing time becomes a zero delay;
- a classic `(hash(N), txIndex 0)` block-start anchor is accepted as an
end-of-block anchor, or block N+1 being unavailable falls back to block N;
- `createBoundedBlockReader` waits without a bound, or a permit is released
before cleanup finishes;
- `fundMovementByEvidenceChain` is anything other than `0`,
  `crossChainAssetTransferClaimed` is anything other than `false`, or
  `actionable` becomes `true`;
- an RPC endpoint, key, credential or network call is added to this adapter.

## Supported versions

| Version | Supported |
|---|---|
| 0.2.x | Yes |
| 0.1.x | Yes |

## Disclosure

We aim to confirm a report, provide a fix or mitigation plan, and publish a
coordinated disclosure within 90 days of the report, sooner when a fix is
ready.
