/* Job Hunt Dashboard — vanilla JS, no dependencies.
 * Data: data/jobs.json (built by scripts/fetch_jobs.py from open-source GitHub job repos).
 * Tracker state lives in localStorage on this device; export/import it as JSON.
 */
(() => {
  "use strict";

  const STAGES = ["Saved", "Applied", "Interviewing", "Offer", "Rejected"];
  const LS_TRACK = "jhd.tracker.v1";
  const LS_PREFS = "jhd.prefs.v1";
  const LS_SEEN = "jhd.lastVisit.v1";
  const PAGE = 50;
  const DAY = 86400;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");
  const fmt = new Intl.NumberFormat();
  const now = () => Math.floor(Date.now() / 1000);

  function ago(ts) {
    const d = Math.max(0, now() - ts);
    if (d < 3600) return `${Math.max(1, Math.round(d / 60))}m ago`;
    if (d < DAY) return `${Math.round(d / 3600)}h ago`;
    if (d < 60 * DAY) return `${Math.round(d / DAY)}d ago`;
    return `${Math.round(d / (30 * DAY))}mo ago`;
  }

  // ------------------------------------------------------------------ state
  const state = {
    data: null,
    jobs: [],
    filtered: [],
    sourceNames: {},
    page: 0,
    view: "overview",
    tracker: load(LS_TRACK, {}),
    lastVisit: load(LS_SEEN, 0),
  };

  function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ } }

  // ------------------------------------------------------------------ theme
  const root = document.documentElement;
  const savedTheme = localStorage.getItem("jhd.theme");
  if (savedTheme) root.dataset.theme = savedTheme;
  $("#themeBtn").addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    localStorage.setItem("jhd.theme", root.dataset.theme);
  });

  // ------------------------------------------------------------------ load
  async function init() {
    try {
      const res = await fetch("data/jobs.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.data = await res.json();
    } catch (e) {
      $("#dataStamp").textContent = "Could not load data/jobs.json — run scripts/fetch_jobs.py, then serve docs/ over HTTP.";
      console.error(e);
      state.data = { jobs: [], sources: [], generated_at: now() };
    }
    state.jobs = state.data.jobs;
    for (const s of state.data.sources) state.sourceNames[s.id] = s.name;
    for (const j of state.jobs) {
      j._hay = `${j.t} ${j.c} ${j.l.join(" ")} ${j.cat} ${(j.tg || []).join(" ")}`.toLowerCase();
    }

    const okSources = state.data.sources.filter((s) => s.status === "ok").length;
    $("#dataStamp").textContent = `${fmt.format(state.jobs.length)} open roles from ${okSources} open-source sources · updated ${ago(state.data.generated_at)}`;

    fillSelect("#fLevel", uniq(state.jobs.map((j) => j.lvl)));
    fillSelect("#fCat", countSorted(state.jobs.map((j) => j.cat)).map(([k]) => k));
    fillSelect("#fSource", state.data.sources.filter((s) => s.count).map((s) => [s.id, s.name]));
    $("#jobForm [name=status]").innerHTML = STAGES.map((s) => `<option>${s}</option>`).join("");

    restorePrefs();
    bind();
    renderSources();
    apply();
    // Remember this visit so the next one can flag "new since last visit".
    save(LS_SEEN, now());
  }

  const uniq = (a) => [...new Set(a)].sort();
  function countSorted(arr) {
    const m = new Map();
    for (const v of arr) m.set(v, (m.get(v) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }
  function fillSelect(sel, items) {
    const el = $(sel);
    for (const it of items) {
      const [v, label] = Array.isArray(it) ? it : [it, it];
      el.insertAdjacentHTML("beforeend", `<option value="${esc(v)}">${esc(label)}</option>`);
    }
  }

  // ------------------------------------------------------------------ filters
  const FILTER_IDS = ["q", "fLevel", "fCat", "fSource", "fAge", "fRemote", "fSponsor", "fHideTracked", "sortBy"];

  function readFilters() {
    const f = {};
    for (const id of FILTER_IDS) {
      const el = $("#" + id);
      f[id] = el.type === "checkbox" ? el.checked : el.value;
    }
    return f;
  }
  function restorePrefs() {
    const p = load(LS_PREFS, {});
    for (const id of FILTER_IDS) {
      const el = $("#" + id);
      if (!(id in p)) continue;
      if (el.type === "checkbox") el.checked = !!p[id]; else el.value = p[id];
    }
    if (p.view) state.view = p.view;
  }

  function matches(j, f, terms) {
    if (f.fLevel && j.lvl !== f.fLevel) return false;
    if (f.fCat && j.cat !== f.fCat) return false;
    if (f.fSource && !j.s.includes(f.fSource)) return false;
    if (f.fAge && j.p < now() - Number(f.fAge) * DAY) return false;
    if (f.fRemote && !j.r) return false;
    if (f.fSponsor && !/offers sponsorship/i.test(j.sp || "")) return false;
    if (f.fHideTracked && state.tracker[j.id]) return false;
    for (const t of terms) {
      if (t.neg ? j._hay.includes(t.v) : !j._hay.includes(t.v)) return false;
    }
    return true;
  }

  // Search syntax: words are ANDed, "quoted phrases" stay together, -word excludes.
  function parseQuery(q) {
    const terms = [];
    const re = /(-?)"([^"]+)"|(-?)(\S+)/g;
    let m;
    while ((m = re.exec(q.toLowerCase()))) {
      const neg = !!(m[1] || m[3]);
      const v = (m[2] || m[4] || "").trim();
      if (v && v !== "-") terms.push({ neg, v });
    }
    return terms;
  }

  function apply() {
    const f = readFilters();
    save(LS_PREFS, { ...f, view: state.view });
    const terms = parseQuery(f.q);
    let out = state.jobs.filter((j) => matches(j, f, terms));
    if (f.sortBy === "c") out.sort((a, b) => a.c.localeCompare(b.c) || b.p - a.p);
    else if (f.sortBy === "t") out.sort((a, b) => a.t.localeCompare(b.t));
    else out.sort((a, b) => b.p - a.p);
    state.filtered = out;
    state.page = 0;
    $("#jobsCount").textContent = fmt.format(out.length);
    render();
  }

  // ------------------------------------------------------------------ views
  function setView(v) {
    state.view = v;
    for (const b of $$(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.view === v));
    for (const s of $$(".view")) s.hidden = s.id !== `view-${v}`;
    $("#filters").hidden = v === "sources" || v === "tracker";
    save(LS_PREFS, { ...readFilters(), view: v });
    render();
  }

  function render() {
    $("#trackCount").textContent = Object.keys(state.tracker).length;
    if (state.view === "overview") renderOverview();
    else if (state.view === "jobs") renderTable();
    else if (state.view === "tracker") renderTracker();
  }

  // ---------- overview
  function renderOverview() {
    const js = state.filtered;
    const t = now();
    const last24 = js.filter((j) => j.p >= t - DAY).length;
    const last7 = js.filter((j) => j.p >= t - 7 * DAY).length;
    const remote = js.filter((j) => j.r).length;
    const companies = new Set(js.map((j) => j.c.toLowerCase())).size;
    const sinceVisit = state.lastVisit ? js.filter((j) => j.p > state.lastVisit).length : null;
    const tracked = Object.values(state.tracker);
    const applied = tracked.filter((x) => x.status !== "Saved").length;

    const tiles = [
      ["Open roles", fmt.format(js.length), "matching your filters"],
      ["Posted in 24 h", fmt.format(last24), `${fmt.format(last7)} in the last 7 days`],
      ["Companies hiring", fmt.format(companies), "distinct employers"],
      ["Remote-friendly", fmt.format(remote), js.length ? `${Math.round((remote / js.length) * 100)}% of matches` : "—"],
      ["New since last visit", sinceVisit == null ? "—" : fmt.format(sinceVisit), state.lastVisit ? `since ${new Date(state.lastVisit * 1000).toLocaleDateString()}` : "first visit"],
      ["Applications", fmt.format(applied), `${tracked.length} tracked in total`],
    ];
    $("#kpis").innerHTML = tiles.map(([l, v, h]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="hint">${esc(h)}</div></div>`).join("");

    // Daily postings (last 45 days)
    const days = 45;
    const start = Math.floor(t / DAY) - days + 1;
    const counts = new Array(days).fill(0);
    for (const j of js) {
      const d = Math.floor(j.p / DAY) - start;
      if (d >= 0 && d < days) counts[d]++;
    }
    columnChart($("#chartDaily"), counts.map((v, i) => ({
      label: new Date((start + i) * DAY * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      value: v,
    })));

    barChart($("#chartCompanies"), countSorted(js.map((j) => j.c)).slice(0, 10), (name) => { $("#q").value = `"${name}"`; apply(); setView("jobs"); });
    barChart($("#chartCats"), countSorted(js.map((j) => j.cat)).slice(0, 10), (name) => { $("#fCat").value = name; apply(); });
    barChart($("#chartLocs"), countSorted(js.flatMap((j) => j.l.map(normLoc)).filter(Boolean)).slice(0, 10), (name) => { $("#q").value = `"${name.toLowerCase()}"`; apply(); });

    $("#freshList").innerHTML = js.slice(0, 9).map(jobCard).join("") || `<p class="muted">No roles match these filters.</p>`;
  }

  const LOC_ALIASES = {
    "sf": "San Francisco, CA", "san francisco": "San Francisco, CA", "nyc": "New York, NY",
    "new york": "New York, NY", "new york city": "New York, NY", "new york, new york": "New York, NY", "new york city, ny": "New York, NY",
  };
  function normLoc(l) {
    const s = l.trim();
    if (/remote/i.test(s)) return "Remote";
    const c = s.replace(/,?\s*(USA|United States)$/i, "").replace(/\s+\+\d+$/, "");
    return LOC_ALIASES[c.toLowerCase()] || c;
  }

  function jobCard(j) {
    const tr = state.tracker[j.id];
    return `<div class="job-card">
      <div class="co">${esc(j.c)}</div>
      <div>${esc(j.t)}</div>
      <div class="meta">${esc(j.l.slice(0, 2).join(" · ") || "—")} · ${ago(j.p)}${j.$ ? " · " + esc(j.$) : ""}</div>
      <div>${tags(j)}</div>
      <div class="row actions">
        <a href="${esc(safeUrl(j.u))}" target="_blank" rel="noopener noreferrer">Apply ↗</a>
        <button class="ghost" data-track="${j.id}">${tr ? esc(tr.status) : "Track"}</button>
      </div></div>`;
  }

  function tags(j) {
    const out = [`<span class="tag">${esc(j.lvl)}</span>`];
    if (j.r) out.push(`<span class="tag remote">Remote</span>`);
    if (state.lastVisit && j.p > state.lastVisit) out.push(`<span class="tag new">New</span>`);
    if (/offers sponsorship/i.test(j.sp || "")) out.push(`<span class="tag">Sponsors visa</span>`);
    else if (/citizenship|does not offer/i.test(j.sp || "")) out.push(`<span class="tag" title="${esc(j.sp)}">No sponsorship</span>`);
    const tr = state.tracker[j.id];
    if (tr) out.push(`<span class="tag state">${esc(tr.status)}</span>`);
    return out.join("");
  }

  // ---------- charts (single-series → one color, no legend; hover tooltip on every mark)
  const tip = $("#tooltip");
  function showTip(e, html) {
    tip.innerHTML = html; tip.hidden = false;
    const x = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8);
    tip.style.left = `${x}px`; tip.style.top = `${e.clientY + 14}px`;
  }
  const hideTip = () => { tip.hidden = true; };

  function niceMax(v) {
    if (v <= 5) return 5;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return v;
  }

  function columnChart(el, rows) {
    const W = 640, H = 230, L = 36, R = 8, T = 10, B = 26;
    const max = niceMax(Math.max(1, ...rows.map((r) => r.value)));
    const bw = (W - L - R) / rows.length;
    const y = (v) => T + (H - T - B) * (1 - v / max);
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="New postings per day">`;
    for (let i = 0; i <= 4; i++) {
      const v = (max / 4) * i, yy = y(v);
      svg += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 6}" y="${yy + 4}" text-anchor="end">${fmt.format(Math.round(v))}</text>`;
    }
    rows.forEach((r, i) => {
      const x = L + i * bw, h = (H - T - B) - (y(r.value) - T);
      const w = Math.max(1, bw - 2);
      if (r.value > 0) svg += `<path class="bar" d="${roundedTop(x + 1, y(r.value), w, h, Math.min(4, w / 2))}"/>`;
      svg += `<rect class="hit" data-i="${i}" x="${x}" y="${T}" width="${bw}" height="${H - T - B}"/>`;
      if ((rows.length - 1 - i) % 7 === 0) svg += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(r.label)}</text>`;
    });
    svg += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/></svg>`;
    el.innerHTML = svg;
    for (const h of $$(".hit", el)) {
      const r = rows[+h.dataset.i];
      h.addEventListener("mousemove", (e) => showTip(e, `${esc(r.label)}<br><b>${fmt.format(r.value)}</b> new postings`));
      h.addEventListener("mouseleave", hideTip);
    }
  }

  function roundedTop(x, y, w, h, r) {
    r = Math.min(r, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  function roundedRight(x, y, w, h, r) {
    r = Math.min(r, w);
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }

  function barChart(el, rows, onClick) {
    if (!rows.length) { el.innerHTML = `<div class="empty">No data for these filters</div>`; return; }
    const W = 640, rowH = 22, gap = 6, L = 170, R = 56;
    const H = rows.length * (rowH + gap);
    const max = Math.max(...rows.map((r) => r[1]));
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart">`;
    rows.forEach(([name, v], i) => {
      const y = i * (rowH + gap), w = Math.max(2, ((W - L - R) * v) / max);
      const label = name.length > 26 ? name.slice(0, 25) + "…" : name;
      svg += `<g class="row" data-i="${i}">
        <rect class="hit" x="0" y="${y - gap / 2}" width="${W}" height="${rowH + gap}"/>
        <text class="lbl" x="${L - 8}" y="${y + rowH / 2 + 4}" text-anchor="end">${esc(label)}</text>
        <path class="bar" d="${roundedRight(L, y + 3, w, rowH - 6, 4)}"/>
        <text x="${L + w + 6}" y="${y + rowH / 2 + 4}">${fmt.format(v)}</text></g>`;
    });
    el.innerHTML = svg + "</svg>";
    for (const g of $$("g.row", el)) {
      const [name, v] = rows[+g.dataset.i];
      g.addEventListener("mousemove", (e) => showTip(e, `${esc(name)}<br><b>${fmt.format(v)}</b> roles · click to filter`));
      g.addEventListener("mouseleave", hideTip);
      if (onClick) g.addEventListener("click", () => { hideTip(); onClick(name); });
    }
  }

  // ---------- table
  function renderTable() {
    const js = state.filtered;
    const pages = Math.max(1, Math.ceil(js.length / PAGE));
    state.page = Math.min(state.page, pages - 1);
    const rows = js.slice(state.page * PAGE, (state.page + 1) * PAGE);
    $("#jobsBody").innerHTML = rows.map((j) => `<tr>
      <td class="co">${esc(j.c)}</td>
      <td>${esc(j.t)}${j.$ ? `<div class="muted">${esc(j.$)}</div>` : ""}<div>${tags(j)}</div></td>
      <td class="loc">${esc(j.l.slice(0, 3).join(" · "))}${j.l.length > 3 ? ` +${j.l.length - 3}` : ""}</td>
      <td>${esc(j.lvl)}</td>
      <td>${esc(j.cat)}</td>
      <td title="${new Date(j.p * 1000).toLocaleString()}">${ago(j.p)}</td>
      <td class="muted">${j.s.map((s) => esc((state.sourceNames[s] || s).split(" · ")[0])).join(", ")}</td>
      <td class="right actions">
        <a href="${esc(safeUrl(j.u))}" target="_blank" rel="noopener noreferrer">Apply ↗</a>
        <button class="ghost" data-track="${j.id}">${state.tracker[j.id] ? "Edit" : "Track"}</button>
      </td></tr>`).join("") || `<tr><td colspan="8" class="muted">No roles match these filters.</td></tr>`;
    $("#resultInfo").textContent = `${fmt.format(js.length)} roles`;
    $("#pageInfo").textContent = `Page ${state.page + 1} of ${pages}`;
    $("#prevPage").disabled = state.page === 0;
    $("#nextPage").disabled = state.page >= pages - 1;
  }

  // ---------- tracker
  function renderTracker() {
    const items = Object.entries(state.tracker);
    const by = Object.fromEntries(STAGES.map((s) => [s, []]));
    for (const [id, it] of items) (by[it.status] || by.Saved).push({ id, ...it });
    for (const s of STAGES) by[s].sort((a, b) => (b.updated || 0) - (a.updated || 0));

    const applied = items.filter(([, x]) => x.status !== "Saved").length;
    const interviewing = by.Interviewing.length + by.Offer.length;
    const rate = (n) => (applied ? `${Math.round((n / applied) * 100)}% of applied` : "—");
    const tiles = [
      ["Tracked", items.length, "all stages"],
      ["Applied", applied, "past Saved"],
      ["Interviews", interviewing, rate(interviewing)],
      ["Offers", by.Offer.length, rate(by.Offer.length)],
      ["Follow-ups due", items.filter(([, x]) => x.follow && new Date(x.follow) <= new Date() && !["Offer", "Rejected"].includes(x.status)).length, "today or overdue"],
    ];
    $("#funnel").innerHTML = tiles.map(([l, v, h]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="hint">${h}</div></div>`).join("");

    const today = new Date().toISOString().slice(0, 10);
    $("#board").innerHTML = STAGES.map((s) => `<div class="col" data-stage="${s}">
      <h3><span>${s}</span><span class="muted">${by[s].length}</span></h3>
      ${by[s].map((it) => `<div class="job-card ${it.follow && it.follow <= today ? "overdue" : ""}" draggable="true" data-id="${esc(it.id)}">
        <div class="co">${esc(it.c)}</div><div>${esc(it.t)}</div>
        <div class="meta">${esc(it.l || "")}</div>
        ${it.follow ? `<div class="meta follow">Follow up: ${esc(it.follow)}</div>` : ""}
        ${it.notes ? `<div class="meta">${esc(it.notes.slice(0, 90))}${it.notes.length > 90 ? "…" : ""}</div>` : ""}
        <div class="row actions">
          ${it.u ? `<a href="${esc(safeUrl(it.u))}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : ""}
          <button class="ghost" data-track="${esc(it.id)}">Edit</button>
        </div></div>`).join("") || `<div class="empty-col">Drag cards here</div>`}
    </div>`).join("");

    for (const card of $$("#board .job-card")) {
      card.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", card.dataset.id));
    }
    for (const col of $$("#board .col")) {
      col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drop"); });
      col.addEventListener("dragleave", () => col.classList.remove("drop"));
      col.addEventListener("drop", (e) => {
        e.preventDefault(); col.classList.remove("drop");
        const id = e.dataTransfer.getData("text/plain");
        if (state.tracker[id]) { setStatus(id, col.dataset.stage); }
      });
    }
  }

  function setStatus(id, status) {
    const it = state.tracker[id];
    it.history = [...(it.history || []), { status, at: now() }];
    it.status = status; it.updated = now();
    if (status === "Applied" && !it.appliedAt) it.appliedAt = now();
    persistTracker();
  }
  function persistTracker() { save(LS_TRACK, state.tracker); render(); }

  // ---------- dialog
  let editingId = null;
  function openDialog(id) {
    const job = state.jobs.find((j) => j.id === id);
    const it = state.tracker[id];
    editingId = id || `manual-${Date.now().toString(36)}`;
    const f = $("#jobForm");
    const src = it || (job ? { c: job.c, t: job.t, u: job.u, l: job.l.join(" · "), status: "Saved" } : { status: "Saved" });
    f.c.value = src.c || ""; f.t.value = src.t || ""; f.u.value = src.u || ""; f.l.value = src.l || "";
    f.status.value = src.status || "Saved"; f.follow.value = src.follow || ""; f.notes.value = src.notes || "";
    $("#dlgTitle").textContent = it ? "Edit tracked job" : "Track job";
    $("#dlgDelete").hidden = !it;
    $("#jobDialog").showModal();
  }
  $("#jobDialog").addEventListener("close", () => {
    const action = $("#jobDialog").returnValue;
    const f = $("#jobForm");
    if (action === "save" && f.c.value.trim() && f.t.value.trim()) {
      const prev = state.tracker[editingId] || { added: now(), history: [] };
      const next = { ...prev, c: f.c.value.trim(), t: f.t.value.trim(), u: f.u.value.trim(), l: f.l.value.trim(), follow: f.follow.value, notes: f.notes.value };
      state.tracker[editingId] = next;
      if (prev.status !== f.status.value) setStatus(editingId, f.status.value); else { next.updated = now(); persistTracker(); }
    } else if (action === "delete" && state.tracker[editingId]) {
      if (confirm("Remove this job from your tracker?")) { delete state.tracker[editingId]; persistTracker(); }
    }
    $("#jobDialog").returnValue = "";
    if (state.view !== "tracker") apply();
  });

  // ---------- sources
  function renderSources() {
    $("#sourcesBody").innerHTML = state.data.sources.map((s) => `<tr>
      <td>${esc(s.name)}</td>
      <td><a href="${esc(safeUrl(s.repo))}" target="_blank" rel="noopener noreferrer">${esc(s.repo.replace(/^https?:\/\/(github\.com\/)?/, ""))}</a></td>
      <td class="right">${fmt.format(s.count)}</td>
      <td>${s.status === "ok" ? "✓ OK" : `<span title="${esc(s.error || "")}">⚠ Skipped in last build</span>`}</td></tr>`).join("");
  }

  // ---------- export / import
  function download(name, text, type) {
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  function toCsv(header, rows) { return [header.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n"); }

  // ------------------------------------------------------------------ events
  function bind() {
    let tm;
    $("#q").addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(apply, 150); });
    for (const id of FILTER_IDS.slice(1)) $("#" + id).addEventListener("change", apply);
    $("#resetBtn").addEventListener("click", () => {
      for (const id of FILTER_IDS) { const el = $("#" + id); if (el.type === "checkbox") el.checked = false; else el.value = el.options ? el.options[0].value : ""; }
      apply();
    });
    for (const b of $$(".tabs button")) b.addEventListener("click", () => setView(b.dataset.view));
    document.addEventListener("click", (e) => {
      const t = e.target.closest("[data-track]"); if (t) openDialog(t.dataset.track);
      const g = e.target.closest("[data-goto]"); if (g) setView(g.dataset.goto);
    });
    $("#prevPage").addEventListener("click", () => { state.page--; renderTable(); scrollTo(0, 0); });
    $("#nextPage").addEventListener("click", () => { state.page++; renderTable(); scrollTo(0, 0); });
    $("#addManual").addEventListener("click", () => openDialog(null));

    $("#exportJobs").addEventListener("click", () => download("jobs.csv", toCsv(
      ["Company", "Title", "Locations", "Level", "Category", "Posted", "Remote", "Sponsorship", "Salary", "URL", "Sources"],
      state.filtered.map((j) => [j.c, j.t, j.l.join("; "), j.lvl, j.cat, new Date(j.p * 1000).toISOString().slice(0, 10), j.r ? "yes" : "", j.sp || "", j.$ || "", j.u, j.s.join("; ")]),
    ), "text/csv"));
    $("#exportTracker").addEventListener("click", () => download("job-tracker.json", JSON.stringify(state.tracker, null, 2), "application/json"));
    $("#exportTrackerCsv").addEventListener("click", () => download("job-tracker.csv", toCsv(
      ["Company", "Title", "Status", "Location", "Follow-up", "Notes", "URL", "Added"],
      Object.values(state.tracker).map((x) => [x.c, x.t, x.status, x.l, x.follow, x.notes, x.u, x.added ? new Date(x.added * 1000).toISOString().slice(0, 10) : ""]),
    ), "text/csv"));
    $("#importTracker").addEventListener("change", async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (typeof data !== "object" || Array.isArray(data)) throw new Error("bad format");
        let n = 0;
        for (const [id, it] of Object.entries(data)) {
          if (it && typeof it.c === "string" && typeof it.t === "string") {
            state.tracker[id] = { ...it, status: STAGES.includes(it.status) ? it.status : "Saved" }; n++;
          }
        }
        persistTracker(); alert(`Imported ${n} tracked jobs.`);
      } catch { alert("That file is not a tracker export."); }
      e.target.value = "";
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
        e.preventDefault(); if (state.view === "tracker" || state.view === "sources") setView("jobs"); $("#q").focus();
      }
    });
    setView(state.view);
  }

  init();
})();
