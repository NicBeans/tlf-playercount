const HOUR = 3600;
const DAY = 86400;
const RANGES = {
  "24h": { label: "24 hours", peakLabel: "24-hour peak", span: DAY },
  "7d": { label: "7 days", peakLabel: "7-day peak", span: 7 * DAY },
  "30d": { label: "30 days", peakLabel: "30-day peak", span: 30 * DAY },
  "90d": { label: "90 days", peakLabel: "90-day peak", span: 90 * DAY },
};
// Names from the game's own map table.
const MAPS = {
  MP_Map01_P: "Bright Sands",
  MP_Map02_P: "Crescent Falls",
  MP_AlienCaverns_P: "Tharis Island",
  TestMap_PathB_CombatArenaTemplate_P: "Combat Arena",
  Station_P: "Station",
};

const $ = (id) => document.getElementById(id);
const tip = $("tip");
let dismissTip;
let data = null;
let range = "24h";
let refreshAvailableAt = 0;
let refreshing = false;
let loadId = 0;
// The area is kept in the address, so a view can be bookmarked or shared.
let area = "EU";

// ---- helpers ----

function add(node, attrs, children) {
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}
const h = (tag, attrs = {}, ...children) => add(document.createElement(tag), attrs, children);
const s = (tag, attrs = {}, ...children) =>
  add(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, children);

const mapName = (id) => {
  const key = id.split(".").pop();
  return MAPS[key] ?? key;
};
const num = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
const date = (t, opts) => new Date(t * 1000).toLocaleString(undefined, opts);
const dayTime = (t) => date(t, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const utcDay = (t) => date(t, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const pad = (n) => String(n).padStart(2, "0");
const empty = () => h("p", { class: "muted empty" }, "No data for this period yet.");

function ago(t) {
  const min = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

const toPoint = ([t, total, peak, checks]) => ({ t, avg: total / checks, peak });

function regroup(rows, step) {
  const groups = new Map();
  for (const [t, total, peak, checks] of rows) {
    const start = t - (t % step);
    const g = groups.get(start) ?? [start, 0, 0, 0];
    groups.set(start, [start, g[1] + total, Math.max(g[2], peak), g[3] + checks]);
  }
  return [...groups.values()].map(toPoint);
}

// A half-finished day would look like a crash at the end of the line, so today is
// left out once there are enough full days to draw one.
function dailyPoints(rows, today) {
  const full = rows.filter(([t]) => t < today);
  return (full.length >= 2 ? full : rows).map(toPoint);
}

function table(headers, rows) {
  return h("details", {}, h("summary", {}, "Show as table"),
    h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Data table" }, h("table", {},
      h("thead", {}, h("tr", {}, ...headers.map((x) => h("th", {}, x)))),
      h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((x) => h("td", {}, x))))))));
}

// Redrawing must not close a table the reader has open.
function replace(el, ...children) {
  const open = el.querySelector("details")?.open;
  el.replaceChildren(...children);
  const details = el.querySelector("details");
  if (open && details) details.open = true;
}

function legend(items, boxes) {
  return h("div", { class: boxes ? "legend boxes" : "legend" }, ...items.map(([name, color]) =>
    h("span", {}, h("i", { style: `background:${color}` }), name)));
}

function showTip(x, y, title, rows, dismiss) {
  if (dismissTip !== dismiss) dismissTip?.();
  dismissTip = dismiss;
  tip.replaceChildren(h("div", {}, title), ...rows.map(([value, name, color]) =>
    h("div", {}, h("i", { style: `background:${color}` }), h("b", {}, value), ` ${name}`)));
  tip.hidden = false;
  const box = tip.getBoundingClientRect();
  const left = x + 14 + box.width > innerWidth ? x - box.width - 14 : x + 14;
  tip.style.left = `${Math.max(4, Math.min(left, innerWidth - box.width - 4))}px`;
  tip.style.top = `${Math.max(4, Math.min(y - box.height - 10, innerHeight - box.height - 4))}px`;
}
function hideTip() {
  tip.hidden = true;
  dismissTip?.();
  dismissTip = undefined;
}

// ---- axes ----

function yScale(max, height) {
  const rough = Math.max(max, 4) / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((x) => x >= rough));
  const top = Math.ceil(Math.max(max, 4) / step) * step;
  const ticks = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  return { ticks, y: (v) => height - (v / top) * height };
}

function yGrid(scale, left, right) {
  return scale.ticks.flatMap((v) => [
    s("line", { x1: left, x2: right, y1: scale.y(v), y2: scale.y(v), stroke: v ? "var(--grid)" : "var(--axis)" }),
    s("text", { x: left - 8, y: scale.y(v) + 4, "text-anchor": "end" }, num(v)),
  ]);
}

// Ticks fall on round local times. "Wall" is local time written as if it were UTC.
function timeTicks(from, to, count, utc) {
  const offset = (t) => (utc ? 0 : -new Date(t * 1000).getTimezoneOffset() * 60);
  const steps = [HOUR / 6, HOUR / 2, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 90 * DAY, 180 * DAY, 365 * DAY];
  const step = steps.find((x) => x >= (utc ? DAY : 0) && (to - from) / x <= count) ?? steps.at(-1);
  const ticks = [];
  for (let wall = Math.ceil((from + offset(from)) / step) * step; ; wall += step) {
    const t = wall - offset(wall);
    if (t > to) return ticks;
    const clock = step < DAY && wall % DAY !== 0;
    ticks.push({ t, label: date(wall, clock
      ? { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }
      : { day: "numeric", month: "short", timeZone: "UTC", ...(step >= 90 * DAY && { year: "2-digit" }) }) });
  }
}

// ---- charts ----

// points: {t, avg, peak}. A single series has avg === peak, so only one line is drawn.
function lineChart(el, { points, step, from, to, utc, two, name, title, primary = false }) {
  if (!points.length) return replace(el, empty());
  const W = el.clientWidth;
  const H = primary ? Math.round(Math.min(400, Math.max(203, Math.min(W * .32, innerHeight * .28)))) : 150;
  const R = W - 20;
  const scale = yScale(Math.max(...points.map((p) => p.peak)), H);
  const L = Math.max(30, num(scale.ticks.at(-1)).length * 7 + 10);
  const span = Math.max(to - from, 1);
  const x = (t) => L + ((t - from) / span) * (R - L);
  const series = two
    ? [["peak", "Peak", "var(--s2)"], ["avg", "Average", "var(--s1)"]]
    : [["avg", name, "var(--s1)"]];

  // Missing checks break the line instead of being drawn over.
  const runs = [];
  points.forEach((p, i) => {
    if (i && p.t - points[i - 1].t <= step * 1.5) runs.at(-1).push(p);
    else runs.push([p]);
  });

  const svg = s("svg", {
    class: "chart", viewBox: `0 -8 ${W} ${H + 34}`, height: H + 34, tabindex: "0", role: "img",
    "aria-label": `${title}. Use the left and right arrow keys to read values.`,
  }, ...yGrid(scale, L, R));
  const fill = `${el.id}-fill`;
  svg.append(s("defs", {}, s("linearGradient", { id: fill, x2: "0%", y2: "100%" },
    s("stop", { "stop-color": "var(--s1)", "stop-opacity": .22 }),
    s("stop", { offset: "100%", "stop-color": "var(--s1)", "stop-opacity": .015 }))));
  let lastLabelEnd = 0;
  for (const { t, label } of timeTicks(from, to, Math.max(2, Math.floor(W / 102)), utc)) {
    const half = label.length * 3.5;
    const tick = x(t);
    const center = Math.min(Math.max(half + 2, tick), W - half - 2);
    if (center - half < lastLabelEnd) continue;
    if (primary) svg.append(s("line", { x1: tick, x2: tick, y1: 0, y2: H, stroke: "var(--grid)", opacity: .65 }));
    svg.append(s("text", { x: center, y: H + 20, "text-anchor": "middle" }, label));
    lastLabelEnd = center + half + 8;
  }
  // Keep both traces above the area fill when average and peak are close.
  const traces = [];
  for (const [key, , color] of series) {
    for (const run of runs) {
      const line = run.map((p) => `${x(p.t).toFixed(1)},${scale.y(p[key]).toFixed(1)}`).join("L");
      if (run.length === 1) {
        const r = key === "peak" ? 4 : 3;
        traces.push(s("circle", { cx: x(run[0].t), cy: scale.y(run[0][key]), r, fill: color }));
        continue;
      }
      if (key === "avg") {
        svg.append(s("path", { d: `M${x(run[0].t)},${H}L${line}L${x(run.at(-1).t)},${H}Z`, fill: `url(#${fill})` }));
      }
      traces.push(s("path", { d: `M${line}`, fill: "none", stroke: color, "stroke-width": key === "peak" ? 2.5 : 1.8, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    }
  }
  svg.append(...traces);
  if (primary && !two) {
    const last = points.at(-1);
    svg.append(s("circle", {
      cx: x(last.t), cy: scale.y(last.avg), r: 4.5, fill: "var(--s1)", stroke: "var(--panel)", "stroke-width": 2,
    }));
  }

  const hair = s("line", { y1: 0, y2: H, stroke: "var(--axis)" });
  const dots = series.map(([, , color]) => s("circle", { r: 4, fill: color, stroke: "var(--panel)", "stroke-width": 2 }));
  const cursor = s("g", { class: "cursor", visibility: "hidden" }, hair, ...dots);
  svg.append(cursor);
  const label = (p) => (utc ? `${utcDay(p.t)} (UTC)` : step > HOUR ? `${dayTime(p.t)} – ${date(p.t + step, { hour: "2-digit", minute: "2-digit" })}` : dayTime(p.t));

  let index = points.length - 1;
  const clearCursor = () => cursor.setAttribute("visibility", "hidden");
  const show = (i, announce = false) => {
    index = Math.min(points.length - 1, Math.max(0, i));
    const p = points[index], px = x(p.t), box = svg.getBoundingClientRect();
    hair.setAttribute("x1", px);
    hair.setAttribute("x2", px);
    dots.forEach((d, k) => { d.setAttribute("cx", px); d.setAttribute("cy", scale.y(p[series[k][0]])); });
    cursor.setAttribute("visibility", "visible");
    const readings = series.map(([key, n, color]) => [num(p[key]), n.toLowerCase(), color]);
    showTip(box.left + px, box.top + 60, label(p), readings, clearCursor);
    if (announce) $("chart-reading").textContent = `${label(p)}. ${readings.map(([v, n]) => `${n} ${v}`).join(", ")}.`;
  };
  const inspect = (e) => {
    const t = from + ((e.clientX - svg.getBoundingClientRect().left - L) / (R - L)) * span;
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(points[best].t - t)) best = i; });
    show(best);
  };
  svg.addEventListener("pointermove", inspect);
  svg.addEventListener("click", inspect);
  svg.addEventListener("pointerleave", hideTip);
  svg.addEventListener("focus", () => { if (svg.matches(":focus-visible")) show(points.length - 1, true); });
  svg.addEventListener("blur", hideTip);
  svg.addEventListener("keydown", (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move) { e.preventDefault(); show(index + move, true); }
  });

  const rows = points.toReversed().map((p) => [label(p), ...series.map(([key]) => num(p[key]))]);
  const count = points.length === 1 ? "1 data point" : `${num(points.length)} data points`;
  const key = h("div", { class: "chart-key" }, legend(series.map(([, n, c]) => [n, c])),
    h("span", {}, utc ? "UTC" : "Local time", ...(primary || points.length === 1 ? [` · ${count}`] : [])));
  replace(el, svg, key, table(["Time", ...series.map(([, n]) => n)], rows));
}

function hoursChart(el, rows) {
  const hours = Array.from({ length: 24 }, () => ({ total: 0, checks: 0 }));
  for (const [t, total, , checks] of rows) {
    const g = hours[new Date(t * 1000).getHours()];
    g.total += total;
    g.checks += checks;
  }
  const values = hours.map((g) => (g.checks ? g.total / g.checks : null));
  const known = values.filter((v) => v !== null);
  if (!known.length) return replace(el, empty());

  const W = el.clientWidth, H = 150;
  const max = Math.max(...known), scale = yScale(max, H);
  const L = Math.max(30, num(scale.ticks.at(-1)).length * 7 + 10);
  const slot = (W - L) / 24, bar = Math.min(24, slot - 2);
  const svg = s("svg", { class: "chart", viewBox: `0 -12 ${W} ${H + 34}`, height: H + 34, role: "group", "aria-label": "Average players by hour of day" },
    ...yGrid(scale, L, W));
  const name = (i) => `${pad(i)}:00–${pad((i + 1) % 24)}:00`;
  values.forEach((v, i) => {
    const x0 = L + i * slot + (slot - bar) / 2;
    if (i % 4 === 0) svg.append(s("text", { x: x0 + bar / 2, y: H + 20, "text-anchor": "middle" }, `${pad(i)}:00`));
    if (v === null) return;
    const y = scale.y(v), r = Math.min(4, bar / 2, H - y);
    const mark = s("path", {
      d: `M${x0},${H}V${y + r}q0,${-r} ${r},${-r}H${x0 + bar - r}q${r},0 ${r},${r}V${H}Z`,
      fill: "var(--s1)", "fill-opacity": v === max ? 1 : .6,
    });
    const hit = s("rect", { x: L + i * slot, y: 0, width: slot, height: H, fill: "transparent", tabindex: "0", role: "img", "aria-label": `${name(i)}: ${num(v)} players on average` });
    const clearMark = () => mark.removeAttribute("opacity");
    const show = () => {
      mark.setAttribute("opacity", ".75");
      const box = hit.getBoundingClientRect();
      showTip(box.left + slot / 2, box.top + 50, name(i), [[num(v), "average", "var(--s1)"]], clearMark);
    };
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("pointerleave", hideTip);
    hit.addEventListener("click", show);
    hit.addEventListener("focus", show);
    hit.addEventListener("blur", hideTip);
    svg.append(mark, hit);
    if (v === max && v > 0 && values.indexOf(max) === i) {
      svg.append(s("text", { class: "value", x: x0 + bar / 2, y: y - 5, "text-anchor": "middle" }, num(v)));
    }
  });
  replace(el, svg, table(["Hour", "Average"], values.map((v, i) => [name(i), v === null ? "No data" : num(v)])));
}

function mapsChart(el, rows, checks) {
  if (!checks || !rows.length) return replace(el, empty());
  const types = [["Solo", "var(--s1)"], ["Mixed", "var(--s2)"]];
  for (const [, type] of rows) if (!types.some(([t]) => t === type)) types.push([type, "var(--axis)"]);
  const maps = new Map();
  for (const [id, type, total] of rows) {
    const m = maps.get(id) ?? { name: mapName(id), sum: 0 };
    m[type] = total / checks;
    m.sum += total / checks;
    maps.set(id, m);
  }
  const sorted = [...maps.values()].sort((a, b) => b.sum - a.sum || a.name.localeCompare(b.name));
  const max = sorted[0].sum || 1;
  const small = (v) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const bars = sorted.map((m) => {
    const parts = types.filter(([t]) => m[t] > 0);
    const track = h("div", { class: "map-track", "aria-hidden": "true" }, ...parts.map(([t, color]) =>
      h("i", { style: `background:${color};width:${(m[t] / max) * 100}%` })));
    const bar = h("div", { class: "map-bar", tabindex: "0", role: "img",
      "aria-label": `${m.name}: ${types.map(([t]) => `${small(m[t] ?? 0)} ${t}`).join(", ")}` },
    h("div", { class: "map-data" }, h("span", {}, m.name), h("b", {}, small(m.sum))), track);
    const show = () => {
      const box = bar.getBoundingClientRect();
      showTip(box.left + 40, box.top, m.name, types.map(([t, color]) => [small(m[t] ?? 0), t.toLowerCase(), color]));
    };
    bar.addEventListener("pointerenter", show);
    bar.addEventListener("pointerleave", hideTip);
    bar.addEventListener("click", show);
    bar.addEventListener("focus", show);
    bar.addEventListener("blur", hideTip);
    return bar;
  });
  replace(el, h("div", { class: "map-list" }, ...bars), legend(types, true), table(["Map", ...types.map(([t]) => t), "Total"],
    sorted.map((m) => [m.name, ...types.map(([t]) => small(m[t] ?? 0)), small(m.sum)])));
}

// ---- page ----

function tile(label, value, note) {
  return h("div", { class: "tile" }, h("p", { class: "tile-label" }, label), h("p", { class: "tile-value" }, value), h("p", { class: "tile-note" }, note));
}

function showStatus(message, state = "") {
  $("status").className = `status ${state}`;
  if ($("status").textContent !== message) $("status").textContent = message;
}

function renderLive() {
  const { lastCheck, live, interval } = data;
  const scheduled = data.areas[area].samples.at(-1);
  const manual = live?.areas[area];
  const latest = manual && manual[0] >= (scheduled?.[0] ?? 0) ? manual : scheduled;
  const check = live?.ts >= (lastCheck?.ts ?? 0) ? { ts: live.ts, ok: true } : lastCheck;
  const since = latest ? `last good check ${ago(latest[0])}` : "no recent data";
  const now = Date.now() / 1000;

  $("now").textContent = latest ? num(latest[1]) : "–";
  const servers = latest ? `${num(latest[2])} ${latest[2] === 1 ? "server" : "servers"}` : "";
  $("now-label").textContent = !latest ? "No recent data"
    : now - latest[0] > interval * 2.5 ? `${servers} · ${ago(latest[0])}` : `Across ${servers}`;

  if (!check) showStatus("Waiting for the first check");
  else if (now - check.ts > interval * 2.5) showStatus(`Checks overdue · ${since}`, "problem");
  else if (!check.ok) showStatus(`Latest check failed · ${since}`, "problem");
  else showStatus(`Checked ${ago(check.ts)}`, "healthy");
}

function readHash() {
  const wanted = location.hash.slice(1).toLowerCase();
  area = Object.keys(data.areas).find((a) => a.toLowerCase() === wanted) ?? Object.keys(data.areas)[0];
}

function render() {
  hideTip();
  const current = data.areas[area];
  document.title = `${area} player count · The Last Frontier`;
  renderLive();
  const now = data.lastCheck?.ts ?? Math.floor(Date.now() / 1000);
  const today = now - (now % DAY);
  const { span, label, peakLabel } = RANGES[range];
  // Beyond 24 hours, ranges cover whole UTC days so every figure uses the same slice.
  const start = range === "24h" ? now - span + 1 : today - span + DAY;
  const since = (rows) => rows.filter(([t]) => t >= start);

  const raw = since(current.samples).map(([t, players]) => ({ t, avg: players, peak: players }));
  const daily = since(current.daily);
  const view = {
    "24h": { points: raw, step: data.interval, sub: "Every 10-minute check" },
    "7d": { points: raw, step: data.interval, sub: "Every 10-minute check" },
    "30d": { points: regroup(since(current.hourly), 6 * HOUR), step: 6 * HOUR, two: true, sub: "Average and peak for each 6 hours" },
    "90d": { points: dailyPoints(daily, today), step: DAY, two: true, utc: true, sub: "Average and peak for each full day (UTC)" },
  }[range];

  const total = range === "24h" ? raw.reduce((a, p) => a + p.avg, 0) : daily.reduce((a, r) => a + r[1], 0);
  const checks = range === "24h" ? raw.length : daily.reduce((a, r) => a + r[3], 0);
  const top = (points) => points.reduce((a, p) => (!a || p.peak > a.peak ? p : a), null);
  const peak = top(view.utc ? daily.map(toPoint) : view.points), record = top(current.daily.map(toPoint));
  $("tiles").replaceChildren(
    tile("Period average", checks ? num(total / checks) : "–", `Last ${label}`),
    tile(peakLabel, peak ? num(peak.peak) : "–",
      peak ? (view.utc ? utcDay(peak.t) : dayTime(peak.t)) : `Last ${label}`),
    tile("All-time peak", record ? num(record.peak) : "–", record ? utcDay(record.t) : ""),
  );

  // Give a lone point enough room for time ticks.
  const from = (points, earliest, step) => points.length === 1
    ? points[0].t - step * 3 : Math.max(earliest, points[0]?.t ?? 0);
  $("main-sub").textContent = view.sub;
  lineChart($("main-chart"), {
    ...view, primary: true, name: "Players", title: `${area} players, last ${label}`,
    from: from(view.points, start, view.step), to: view.utc ? view.points.at(-1)?.t ?? today : now,
  });

  $("hours-sub").textContent = `Average by local hour · Last ${label}`;
  hoursChart($("hours-chart"), since(current.hourly));
  $("maps-sub").textContent = `Average players per map · Last ${label}`;
  mapsChart($("maps-chart"), current.maps[range], checks);

  const trend = dailyPoints(current.daily, today);
  $("trend-sub").textContent = trend.length
    ? `Daily average and peak · Since ${utcDay(trend[0].t)}` : "Daily average and peak";
  lineChart($("trend-chart"), {
    points: trend, step: DAY, two: true, utc: true, title: `All-time daily ${area} players`,
    from: from(trend, 0, DAY), to: trend.at(-1)?.t ?? today,
  });

  for (const link of $("areas").children) {
    if (link.textContent === area) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  for (const b of $("ranges").children) b.setAttribute("aria-pressed", String(b.dataset.range === range));
}

function updateRefresh() {
  const left = Math.max(0, Math.ceil((refreshAvailableAt - Date.now()) / 1000));
  const disabled = String(!data || refreshing || left > 0);
  const label = refreshing ? "Refreshing…" : left ? `Refresh · ${left}s` : "Refresh";
  if ($("refresh").getAttribute("aria-disabled") !== disabled) $("refresh").setAttribute("aria-disabled", disabled);
  if ($("refresh-label").textContent !== label) {
    $("refresh-label").textContent = label;
    const description = refreshing ? "Checking both regions."
      : left ? `Available in ${left} seconds.` : "Updates both regions. Shared one-minute cooldown.";
    $("refresh").setAttribute("aria-description", description);
  }
  if (!left && !refreshing && $("refresh-feedback").textContent === "A refresh is already on cooldown.") {
    $("refresh-feedback").textContent = "";
  }
}

function accept(next) {
  if (!next) return showStatus("Waiting for the first check");
  refreshAvailableAt = Math.max(refreshAvailableAt, next.refreshAvailableAt ?? 0);
  const historyChanged = !data || next.interval !== data.interval || next.lastCheck?.ts !== data.lastCheck?.ts ||
    JSON.stringify(next.areas) !== JSON.stringify(data.areas);
  const names = Object.keys(next.areas);
  if (names.join("|") !== Object.keys(data?.areas ?? {}).join("|")) {
    $("areas").replaceChildren(...names.map((name) => h("a", { href: `#${name.toLowerCase()}` }, name)));
  }
  data = next;
  readHash();
  $("content").hidden = false;
  $("region-control").hidden = false;
  chartWidth = $("content").clientWidth;
  viewportHeight = innerHeight;
  if (historyChanged) render();
  else renderLive();
  updateRefresh();
}

async function load() {
  if (refreshing) return;
  const id = ++loadId;
  try {
    const res = await fetch("/api/data");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const next = await res.json();
    if (id === loadId) accept(next);
  } catch (e) {
    if (id !== loadId) return;
    console.error(e);
    showStatus(data ? "Could not update · Showing the last data loaded" : "Could not load player data · Retrying in a minute", "problem");
  }
}

$("refresh").addEventListener("click", async () => {
  if ($("refresh").getAttribute("aria-disabled") === "true") return;
  ++loadId;
  refreshing = true;
  $("refresh-feedback").textContent = "";
  updateRefresh();
  try {
    const res = await fetch("/api/refresh", { method: "POST" });
    const next = await res.json();
    refreshAvailableAt = Math.max(refreshAvailableAt, next.refreshAvailableAt ?? 0);
    if (res.ok) accept(next);
    else if (res.status === 429) $("refresh-feedback").textContent = "A refresh is already on cooldown.";
    else throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    console.error(e);
    $("refresh-feedback").textContent = "Could not refresh the player count.";
  } finally {
    refreshing = false;
    updateRefresh();
  }
});

for (const [key, { label }] of Object.entries(RANGES)) {
  const b = h("button", { type: "button", "data-range": key, "aria-label": label }, key);
  b.addEventListener("click", () => { if (range !== key) { range = key; render(); } });
  $("ranges").append(b);
}
// Charts are drawn to fit the available width and viewport height.
let chartWidth = 0;
let viewportHeight = 0;
function resizeCharts() {
  const width = $("content").clientWidth;
  if (!data || !width || (width === chartWidth && innerHeight === viewportHeight)) return;
  chartWidth = width;
  viewportHeight = innerHeight;
  render();
}
addEventListener("hashchange", () => {
  if (!data) return;
  readHash();
  render();
  $("areas").querySelector("[aria-current]").focus({ preventScroll: true });
});
addEventListener("resize", resizeCharts);
new ResizeObserver(resizeCharts).observe($("content"));
document.addEventListener("pointerdown", hideTip, { capture: true });
addEventListener("scroll", hideTip, { passive: true });
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
setInterval(() => { if (!document.hidden) load(); }, 60000);
setInterval(() => { if (!document.hidden) updateRefresh(); }, 1000);
load();
