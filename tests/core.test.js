import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  empty,
  check,
  initCategories,
  money,
  validDate,
  autoMatch,
  categoryReport,
  postDue,
} from "../app/ui/ledger.js";
import { parseOFX } from "../app/ui/ofx.js";
import store from "../app/storage.cjs";
import reader from "../app/money-reader.cjs";

test("new ledgers contain no financial records", () => {
  const ledger = empty();
  initCategories(ledger);
  check(ledger);
  for (const key of [
    "accounts",
    "entries",
    "statements",
    "schedules",
    "payeeRules",
  ])
    assert.deepEqual(ledger[key], []);
  assert.equal(ledger.money, undefined);
  assert.equal(postDue(ledger, new Date().toISOString().slice(0, 10)), 0);
  assert.deepEqual(categoryReport(ledger, new Set(), "", ""), [[], []]);
});

test("penny precision and calendar validation", () => {
  assert.equal(money("0.01"), 1);
  assert.equal(money("-0,01"), -1);
  assert.throws(() => money("0.001"));
  assert.equal(validDate("2000-02-29"), true);
  assert.equal(validDate("1900-02-29"), false);
});

test("a difference cannot be matched using an empty register", () => {
  assert.equal(autoMatch([], 1).mode, "none");
  assert.deepEqual(autoMatch([], 0).ids, []);
});

test("invalid input is rejected by both importers", async () => {
  assert.throws(() => reader.cabinet(Buffer.alloc(0)));
  await assert.rejects(parseOFX(Buffer.alloc(0)));
});

test("encrypted empty backup round-trips and detects tampering", () => {
  const key = randomBytes(32).toString("hex");
  const bytes = store.pack(empty(), key);
  assert.deepEqual(store.unpack(bytes, key), empty());
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => store.unpack(bytes, key));
});
