"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("../Engine/server.cjs");
const { calculateSnapshot } = require("../Engine/src/snapshot.cjs");

test("Engine HTTP server serves /health and executes /run identically to snapshot.cjs", async (t) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });

  const state = {
    startMonth: "2026-10",
    months: 120,
    initial: {
      name: "엔진 테스트",
      age: 25,
      avatar: "seed",
      cash: 3000000,
      saved: 7000000,
      income: 2500000,
      expense: 1600000,
      target: 30000000,
    },
    monthlySaving: 700000,
    annualRate: 3,
    month: 0,
    changes: [],
    rateChanges: [],
    logs: [],
    events: [],
  };

  const run = await fetch(`${base}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state, months: 12 }),
  });
  assert.equal(run.status, 200);
  const actual = await run.json();
  const expected = calculateSnapshot(state, 12);
  assert.deepEqual(actual, expected);

  const invalid = await fetch(`${base}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "unknown", months: 12 }),
  });
  assert.equal(invalid.status, 422);

  const notFound = await fetch(`${base}/unknown`);
  assert.equal(notFound.status, 404);
});
