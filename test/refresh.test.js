import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import worker from "../worker/index.js";

test("manual refresh shares a one-minute cooldown and preserves scheduled history", async (t) => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of ["0001_init.sql", "0002_areas.sql", "0003_manual_refresh.sql"]) {
    sql.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  }
  const snapshot = { interval: 600, lastCheck: { ts: 600, ok: 1 }, areas: { EU: { samples: [[600, 3, 1]] } } };
  sql.prepare("INSERT INTO snapshot (id, body) VALUES (1, ?)").run(JSON.stringify(snapshot));

  const env = { DB: {
    prepare(query) {
      const statement = sql.prepare(query);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first(column) {
          const row = statement.get(...args);
          return row ? (column ? row[column] : row) : null;
        },
        async run() { statement.run(...args); },
      };
    },
  } };
  const send = (path, options) => worker.fetch(new Request(`https://tracker.example${path}`, options), env);
  const post = { method: "POST" };
  const source = t.mock.method(globalThis, "fetch", async () => Response.json({
    updatedAtUtc: new Date().toISOString(),
    regions: [
      { region: "EastEurope", players: 7, sessions: 2 },
      { region: "Singapore", players: 4, sessions: 1 },
    ],
    servers: [],
  }));

  assert.equal((await send("/api/refresh")).status, 405);
  assert.equal((await send("/api/refresh", { ...post, headers: { Origin: "https://other.example" } })).status, 403);
  const responses = await Promise.all(Array.from({ length: 12 }, () => send("/api/refresh", post)));
  assert.equal(source.mock.callCount(), 1);
  assert.equal(responses.filter((res) => res.status === 200).length, 1);
  const success = await responses.find((res) => res.ok).json();
  assert.deepEqual(success.areas, snapshot.areas);
  assert.deepEqual(success.live.areas.EU, [success.live.ts, 7, 2]);
  assert.deepEqual(success.live.areas.Singapore, [success.live.ts, 4, 1]);
  for (const res of responses.filter((res) => !res.ok)) {
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("Retry-After")) > 0);
    assert.equal((await res.json()).refreshAvailableAt, success.refreshAvailableAt);
  }
  assert.deepEqual(await (await send("/api/data")).json(), success);

  sql.exec("UPDATE manual_refresh SET started_at = started_at - 60000");
  source.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  t.mock.method(console, "error", () => {});
  const failed = await send("/api/refresh", post);
  assert.equal(failed.status, 502);
  assert.equal((await send("/api/refresh", post)).status, 429);
  assert.equal(source.mock.callCount(), 3);
  assert.deepEqual((await (await send("/api/data")).json()).live, success.live);
});
