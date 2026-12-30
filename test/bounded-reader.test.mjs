import { test } from "node:test";
import assert from "node:assert/strict";

import {
  resolveEndOfBlockAnchor,
  BlockSnapshotError,
  BLOCK_SNAPSHOT_ERROR,
} from "@softledgers/verify/block-snapshot";
import { createBoundedBlockReader } from "../src/bounded-reader.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NETWORK = "eip155:8453";

test("createBoundedBlockReader requires a reader with getBlock()", () => {
  assert.throws(() => createBoundedBlockReader(null), TypeError);
  assert.throws(() => createBoundedBlockReader({}), TypeError);
  assert.throws(
    () => createBoundedBlockReader({ getBlock: async () => null }, { poolSize: 0 }),
    RangeError,
  );
  assert.throws(
    () => createBoundedBlockReader({ getBlock: async () => null }, { timeoutMs: 0 }),
    RangeError,
  );
});

test("a free reader returns the header and releases its permit", async () => {
  const header = { network: NETWORK, number: 11, hash: "0x" + "11".repeat(32) };
  const bounded = createBoundedBlockReader(
    { getBlock: async (ref) => (ref.blockNumber === 11 ? header : null) },
    { poolSize: 1, timeoutMs: 50 },
  );
  const got = await bounded.getBlock({ network: NETWORK, blockNumber: 11 });
  assert.deepEqual(got, header);
  assert.equal(bounded.pool.stats().inFlight, 0);
  assert.equal(bounded.pool.stats().waiting, 0);
});

test("a saturated reader returns null after the bound instead of hanging", async () => {
  let release = null;
  const header = { network: NETWORK, number: 1, hash: "0x" + "aa".repeat(32) };
  const slow = {
    getBlock(ref) {
      if (ref.blockNumber === 1) {
        return new Promise((resolve) => {
          release = () => resolve({ ...header, number: 1 });
        });
      }
      return Promise.resolve({ ...header, number: ref.blockNumber });
    },
  };
  const bounded = createBoundedBlockReader(slow, { poolSize: 1, timeoutMs: 25 });
  const first = bounded.getBlock({ network: NETWORK, blockNumber: 1 });
  await sleep(5);
  assert.equal(bounded.pool.stats().inFlight, 1);

  const started = Date.now();
  const second = await bounded.getBlock({ network: NETWORK, blockNumber: 2 });
  const elapsed = Date.now() - started;
  assert.equal(second, null);
  assert.ok(elapsed >= 10, `waited ${elapsed} ms`);
  assert.equal(bounded.pool.stats().inFlight, 1);

  release();
  const firstHeader = await first;
  assert.equal(firstHeader.number, 1);
  assert.equal(bounded.pool.stats().inFlight, 0);

  const third = await bounded.getBlock({ network: NETWORK, blockNumber: 3 });
  assert.equal(third.number, 3);
});

test("a throwing reader returns null and does not leak its permit", async () => {
  const bounded = createBoundedBlockReader(
    {
      getBlock: async () => {
        throw new Error("reader unavailable");
      },
    },
    { poolSize: 1, timeoutMs: 50 },
  );
  assert.equal(await bounded.getBlock({ network: NETWORK, blockNumber: 1 }), null);
  assert.equal(bounded.pool.stats().inFlight, 0);
  assert.equal(await bounded.getBlock({ network: NETWORK, blockNumber: 2 }), null);
  assert.equal(bounded.pool.stats().inFlight, 0);
});

test("a saturated bounded reader makes resolveEndOfBlockAnchor fail closed", async () => {
  let release = null;
  const reader = {
    getBlock(ref) {
      if (ref.blockNumber === 1) {
        return new Promise((resolve) => {
          release = () => resolve({ network: NETWORK, number: 1, hash: "0x" + "11".repeat(32) });
        });
      }
      return Promise.resolve({
        network: NETWORK,
        number: ref.blockNumber,
        hash: "0x" + "22".repeat(32),
      });
    },
  };
  const bounded = createBoundedBlockReader(reader, { poolSize: 1, timeoutMs: 25 });
  const held = bounded.getBlock({ network: NETWORK, blockNumber: 1 });
  await sleep(5);

  await assert.rejects(
    () => resolveEndOfBlockAnchor(bounded, { network: NETWORK, blockNumber: 100 }),
    (error) =>
      error instanceof BlockSnapshotError &&
      error.code === BLOCK_SNAPSHOT_ERROR.NEXT_BLOCK_UNAVAILABLE,
  );

  release();
  await held;
  const anchor = await resolveEndOfBlockAnchor(bounded, {
    network: NETWORK,
    blockNumber: 100,
  });
  assert.equal(anchor.anchorBlockNumber, 101);
  assert.equal(anchor.txIndex, 0);
});
