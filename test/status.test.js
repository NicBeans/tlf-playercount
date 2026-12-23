import test from "node:test";
import assert from "node:assert/strict";
import { parseStatus } from "../worker/status.js";

const now = Date.parse("2026-12-23T09:30:00Z");
const server = (over) => ({
  region: "EastEurope", mapId: "/M", instanceType: "Solo", players: 1, maxPlayers: 12, ...over,
});
const body = (over) => ({
  updatedAtUtc: "2026-12-23T09:29:50Z",
  regions: [{ region: "EastEurope", sessions: 2, players: 3 }],
  servers: [server(), server({ players: 2 })],
  ...over,
});

test("adds up servers that share region, map and type", () => {
  assert.deepEqual(parseStatus(body(), now), {
    regions: [{ region: "EastEurope", players: 3, servers: 2 }],
    servers: [{
      region: "EastEurope", mapId: "/M", instanceType: "Solo", players: 3, maxPlayers: 24, servers: 2,
    }],
  });
});

test("rejects broken, incomplete or stale responses instead of counting 0", () => {
  assert.throws(() => parseStatus({}, now), /shape/);
  assert.throws(() => parseStatus(body({ updatedAtUtc: undefined }), now), /updatedAtUtc/);
  assert.throws(() => parseStatus(body({ updatedAtUtc: "2026-12-23T08:00:00Z" }), now), /Stale/);
  assert.throws(() => parseStatus(body({ servers: [server({ players: null })] }), now), /server/);
  assert.throws(() => parseStatus(body({ regions: [{ region: "EastEurope" }] }), now), /region/);
});
