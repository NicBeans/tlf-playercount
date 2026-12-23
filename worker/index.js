import { parseStatus } from "./status.js";

// The areas the dashboard can show, and the regions counted in each. New checks
// use a change here at once; every region's raw samples are already stored.
const AREAS = {
  EU: ["EastEurope"],
  Singapore: ["Singapore"],
};

const STATUS_URL = "https://hq.john-doe.xyz/Status";
const CHECK = 600;
const HOUR = 3600;
const DAY = 86400;

const inList = (regions) => `(${regions.map(() => "?").join(",")})`;
const floor = (ts, step) => ts - (ts % step);

async function fetchStatus() {
  let error;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(STATUS_URL, {
        headers: { Accept: "application/json", "User-Agent": "playercount-monitor/1.0" },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseStatus(await res.json(), Date.now());
    } catch (e) {
      error = e;
    }
  }
  throw error;
}

function rollup(db, table, step, ts, area, regions) {
  const from = floor(ts, step);
  return db.prepare(
    `INSERT OR REPLACE INTO ${table} (area, ts, total, peak, checks)
     SELECT ?, ?, SUM(p), MAX(p), COUNT(*) FROM (
       SELECT SUM(players) AS p FROM region_samples
       WHERE ts >= ? AND ts < ? AND region IN ${inList(regions)} GROUP BY ts
     ) HAVING COUNT(*) > 0`,
  ).bind(area, from, from, from + step, ...regions);
}

function rollupMaps(db, ts, area, regions) {
  const day = floor(ts, DAY);
  return db.prepare(
    `INSERT OR REPLACE INTO area_map_daily (area, ts, map_id, instance_type, total)
     SELECT ?, ?, map_id, instance_type, SUM(players) FROM server_samples
     WHERE ts >= ? AND ts < ? AND region IN ${inList(regions)} GROUP BY map_id, instance_type`,
  ).bind(area, day, day, day + DAY, ...regions);
}

async function collect(db, ts) {
  let status;
  try {
    status = await fetchStatus();
  } catch (e) {
    console.error("Check failed:", e);
    await db.prepare("INSERT OR IGNORE INTO checks (ts, ok, error) VALUES (?, 0, ?)")
      .bind(ts, String(e?.message ?? e).slice(0, 200)).run();
    return;
  }
  const region = db.prepare("INSERT OR REPLACE INTO region_samples VALUES (?, ?, ?, ?)");
  const server = db.prepare("INSERT OR REPLACE INTO server_samples VALUES (?, ?, ?, ?, ?, ?, ?)");
  // One batch is one transaction: a check is stored whole or not at all.
  await db.batch([
    db.prepare("INSERT OR REPLACE INTO checks (ts, ok, error) VALUES (?, 1, NULL)").bind(ts),
    ...status.regions.map((r) => region.bind(ts, r.region, r.players, r.servers)),
    ...status.servers.map((s) =>
      server.bind(ts, s.region, s.mapId, s.instanceType, s.players, s.maxPlayers, s.servers)),
    ...Object.entries(AREAS).flatMap(([area, regions]) => [
      rollup(db, "area_hourly", HOUR, ts, area, regions),
      rollup(db, "area_daily", DAY, ts, area, regions),
      rollupMaps(db, ts, area, regions),
    ]),
  ]);
}

async function readArea(db, ts, area, regions) {
  const today = floor(ts, DAY);
  const mapsSince = (days) =>
    db.prepare(
      `SELECT map_id, instance_type, SUM(total) AS total FROM area_map_daily
       WHERE area = ? AND ts >= ? GROUP BY map_id, instance_type`,
    ).bind(area, today - (days - 1) * DAY);

  const [samples, hourly, daily, maps24h, maps7d, maps30d, maps90d] = (await db.batch([
    db.prepare(
      `SELECT ts, SUM(players) AS players, SUM(servers) AS servers FROM region_samples
       WHERE ts > ? AND region IN ${inList(regions)} GROUP BY ts ORDER BY ts`,
    ).bind(ts - 7 * DAY, ...regions),
    db.prepare("SELECT ts, total, peak, checks FROM area_hourly WHERE area = ? AND ts >= ? ORDER BY ts")
      .bind(area, today - 89 * DAY),
    db.prepare("SELECT ts, total, peak, checks FROM area_daily WHERE area = ? ORDER BY ts").bind(area),
    db.prepare(
      `SELECT map_id, instance_type, SUM(players) AS total FROM server_samples
       WHERE ts > ? AND region IN ${inList(regions)} GROUP BY map_id, instance_type`,
    ).bind(ts - DAY, ...regions),
    mapsSince(7), mapsSince(30), mapsSince(90),
  ])).map((r) => r.results);

  const buckets = (rows) => rows.map((r) => [r.ts, r.total, r.peak, r.checks]);
  const maps = (rows) => rows.map((r) => [r.map_id, r.instance_type, r.total]);
  return {
    samples: samples.map((r) => [r.ts, r.players, r.servers]),
    hourly: buckets(hourly),
    daily: buckets(daily),
    maps: { "24h": maps(maps24h), "7d": maps(maps7d), "30d": maps(maps30d), "90d": maps(maps90d) },
  };
}

async function buildSnapshot(db, ts) {
  const lastCheck = await db.prepare("SELECT ts, ok FROM checks ORDER BY ts DESC LIMIT 1").first();
  const areas = {};
  for (const [area, regions] of Object.entries(AREAS)) {
    areas[area] = await readArea(db, ts, area, regions);
  }
  const body = JSON.stringify({ interval: CHECK, lastCheck, areas });
  await db.prepare("INSERT OR REPLACE INTO snapshot (id, body) VALUES (1, ?)").bind(body).run();
}

export default {
  async scheduled(event, env) {
    const ts = floor(Math.floor(event.scheduledTime / 1000), CHECK);
    await collect(env.DB, ts);
    await buildSnapshot(env.DB, ts);
  },

  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== "/api/data") return new Response("Not found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const row = await env.DB.prepare("SELECT body FROM snapshot WHERE id = 1").first();
    return new Response(row?.body ?? "null", {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" },
    });
  },
};
