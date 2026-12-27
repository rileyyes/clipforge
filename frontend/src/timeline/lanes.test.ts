import { test } from "node:test";
import assert from "node:assert/strict";
import { packRows } from "./lanes";

test("overlapping items get their own rows, up to the limit", () => {
  const r = packRows([{ start: 0, duration: 5 }, { start: 2, duration: 2 }, { start: 5, duration: 1 }, { start: 3, duration: 1 }], 3);
  assert.deepEqual(r.list.map((x) => [x.start, x.row]), [[0, 0], [2, 1], [3, 2], [5, 0]]);
  assert.equal(r.rows, 3);
  assert.equal(packRows([{ start: 0, duration: 9 }, { start: 1, duration: 9 }, { start: 2, duration: 9 }], 2).rows, 2);
  assert.equal(packRows([], 3).rows, 1);
});
test("tiny items keep room to be clicked", () => {
  assert.deepEqual(packRows([{ start: 0, duration: 0.05 }, { start: 0.3, duration: 0.05 }], 2, 0.5).list.map((x) => x.row), [0, 1]);
});
