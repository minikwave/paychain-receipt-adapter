/**
 * Bounded block reader — wrap a caller-supplied block reader so every call
 * takes a permit with a deadline.
 *
 * Two production failure modes motivate this wrapper:
 *
 *   - a reader call that waits for a concurrency permit without a bound;
 *   - an abandoned call that keeps its permit.
 *
 * The permit pool comes from `@softledgers/verify/bounded-wait`. A call that
 * cannot get a permit within `timeoutMs`, or whose work throws, returns
 * `null` — the same answer as a missing header. `resolveEndOfBlockAnchor`
 * turns that into NEXT_BLOCK_UNAVAILABLE and the receipt holds; it never
 * hangs and never falls back to block N.
 *
 * No network client is included: the caller supplies the reader.
 */
import {
  assertBoundedTimeoutMs,
  createPermitPool,
  runWithHeldPermit,
} from "@softledgers/verify/bounded-wait";

/**
 * @param {{ getBlock: (ref: { network: string, blockNumber?: number,
 *                            blockHash?: string }) => any }} reader
 * @param {{ poolSize?: number, timeoutMs?: number }} [options]
 */
export function createBoundedBlockReader(reader, options = {}) {
  if (!reader || typeof reader.getBlock !== "function") {
    throw new TypeError("block reader with getBlock() is required");
  }
  const poolSize = options.poolSize ?? 4;
  const timeoutMs = assertBoundedTimeoutMs(options.timeoutMs ?? 5000);
  const pool = createPermitPool(poolSize);
  return Object.freeze({
    pool,
    async getBlock(ref) {
      const result = await runWithHeldPermit(
        pool,
        { timeoutMs },
        () => reader.getBlock(ref),
      );
      if (!result.ok) return null;
      return result.value;
    },
  });
}
