const MAX_AGE_MS = 30 * 60 * 1000;

const isCount = (n) => Number.isInteger(n) && n >= 0;

// Validates a /Status response and reduces it to rows. Throws rather than
// guessing, so a changed or broken API shows up as a gap and never as 0 players.
export function parseStatus(body, nowMs) {
  if (!Array.isArray(body?.regions) || !Array.isArray(body?.servers)) {
    throw new Error("Unexpected response shape");
  }
  const updated = Date.parse(body.updatedAtUtc);
  if (Number.isNaN(updated)) throw new Error("Missing updatedAtUtc");
  if (nowMs - updated > MAX_AGE_MS) throw new Error(`Stale data from ${body.updatedAtUtc}`);

  const regions = body.regions.map((r) => {
    if (typeof r.region !== "string" || !isCount(r.players) || !isCount(r.sessions)) {
      throw new Error("Unexpected region entry");
    }
    return { region: r.region, players: r.players, servers: r.sessions };
  });

  // Several servers can share a region, map and type, so add them up.
  const groups = new Map();
  for (const s of body.servers) {
    if (
      typeof s.region !== "string" || typeof s.mapId !== "string" ||
      typeof s.instanceType !== "string" || !isCount(s.players) || !isCount(s.maxPlayers)
    ) {
      throw new Error("Unexpected server entry");
    }
    const key = JSON.stringify([s.region, s.mapId, s.instanceType]);
    const g = groups.get(key) ?? {
      region: s.region, mapId: s.mapId, instanceType: s.instanceType,
      players: 0, maxPlayers: 0, servers: 0,
    };
    g.players += s.players;
    g.maxPlayers += s.maxPlayers;
    g.servers += 1;
    groups.set(key, g);
  }
  return { regions, servers: [...groups.values()] };
}
