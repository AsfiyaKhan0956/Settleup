import assert from "node:assert/strict";
import test from "node:test";
import {
  allocatePaiseByWeights,
  calculateEqualPaise,
  calculateExactPaise,
  calculateItemwisePaise,
  calculatePercentagePaise,
  percentageTextToBasisPoints,
  rupeesTextToPaise,
} from "../shared/paise.ts";

test("decimal rupees parse to paise without float conversion", () => {
  assert.equal(rupeesTextToPaise("0.01"), 1);
  assert.equal(rupeesTextToPaise("100000000000.99"), 10_000_000_000_099);
  assert.throws(() => rupeesTextToPaise("1.001"));
  assert.throws(() => rupeesTextToPaise("1e2"));
});

test("percentage decimal parses into basis points with defined precision", () => {
  assert.equal(percentageTextToBasisPoints("25.50"), 2550);
  assert.equal(percentageTextToBasisPoints("100"), 10_000);
  assert.throws(() => percentageTextToBasisPoints("25.501"));
  assert.throws(() => percentageTextToBasisPoints("100.01"));
});

test("largest remainder is deterministic across request order and conserves paise", () => {
  const entries = [
    { key: "guest:2", weight: 1n },
    { key: "member:10", weight: 1n },
    { key: "member:2", weight: 1n },
  ];
  const a = allocatePaiseByWeights(2, entries);
  const b = allocatePaiseByWeights(2, [...entries].reverse());
  assert.deepEqual([...a].sort(), [...b].sort());
  assert.equal([...a.values()].reduce((sum, value) => sum + value, 0), 2);
  assert.equal(a.get("guest:2"), 0);
  assert.equal(a.get("member:10"), 1);
  assert.equal(a.get("member:2"), 1);
});

test("equal, exact and percentage splits accept guests and reject duplicate keys", () => {
  const member = { kind: "member" as const, userId: 7 };
  const guest = { kind: "guest" as const, guestMemberId: 9 };
  assert.deepEqual([...calculateEqualPaise(5, [member, guest])].sort(), [["guest:9", 2], ["member:7", 3]].sort());
  assert.deepEqual([...calculateExactPaise(5, [{ ref: member, amountPaise: 2 }, { ref: guest, amountPaise: 3 }])].sort(), [["guest:9", 3], ["member:7", 2]].sort());
  assert.deepEqual([...calculatePercentagePaise(100, [{ ref: member, basisPoints: 5000 }, { ref: guest, basisPoints: 5000 }])].sort(), [["guest:9", 50], ["member:7", 50]].sort());
  assert.throws(() => calculateEqualPaise(4, [member, member]));
  assert.throws(() => calculateExactPaise(4, [{ ref: member, amountPaise: -1 }]));
  assert.throws(() => calculatePercentagePaise(4, [{ ref: member, basisPoints: 5000 }]));
});

test("item-wise split allocates adjustments and reconciles exactly", () => {
  const member = { kind: "member" as const, userId: 1 };
  const guest = { kind: "guest" as const, guestMemberId: 4 };
  const result = calculateItemwisePaise([
    { key: "meal", totalPaise: 101, consumers: [member, guest] },
    { key: "drink", totalPaise: 99, consumers: [guest] },
  ], 3, 1, 2);
  assert.equal(result.subtotalPaise, 200);
  assert.equal(result.totalPaise, 202);
  assert.equal([...result.shares.values()].reduce((sum, value) => sum + value, 0), 202);
  assert.equal(result.shares.get("member:1"), 52);
  assert.equal(result.shares.get("guest:4"), 150);
});

test("paise overflow and invalid identities fail closed", () => {
  assert.throws(() => allocatePaiseByWeights(Number.MAX_SAFE_INTEGER + 1, [{ key: "member:1", weight: 1n }]));
  assert.throws(() => calculateEqualPaise(1, [{ kind: "guest", guestMemberId: -1 }]));
});

