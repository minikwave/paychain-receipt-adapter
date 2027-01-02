import { test } from "node:test";
import assert from "node:assert/strict";

import {
  X402_RESOURCE_RULESET,
  X402_RESOURCE_REASON,
  cutResourceAtFirstHash,
  describeX402Resource,
} from "../src/x402-resource.js";
import {
  buildStandardReceipt,
  evaluateStandardBinding,
  STANDARD_VERDICT,
} from "../src/standard-receipt.js";

test("x402 PR #5011: the stored resource stays verbatim; the MCP base cuts at the first #", () => {
  const record = {
    resource: "https://x/y#tool#tool",
    type: "mcp",
    extensions: { bazaar: { info: { input: { toolName: "tool" } } } },
  };
  const view = describeX402Resource(record);
  assert.equal(view.ruleset, X402_RESOURCE_RULESET);
  assert.equal(view.ok, true);
  assert.equal(view.resourceStored, "https://x/y#tool#tool");
  assert.equal(view.resourceBase, "https://x/y");
  assert.equal(view.toolName, "tool");
  assert.deepEqual(view.identity, ["https://x/y", "tool"]);
  assert.equal(view.fragmentPresent, true);
  // Not a trailing-fragment strip: rsplit would leave url#tool.
  assert.notEqual(cutResourceAtFirstHash(record.resource), "https://x/y#tool");
});

test("x402 PR #5011: no normalization of trailing slash, case, percent-encoding or port", () => {
  const base = describeX402Resource("https://x/y");
  assert.equal(base.ok, true);
  assert.equal(base.resourceStored, "https://x/y");
  assert.notEqual(describeX402Resource("https://x/y/").resourceStored, base.resourceStored);
  assert.notEqual(describeX402Resource("https://X/y").resourceStored, base.resourceStored);
  assert.notEqual(describeX402Resource("https://x/%79").resourceStored, base.resourceStored);
  assert.notEqual(describeX402Resource("https://x:443/y").resourceStored, base.resourceStored);
});

test("x402 PR #5011: the tool name is read from the extension, not from the fragment", () => {
  const ok = describeX402Resource({
    resource: "https://x/y#alpha",
    type: "mcp",
    extensions: { bazaar: { info: { input: { toolName: "beta" } } } },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.toolName, "beta");
  assert.deepEqual(ok.identity, ["https://x/y", "beta"]);

  const missing = describeX402Resource({
    resource: "https://x/y#beta",
    type: "mcp",
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, X402_RESOURCE_REASON.TOOL_NAME_MISSING);
  assert.equal(missing.resourceStored, "https://x/y#beta");
});

test("x402 PR #5011: an http resource is stored verbatim without an identity tuple", () => {
  const view = describeX402Resource({ resource: "https://x/y#frag", type: "http" });
  assert.equal(view.ok, true);
  assert.equal(view.resourceStored, "https://x/y#frag");
  assert.equal(view.resourceBase, "https://x/y#frag");
  assert.equal(view.identity, null);
});

test("the StandardReceiptV2 envelope records the x402 resource binding without changing the verdict", () => {
  const REALM = "merchant.example";
  const binding = {
    realm: REALM,
    paymentMethod: "x402",
    network: "eip155:8453",
    recipient: "0x1111111111111111111111111111111111111111",
    resource: {
      resource: "https://x/y#tool#tool",
      type: "mcp",
      extensions: { bazaar: { info: { input: { toolName: "tool" } } } },
    },
  };
  const evaluated = evaluateStandardBinding("x402", binding);
  // The resource record is ignored by the recipient-binding core.
  assert.equal(evaluated.input.resource.resource, "https://x/y#tool#tool");

  const envelope = buildStandardReceipt({
    standard: "x402",
    binding,
    transfer: undefined,
  });
  // No transfer: the verdict is NOT_EVALUABLE, and the resource binding is
  // still recorded verbatim beside it.
  assert.equal(envelope.verdict, STANDARD_VERDICT.NOT_EVALUABLE);
  assert.equal(envelope.resourceBinding.ok, true);
  assert.equal(envelope.resourceBinding.resourceStored, "https://x/y#tool#tool");
  assert.deepEqual(envelope.resourceBinding.identity, ["https://x/y", "tool"]);

  // Another standard does not carry an x402 resource binding.
  const other = buildStandardReceipt({
    standard: "MPP",
    binding: { ...binding, paymentMethod: "evm-charge" },
    transfer: undefined,
  });
  assert.equal(other.resourceBinding, null);
});
