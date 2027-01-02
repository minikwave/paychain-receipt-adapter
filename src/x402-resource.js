/**
 * x402 resource binding for a StandardReceiptV2 envelope.
 *
 * Source: x402 specification v2 §8.3 after x402-foundation/x402 PR #5011 head
 * `3b922d9` — the MCP tool identity is (`resource` cut at the FIRST `#`,
 * `extensions.bazaar.info.input.toolName`). The stored `resource` string
 * stays intact and is never normalized (no trailing-slash, case,
 * percent-encoding or default-port normalization); the fragment drops out
 * only when the identity tuple is built, and the tool name is read only from
 * the extension — never parsed from the fragment.
 *
 * The adapter records the resource exactly as the caller supplied it and, for
 * an MCP record, the identity tuple. The verdict on a payment still comes
 * from `@softledgers/verify`.
 */

export const X402_RESOURCE_RULESET = "x402-spec-v2-8.3-pr5011-3b922d9";

export const X402_RESOURCE_REASON = Object.freeze({
  RESOURCE_MISSING: "resource_missing",
  TOOL_NAME_MISSING: "tool_name_missing",
});

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Cut at the first `#`; the stored string is never changed. */
export function cutResourceAtFirstHash(resource) {
  if (typeof resource !== "string") return null;
  const index = resource.indexOf("#");
  return index === -1 ? resource : resource.slice(0, index);
}

/**
 * Describe one x402 resource binding without normalizing it.
 *
 * @param {string | { resource?: unknown, type?: unknown, extensions?: unknown }} input
 *   the raw resource string, or an x402 discovery record
 * @returns {{
 *   ruleset: string,
 *   ok: boolean,
 *   reason: string | null,
 *   type: string | null,
 *   resourceStored: string | null,
 *   resourceBase: string | null,
 *   toolName: string | null,
 *   identity: [string, string] | null,
 *   fragmentPresent: boolean
 * }}
 */
export function describeX402Resource(input) {
  const record = isPlainObject(input) ? input : { resource: input };
  const resource = record.resource;
  const type = typeof record.type === "string" ? record.type : null;
  const base = { ruleset: X402_RESOURCE_RULESET, type };
  if (typeof resource !== "string" || resource.length === 0) {
    return {
      ...base,
      ok: false,
      reason: X402_RESOURCE_REASON.RESOURCE_MISSING,
      resourceStored: null,
      resourceBase: null,
      toolName: null,
      identity: null,
      fragmentPresent: false,
    };
  }
  const resourceStored = resource;
  const fragmentPresent = resource.includes("#");
  if (type === "mcp") {
    const toolName = record.extensions?.bazaar?.info?.input?.toolName;
    if (typeof toolName !== "string" || toolName.length === 0) {
      return {
        ...base,
        ok: false,
        reason: X402_RESOURCE_REASON.TOOL_NAME_MISSING,
        resourceStored,
        resourceBase: cutResourceAtFirstHash(resource),
        toolName: null,
        identity: null,
        fragmentPresent,
      };
    }
    const resourceBase = cutResourceAtFirstHash(resource);
    return {
      ...base,
      ok: true,
      reason: null,
      resourceStored,
      resourceBase,
      toolName,
      identity: [resourceBase, toolName],
      fragmentPresent,
    };
  }
  return {
    ...base,
    ok: true,
    reason: null,
    resourceStored,
    resourceBase: resourceStored,
    toolName: null,
    identity: null,
    fragmentPresent,
  };
}
