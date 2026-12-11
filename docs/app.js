/* Job hunt dashboard — vanilla JS, no dependencies.
 * Data: data/jobs.json (built by scripts/fetch_jobs.py).
 * Profile + tracker: saved privately to the viewer's account when the page runs as a
 * Claude artifact (db capability), otherwise in this browser's localStorage.
 */
{
  "use strict";

  const STAGES = ["Saved", "Applied", "Interviewing", "Offer", "Rejected"];
  const LS_TRACK = "jhd.tracker.v1";
  const LS_PROFILE = "jhd.profile.v1";
  const LS_PREFS = "jhd.prefs.v2";
  const LS_SEEN = "jhd.lastVisit.v1";
  const PAGE = 50;
  const DAY = 86400;
  const DEFAULT_PROFILE = {
    years: 8, minSalary: 0, needsSponsor: true, remoteOk: true, wantManager: false,
    titles: ["software engineer", "software developer", "backend", "full stack", "fullstack", "platform engineer", "infrastructure engineer", "technical staff"],
    skills: [], locations: [], hideCompanies: [],
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");
  const fmt = new Intl.NumberFormat();
  const now = () => Math.floor(Date.now() / 1000);
  const money = (n) => `$${Math.round(n / 1000)}k`;
  const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
  const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  function ago(ts) {
    const d = Math.max(0, now() - ts);
    if (d < 3600) return `${Math.max(1, Math.round(d / 60))}m ago`;
    if (d < DAY) return `${Math.round(d / 3600)}h ago`;
    if (d < 60 * DAY) return `${Math.round(d / DAY)}d ago`;
    return `${Math.round(d / (30 * DAY))}mo ago`;
  }
  function lsGet(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* unavailable */ } }

  // ------------------------------------------------------------------ state
  const state = {
    data: null, jobs: [], filtered: [], sourceNames: {}, page: 0, view: "overview",
    tracker: lsGet(LS_TRACK, {}),
    profile: { ...DEFAULT_PROFILE, ...lsGet(LS_PROFILE, {}) },
    lastVisit: lsGet(LS_SEEN, 0),
    blockedCount: 0,
  };

  // ------------------------------------------------------------------ toast
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  // ------------------------------------------------------------------ storage (account db, else localStorage)
  const store = {
    db: null, col: null, ready: false, chains: {},
    async init() {
      if (!(window.claude && typeof window.claude.use === "function")) return;
      try {
        const [user, db] = await Promise.all([window.claude.use("user"), window.claude.use("db")]);
        const uid = user ? await user.id() : null;
        if (!db || !uid) return;
        this.db = db;
        this.col = db.collection("data/users/" + uid);
      } catch { return; }
      const note = $("#storeNote");
      const timer = setTimeout(() => {
        note.textContent = "Your saved tracker can't be reached yet. Changes stay in this browser until it reconnects.";
        note.hidden = false;
      }, 10000);
      let migrated = false;
      this.col.onSnapshot((snap) => {
        if (snap.metadata.fromCache && !this.ready) {
          // provisional copy; apply but don't treat as authoritative
        } else {
          clearTimeout(timer); note.hidden = true; this.ready = true;
        }
        const tracker = {};
        let profile = null;
        for (const d of snap.docs) {
          if (d.id === "profile") profile = d.data();
          else if (d.id.startsWith("t_")) tracker[d.id.slice(2)] = { ...d.data() };
        }
        // First authoritative read with nothing stored: carry over this browser's data once.
        if (!snap.metadata.fromCache && !migrated) {
          migrated = true;
          if (!snap.docs.length) {
            const localT = lsGet(LS_TRACK, {}), localP = lsGet(LS_PROFILE, null);
            for (const [id, it] of Object.entries(localT)) this.putTracked(id, it);
            if (localP) this.putProfile({ ...DEFAULT_PROFILE, ...localP });
            if (Object.keys(localT).length) toast(`Moved ${Object.keys(localT).length} tracked jobs from this browser to your account.`);
            return;
          }
        }
        state.tracker = tracker;
        lsSet(LS_TRACK, tracker);
        if (profile) {
          const changed = JSON.stringify(profile) !== JSON.stringify(state.profile);
          state.profile = { ...DEFAULT_PROFILE, ...profile };
          lsSet(LS_PROFILE, state.profile);
          if (changed) { rescore(); fillProfileForm(); apply(); return; }
        }
        render();
      }, () => {
        clearTimeout(timer);
        note.textContent = "Account storage is unavailable right now. Changes are kept in this browser only.";
        note.hidden = false;
        this.col = null;
      });
    },
    write(docId, fn) {
      // one write at a time per document
      const prev = this.chains[docId] || Promise.resolve();
      const next = prev.then(fn).catch((e) => {
        if (e && e.code === "quota_exceeded") toast("Storage is full. Remove some tracked jobs.");
        else if (e && e.code === "unavailable") return new Promise((r) => setTimeout(r, 400 + Math.random() * 600)).then(fn).catch(() => toast("Couldn't save; kept in this browser."));
        else toast("Couldn't save to your account; kept in this browser.");
      });
      this.chains[docId] = next;
      return next;
    },
    putTracked(id, it) { lsSet(LS_TRACK, state.tracker); if (this.col) this.write("t_" + id, () => this.col.doc("t_" + id).set(JSON.parse(JSON.stringify(it)))); },
    delTracked(id) { lsSet(LS_TRACK, state.tracker); if (this.col) this.write("t_" + id, () => this.col.doc("t_" + id).delete()); },
    putProfile(p) { lsSet(LS_PROFILE, p); if (this.col) this.write("profile", () => this.col.doc("profile").set(JSON.parse(JSON.stringify(p)))); },
  };

  // ------------------------------------------------------------------ downloads (artifact capability, else <a download>)
  async function saveFile(filename, text) {
    try {
      if (window.claude && typeof window.claude.use === "function") {
        const dl = await window.claude.use("downloads");
        if (dl) {
          try { await dl.save({ filename, data: text }); toast(`Saved ${filename}`); return; } catch (e) {
            if (e && e.code === "declined") return;
            if (e && e.code === "rate_limited") { toast("A save is already open. Try again in a moment."); return; }
          }
        }
      }
    } catch { /* fall through */ }
    try {
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text])), download: filename });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch { /* ignore */ }
    try { await navigator.clipboard.writeText(text); toast(`If no file appeared, ${filename} was copied to your clipboard.`); } catch { /* ignore */ }
  }

  // ------------------------------------------------------------------ load data with progress
  async function loadData() {
    const res = await fetch("data/jobs.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get("Content-Length")) || 0;
    if (!res.body || !res.body.getReader) return res.json();
    const reader = res.body.getReader();
    const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      $("#dataStamp").textContent = `Loading open roles… ${(got / 1048576).toFixed(1)} MB`;
      if (total) $("#loadfill").style.width = `${Math.min(100, (got / total) * 100)}%`;
    }
    const buf = new Uint8Array(got); let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.length; }
    return JSON.parse(new TextDecoder().decode(buf));
  }

  async function init() {
    bind();
    try { state.data = await loadData(); } catch (e) {
      $("#dataStamp").textContent = "Couldn't load the job data. Reload the page to try again.";
      console.error(e);
      state.data = { jobs: [], sources: [], generated_at: now() };
    }
    $("#loadbar").hidden = true;
    state.jobs = state.data.jobs;
    for (const s of state.data.sources) state.sourceNames[s.id] = s.name;
    for (const j of state.jobs) {
      j._hay = `${j.t} ${j.c} ${j.l.join(" ")} ${j.cat} ${(j.sk || []).join(" ")} ${(j.tg || []).join(" ")}`.toLowerCase();
      j._loc = j.l.join(" | ");
      j._blocked = /does not offer|citizenship|clearance/i.test(j.sp || "");
    }
    const okSources = state.data.sources.filter((s) => s.status === "ok").length;
    $("#dataStamp").textContent = `${fmt.format(state.jobs.length)} open US roles from ${okSources} open-source sources · snapshot ${new Date(state.data.generated_at * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;

    const order = ["Senior", "Staff+", "Mid", "Manager", "New Grad", "Internship"];
    fillSelect("#fLevel", [...new Set(state.jobs.map((j) => j.lvl))].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    fillSelect("#fCat", countSorted(state.jobs.map((j) => j.cat)).map(([k]) => k));
    $("#jobForm [name=status]").innerHTML = STAGES.map((s) => `<option>${s}</option>`).join("");

    restorePrefs();
    fillProfileForm();
    renderSources();
    rescore();
    apply();
    routeFromHash();
    lsSet(LS_SEEN, now());
    store.init();
  }

  function countSorted(arr) {
    const m = new Map();
    for (const v of arr) m.set(v, (m.get(v) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }
  function fillSelect(sel, items) {
    const el = $(sel);
    for (const v of items) el.insertAdjacentHTML("beforeend", `<option value="${esc(v)}">${esc(v)}</option>`);
  }

  // ------------------------------------------------------------------ match score
  const BAY = /san francisco|oakland|san jose|palo alto|mountain view|sunnyvale|menlo park|redwood city|santa clara|cupertino|san mateo|fremont|berkeley|bay area/i;
  function locMatches(j, locs) {
    return locs.some((raw) => {
      const t = raw.trim();
      if (!t) return false;
      if (/^bay area$|^sf bay/i.test(t)) return BAY.test(j._loc);
      if (/^(nyc|new york)$/i.test(t)) return /new york|nyc|brooklyn|manhattan/i.test(j._loc);
      if (/^[A-Za-z]{2}$/.test(t)) return new RegExp(`(,|\\s-)\\s*${t.toUpperCase()}\\b`).test(j._loc);
      return j._loc.toLowerCase().includes(t.toLowerCase());
    });
  }

  function scoreJob(j, P) {
    const why = [];
    if (P.needsSponsor && j._blocked) return { score: 0, why: [j.sp] };
    let s = 0;
    // sponsorship (30)
    if (P.needsSponsor) {
      if (/offers sponsorship/i.test(j.sp || "")) { s += 30; why.push("Posting offers sponsorship"); }
      else if (j.h1b >= 100) { s += 27; why.push(`${fmt.format(j.h1b)} H-1B filings`); }
      else if (j.h1b >= 20) { s += 23; why.push(`${j.h1b} H-1B filings`); }
      else if (j.h1b >= 5) { s += 18; why.push(`${j.h1b} H-1B filings`); }
      else if (j.h1b > 0) { s += 12; why.push(`${j.h1b} H-1B filing${j.h1b > 1 ? "s" : ""}`); }
      else { s += 4; why.push("Sponsorship unknown"); }
    } else s += 22;
    // level (20)
    const lv = { Senior: 20, "Staff+": P.years >= 10 ? 20 : 17, Mid: P.years >= 7 ? 8 : 15, Manager: P.wantManager ? 16 : 2, "New Grad": 0, Internship: 0 }[j.lvl] ?? 8;
    s += lv;
    if (j.lvl === "Manager" && !P.wantManager) why.push("Manager role");
    // experience (15)
    if (j.y) {
      if (j.y <= P.years) { s += j.y >= P.years - 5 ? 15 : 11; why.push(`Asks ${j.y}+ yrs`); }
      else if (j.y <= P.years + 2) { s += 6; why.push(`Asks ${j.y}+ yrs`); }
      else why.push(`Asks ${j.y}+ yrs (more than you)`);
    } else s += 8;
    // title (10)
    const tl = j.t.toLowerCase();
    if (!P.titles.length || P.titles.some((t) => tl.includes(t.toLowerCase()))) s += 10;
    // skills (10)
    if (P.skills.length) {
      const have = P.skills.filter((k) => { const x = k.toLowerCase(); return (j.sk || []).includes(x) || tl.includes(x); });
      s += Math.min(10, have.length * 4);
      if (have.length) why.push(`Skills: ${have.slice(0, 3).join(", ")}`);
    } else s += 5;
    // location (10)
    if (P.locations.length) {
      if (locMatches(j, P.locations)) { s += 10; why.push("Preferred location"); }
      else if (j.r && P.remoteOk) { s += 8; why.push("Remote"); }
    } else s += j.r && P.remoteOk ? 10 : 7;
    // pay (5)
    if (j.sal) {
      if (!P.minSalary) s += 3;
      else if (j.sal[1] >= P.minSalary) { s += 5; why.push(`Pays up to ${money(j.sal[1])}`); }
      else { s -= 5; why.push(`Pay below your minimum`); }
    } else s += 2;
    return { score: Math.max(0, Math.min(100, s)), why };
  }

  function rescore() {
    const P = state.profile;
    const hide = new Set(P.hideCompanies.map((c) => c.toLowerCase()));
    let blocked = 0;
    for (const j of state.jobs) {
      const r = scoreJob(j, P);
      j._score = r.score; j._why = r.why; j._hidden = hide.has(j.c.toLowerCase());
      if (j._blocked) blocked++;
    }
    state.blockedCount = blocked;
  }

  // ------------------------------------------------------------------ filters
  const FILTER_IDS = ["q", "fScore", "fSpon", "fLevel", "fCat", "fAge", "fRemote", "fSalary", "fHideTracked", "sortBy"];
  function readFilters() {
    const f = {};
    for (const id of FILTER_IDS) { const el = $("#" + id); f[id] = el.type === "checkbox" ? el.checked : el.value; }
    return f;
  }
  function restorePrefs() {
    const p = lsGet(LS_PREFS, {});
    for (const id of FILTER_IDS) {
      if (!(id in p)) continue;
      const el = $("#" + id);
      if (el.type === "checkbox") el.checked = !!p[id];
      else if ([...(el.options || [])].some((o) => o.value === p[id]) || !el.options) el.value = p[id];
    }
  }
  function parseQuery(q) {
    const terms = []; const re = /(-?)"([^"]+)"|(-?)(\S+)/g; let m;
    while ((m = re.exec(q.toLowerCase()))) {
      const v = (m[2] || m[4] || "").trim();
      if (v && v !== "-") terms.push({ neg: !!(m[1] || m[3]), v });
    }
    return terms;
  }
  function matches(j, f, terms) {
    if (j._hidden) return false;
    if (f.fScore && j._score < Number(f.fScore)) return false;
    if (f.fSpon === "hide-blocked" && j._blocked) return false;
    if (f.fSpon === "sponsors" && !(j.h1b > 0 || /offers sponsorship/i.test(j.sp || "")) ) return false;
    if (f.fSpon === "sponsors" && j._blocked) return false;
    if (f.fLevel && j.lvl !== f.fLevel) return false;
    if (f.fCat && j.cat !== f.fCat) return false;
    if (f.fAge && j.p < now() - Number(f.fAge) * DAY) return false;
    if (f.fRemote && !j.r) return false;
    if (f.fSalary && !j.sal) return false;
    if (f.fHideTracked && state.tracker[j.id]) return false;
    for (const t of terms) if (t.neg ? j._hay.includes(t.v) : !j._hay.includes(t.v)) return false;
    return true;
  }
  function apply() {
    const f = readFilters();
    lsSet(LS_PREFS, f);
    const terms = parseQuery(f.q);
    const out = state.jobs.filter((j) => matches(j, f, terms));
    const by = {
      score: (a, b) => b._score - a._score || b.p - a.p,
      p: (a, b) => b.p - a.p,
      sal: (a, b) => (b.sal ? b.sal[1] : 0) - (a.sal ? a.sal[1] : 0) || b._score - a._score,
      c: (a, b) => a.c.localeCompare(b.c) || b._score - a._score,
    }[f.sortBy] || ((a, b) => b._score - a._score);
    out.sort(by);
    state.filtered = out;
    state.page = 0;
    $("#jobsCount").textContent = fmt.format(out.length);
    render();
  }

  // ------------------------------------------------------------------ views
  const VIEWS = ["overview", "jobs", "tracker", "profile", "sources"];
  function setView(v, push = true) {
    if (!VIEWS.includes(v)) v = "overview";
    state.view = v;
    for (const b of $$(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.view === v));
    for (const s of $$(".view")) s.hidden = s.id !== `view-${v}`;
    $("#filters").hidden = !(v === "overview" || v === "jobs");
    if (push && location.hash !== "#" + v) { try { history.replaceState(null, "", "#" + v); } catch { /* sandbox */ } }
    render();
  }
  function routeFromHash() { setView((location.hash || "#overview").slice(1), false); }

  function render() {
    $("#trackCount").textContent = Object.keys(state.tracker).length;
    if (!state.data) return;
    if (state.view === "overview") renderOverview();
    else if (state.view === "jobs") renderTable();
    else if (state.view === "tracker") renderTracker();
  }

  // ---------- shared bits
  function scoreBadge(j) {
    const s = j._score;
    const cls = s >= 75 ? "hi" : s >= 55 ? "mid" : "lo";
    return `<span class="score ${cls}" title="${esc(j._why.join(" · "))}">${s}</span>`;
  }
  function sponsorCell(j) {
    if (j._blocked) return `<span class="sp bad">✕ ${esc(/citizen|clearance/i.test(j.sp) ? "Citizens / clearance only" : "No sponsorship")}</span>`;
    if (/offers sponsorship/i.test(j.sp || "")) return `<span class="sp good">✓ Offers sponsorship</span>${j.h1b ? `<div class="muted small">${fmt.format(j.h1b)} H-1B filings</div>` : ""}`;
    if (j.h1b) return `<span class="sp good">✓ H-1B sponsor</span><div class="muted small">${fmt.format(j.h1b)} filings FY25${j.h1q ? " · name match, verify" : ""}</div>`;
    return `<span class="sp unk">? Unknown</span>`;
  }
  function tags(j) {
    const out = [`<span class="tag">${esc(j.lvl)}</span>`];
    if (j.r) out.push(`<span class="tag remote">Remote</span>`);
    if (state.lastVisit && j.p > state.lastVisit) out.push(`<span class="tag new">New</span>`);
    if (j.y) out.push(`<span class="tag">${j.y}+ yrs</span>`);
    for (const k of (j.sk || []).slice(0, 4)) out.push(`<span class="tag">${esc(k)}</span>`);
    const tr = state.tracker[j.id];
    if (tr) out.push(`<span class="tag state">${esc(tr.status)}</span>`);
    return out.join("");
  }
  function jobCard(j) {
    const tr = state.tracker[j.id];
    return `<div class="job-card">
      <div class="jc-top">${scoreBadge(j)}<div><div class="co">${esc(j.c)}</div><div class="role">${esc(j.t)}</div></div></div>
      <div class="meta">${esc(j.l.slice(0, 2).join(" · ") || "—")} · ${ago(j.p)}${j.$ ? " · " + esc(j.$) : ""}</div>
      <div>${sponsorCell(j)}</div>
      <div class="why">${esc(j._why.slice(0, 3).join(" · "))}</div>
      <div class="row actions">
        <a href="${esc(safeUrl(j.u))}" target="_blank" rel="noopener noreferrer">Apply ↗</a>
        <button class="ghost" data-track="${j.id}">${tr ? esc(tr.status) : "Track"}</button>
      </div></div>`;
  }

  // ---------- overview
  function renderOverview() {
    const P = state.profile, js = state.filtered, t = now();
    $("#profileStrip").innerHTML = `<div><b>Your profile:</b> ${P.years} yrs · ${P.needsSponsor ? "needs H-1B sponsorship" : "no sponsorship needed"} · ${P.locations.length ? esc(P.locations.join(", ")) : "anywhere in the US"}${P.remoteOk ? " or remote" : ""}${P.minSalary ? ` · min ${money(P.minSalary)}` : ""} · skills: ${P.skills.length ? esc(P.skills.join(", ")) : "<span class='warn-text'>none set (add yours for better scores)</span>"}</div><button class="ghost" data-goto="profile">Edit profile</button>`;

    const strong = js.filter((j) => j._score >= 65).length;
    const week = js.filter((j) => j.p >= t - 7 * DAY).length;
    const sponsors = js.filter((j) => j.h1b > 0 || /offers sponsorship/i.test(j.sp || "")).length;
    const sal = js.filter((j) => j.sal).map((j) => j.sal[1]).sort((a, b) => a - b);
    const med = sal.length ? sal[Math.floor(sal.length / 2)] : 0;
    const tracked = Object.values(state.tracker);
    const applied = tracked.filter((x) => x.status !== "Saved").length;
    const tiles = [
      ["Strong matches", fmt.format(strong), `score 65+ of ${fmt.format(js.length)} shown`],
      ["Posted this week", fmt.format(week), "matching your filters"],
      ["At H-1B sponsors", fmt.format(sponsors), js.length ? `${Math.round((sponsors / js.length) * 100)}% of shown roles` : "—"],
      ["Rule out sponsorship", fmt.format(state.blockedCount), P.needsSponsor ? "hidden by default" : "no sponsorship / citizens only"],
      ["Median top of pay range", med ? money(med) : "—", `${fmt.format(sal.length)} roles post salary`],
      ["Applications", fmt.format(applied), `${tracked.length} tracked`],
    ];
    $("#kpis").innerHTML = tiles.map(([l, v, h]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="hint">${esc(h)}</div></div>`).join("");

    // Best matches, at most two per company so one employer doesn't fill the panel.
    const perCo = {}, best = [];
    for (const j of js.slice().sort((a, b) => b._score - a._score || b.p - a.p)) {
      if ((perCo[j.c] = (perCo[j.c] || 0) + 1) > 2) continue;
      best.push(j); if (best.length === 9) break;
    }
    $("#freshList").innerHTML = best.map(jobCard).join("") || `<p class="muted">No roles match these filters.</p>`;

    const days = 45, start = Math.floor(t / DAY) - days + 1, counts = new Array(days).fill(0);
    for (const j of js) { const d = Math.floor(j.p / DAY) - start; if (d >= 0 && d < days) counts[d]++; }
    columnChart($("#chartDaily"), counts.map((v, i) => ({ label: new Date((start + i) * DAY * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" }), value: v })));

    const h1bOf = {};
    for (const j of js) if (j.h1b) h1bOf[j.c] = j.h1b;
    barChart($("#chartCompanies"), countSorted(js.filter((j) => j.h1b).map((j) => j.c)).slice(0, 10),
      (name) => { $("#q").value = `"${name.toLowerCase()}"`; apply(); setView("jobs"); },
      (name, v) => `${esc(name)}<br><b>${fmt.format(v)}</b> open roles · ${fmt.format(h1bOf[name] || 0)} H-1B filings (FY25)<br>Click to see them`);

    const buckets = [["Under $150k", 0, 150e3], ["$150k–200k", 150e3, 200e3], ["$200k–250k", 200e3, 250e3], ["$250k–300k", 250e3, 300e3], ["$300k–350k", 300e3, 350e3], ["$350k–400k", 350e3, 400e3], ["$400k+", 400e3, 1e9]];
    barChart($("#chartSalary"), buckets.map(([n, lo, hi]) => [n, sal.filter((v) => v >= lo && v < hi).length]), null,
      (name, v) => `${esc(name)}<br><b>${fmt.format(v)}</b> roles (top of posted range)`, true);

    barChart($("#chartLocs"), countSorted(js.flatMap((j) => [...new Set(j.l.map(normLoc).filter(Boolean))])).slice(0, 10),
      (name) => { $("#q").value = `"${name.split(",")[0].toLowerCase()}"`; apply(); });
  }

  const LOC_ALIASES = { sf: "San Francisco, CA", "san francisco": "San Francisco, CA", nyc: "New York, NY", "new york": "New York, NY", "new york city": "New York, NY", "new york, new york": "New York, NY", "new york city, ny": "New York, NY" };
  function normLoc(l) {
    const s = l.trim();
    if (/remote/i.test(s)) return "Remote";
    if (/;|\||\bor\b/i.test(s) || s.length > 40) return "";
    const c = s.replace(/,?\s*(USA|United States|US)$/i, "").replace(/\s+\+\d+$/, "").replace(/, California$/i, ", CA").replace(/, Washington$/i, ", WA").replace(/, New York$/i, ", NY").replace(/, Texas$/i, ", TX");
    return LOC_ALIASES[c.toLowerCase()] || c;
  }

  // ---------- charts (single series → one colour, no legend; tooltip on every mark)
  const tip = $("#tooltip");
  function showTip(e, html) {
    tip.innerHTML = html; tip.hidden = false;
    tip.style.left = `${Math.max(8, Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${e.clientY + 14}px`;
  }
  const hideTip = () => { tip.hidden = true; };
  function niceMax(v) {
    if (v <= 5) return 5;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return v;
  }
  function roundedTop(x, y, w, h, r) { r = Math.min(r, h); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; }
  function roundedRight(x, y, w, h, r) { r = Math.min(r, w); return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`; }

  function columnChart(el, rows) {
    const W = 640, H = 230, L = 36, R = 8, T = 10, B = 26;
    const max = niceMax(Math.max(1, ...rows.map((r) => r.value)));
    const bw = (W - L - R) / rows.length, y = (v) => T + (H - T - B) * (1 - v / max);
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Roles per day">`;
    for (let i = 0; i <= 4; i++) { const v = (max / 4) * i, yy = y(v); svg += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 6}" y="${yy + 4}" text-anchor="end">${fmt.format(Math.round(v))}</text>`; }
    rows.forEach((r, i) => {
      const x = L + i * bw, w = Math.max(1, bw - 2), h = (H - T - B) - (y(r.value) - T);
      if (r.value > 0) svg += `<path class="bar" d="${roundedTop(x + 1, y(r.value), w, h, Math.min(4, w / 2))}"/>`;
      svg += `<rect class="hit" data-i="${i}" x="${x}" y="${T}" width="${bw}" height="${H - T - B}"/>`;
      if ((rows.length - 1 - i) % 7 === 0) svg += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(r.label)}</text>`;
    });
    el.innerHTML = svg + `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/></svg>`;
    for (const h of $$(".hit", el)) {
      const r = rows[+h.dataset.i];
      h.addEventListener("mousemove", (e) => showTip(e, `${esc(r.label)}<br><b>${fmt.format(r.value)}</b> new roles`));
      h.addEventListener("mouseleave", hideTip);
    }
  }

  function barChart(el, rows, onClick, tipFn, keepZero) {
    if (!rows.length || (!keepZero && !rows.some((r) => r[1]))) { el.innerHTML = `<div class="empty">No data for these filters</div>`; return; }
    const W = 640, rowH = 22, gap = 6, L = 170, R = 56, H = rows.length * (rowH + gap);
    const max = Math.max(1, ...rows.map((r) => r[1]));
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart">`;
    rows.forEach(([name, v], i) => {
      const y = i * (rowH + gap), w = v ? Math.max(2, ((W - L - R) * v) / max) : 0;
      const label = name.length > 26 ? name.slice(0, 25) + "…" : name;
      svg += `<g class="row${onClick ? " clickable" : ""}" data-i="${i}"><rect class="hit" x="0" y="${y - gap / 2}" width="${W}" height="${rowH + gap}"/>
        <text class="lbl" x="${L - 8}" y="${y + rowH / 2 + 4}" text-anchor="end">${esc(label)}</text>
        ${w ? `<path class="bar" d="${roundedRight(L, y + 3, w, rowH - 6, 4)}"/>` : ""}
        <text x="${L + w + 6}" y="${y + rowH / 2 + 4}">${fmt.format(v)}</text></g>`;
    });
    el.innerHTML = svg + "</svg>";
    for (const g of $$("g.row", el)) {
      const [name, v] = rows[+g.dataset.i];
      g.addEventListener("mousemove", (e) => showTip(e, tipFn ? tipFn(name, v) : `${esc(name)}<br><b>${fmt.format(v)}</b> roles${onClick ? " · click to filter" : ""}`));
      g.addEventListener("mouseleave", hideTip);
      if (onClick) g.addEventListener("click", () => { hideTip(); onClick(name); });
    }
  }

  // ---------- jobs table
  function renderTable() {
    const js = state.filtered, pages = Math.max(1, Math.ceil(js.length / PAGE));
    state.page = Math.min(state.page, pages - 1);
    $("#jobsBody").innerHTML = js.slice(state.page * PAGE, (state.page + 1) * PAGE).map((j) => `<tr>
      <td>${scoreBadge(j)}</td>
      <td class="co">${esc(j.c)}</td>
      <td><div class="role">${esc(j.t)}</div><div>${tags(j)}</div><div class="why">${esc(j._why.slice(0, 3).join(" · "))}</div></td>
      <td class="loc">${esc(j.l.slice(0, 2).join(" · "))}${j.l.length > 2 ? ` +${j.l.length - 2}` : ""}</td>
      <td>${sponsorCell(j)}</td>
      <td class="nowrap">${j.sal ? `${money(j.sal[0])}–${money(j.sal[1])}` : j.$ ? esc(j.$) : "<span class='muted'>—</span>"}</td>
      <td class="nowrap" title="${new Date(j.p * 1000).toLocaleString()}">${ago(j.p)}</td>
      <td class="right actions"><a href="${esc(safeUrl(j.u))}" target="_blank" rel="noopener noreferrer">Apply ↗</a>
        <button class="ghost" data-track="${j.id}">${state.tracker[j.id] ? "Edit" : "Track"}</button></td></tr>`).join("")
      || `<tr><td colspan="8" class="muted">No roles match these filters. Try “Any match” or clear the search.</td></tr>`;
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
    const today = localDate();
    const due = items.filter(([, x]) => x.follow && x.follow <= today && !["Offer", "Rejected"].includes(x.status)).length;
    $("#funnel").innerHTML = [
      ["Tracked", items.length, "all stages"], ["Applied", applied, "past Saved"],
      ["Interviews", interviewing, rate(interviewing)], ["Offers", by.Offer.length, rate(by.Offer.length)],
      ["Follow-ups due", due, "today or overdue"],
    ].map(([l, v, h]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="hint">${h}</div></div>`).join("");

    $("#board").innerHTML = STAGES.map((s) => `<div class="col" data-stage="${s}">
      <h3><span>${s}</span><span class="muted">${by[s].length}</span></h3>
      ${by[s].map((it) => `<div class="job-card ${it.follow && it.follow <= today && !["Offer", "Rejected"].includes(it.status) ? "overdue" : ""}" draggable="true" data-id="${esc(it.id)}">
        <div class="co">${esc(it.c)}</div><div class="role">${esc(it.t)}</div>
        <div class="meta">${esc(it.l || "")}</div>
        ${it.follow ? `<div class="meta follow">Follow up: ${esc(it.follow)}</div>` : ""}
        ${it.notes ? `<div class="meta">${esc(it.notes.slice(0, 90))}${it.notes.length > 90 ? "…" : ""}</div>` : ""}
        <div class="row actions">
          ${it.u ? `<a href="${esc(safeUrl(it.u))}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : ""}
          <button class="ghost" data-track="${esc(it.id)}">Edit</button>
          <select class="move" data-move="${esc(it.id)}" aria-label="Move to stage">${STAGES.map((x) => `<option${x === s ? " selected" : ""}>${x}</option>`).join("")}</select>
        </div></div>`).join("") || `<div class="empty-col">Drag cards here</div>`}
    </div>`).join("");
    for (const card of $$("#board .job-card")) card.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", card.dataset.id));
    for (const col of $$("#board .col")) {
      col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drop"); });
      col.addEventListener("dragleave", () => col.classList.remove("drop"));
      col.addEventListener("drop", (e) => { e.preventDefault(); col.classList.remove("drop"); const id = e.dataTransfer.getData("text/plain"); if (state.tracker[id]) setStatus(id, col.dataset.stage); });
    }
  }
  function setStatus(id, status) {
    const it = { ...state.tracker[id] };
    if (it.status === status) return;
    it.history = [...(it.history || []), { status, at: now() }].slice(-30);
    it.status = status; it.updated = now();
    if (status === "Applied" && !it.appliedAt) it.appliedAt = now();
    state.tracker[id] = it;
    store.putTracked(id, it);
    render();
  }

  // ---------- dialog
  let editingId = null;
  function openDialog(id) {
    const job = state.jobs.find((j) => j.id === id), it = state.tracker[id];
    editingId = id || `manual-${Date.now().toString(36)}`;
    const f = $("#jobForm");
    const src = it || (job ? { c: job.c, t: job.t, u: job.u, l: job.l.slice(0, 2).join(" · "), status: "Saved" } : { status: "Saved" });
    f.c.value = src.c || ""; f.t.value = src.t || ""; f.u.value = src.u || ""; f.l.value = src.l || "";
    f.status.value = src.status || "Saved"; f.follow.value = src.follow || ""; f.notes.value = src.notes || "";
    $("#dlgTitle").textContent = it ? "Edit tracked job" : "Track job";
    $("#dlgDelete").hidden = !it; $("#confirmRow").hidden = true;
    $("#jobDialog").showModal();
  }
  function onDialogClose() {
    const action = $("#jobDialog").returnValue, f = $("#jobForm");
    $("#jobDialog").returnValue = "";
    if (action === "save" && f.c.value.trim() && f.t.value.trim()) {
      const prev = state.tracker[editingId];
      const job = state.jobs.find((j) => j.id === editingId);
      const next = { ...(prev || { added: now(), history: [] }), c: f.c.value.trim(), t: f.t.value.trim(), u: f.u.value.trim(), l: f.l.value.trim(), follow: f.follow.value, notes: f.notes.value, updated: now() };
      if (!prev && job) { next.score = job._score; next.h1b = job.h1b || 0; }
      if (!prev || prev.status !== f.status.value) {
        next.history = [...(next.history || []), { status: f.status.value, at: now() }].slice(-30);
        if (f.status.value === "Applied" && !next.appliedAt) next.appliedAt = now();
      }
      next.status = f.status.value;
      state.tracker[editingId] = next;
      store.putTracked(editingId, next);
      toast(prev ? "Saved" : `Tracking ${next.c}`);
    } else if (action === "delete-yes" && state.tracker[editingId]) {
      delete state.tracker[editingId];
      store.delTracked(editingId);
      toast("Removed from tracker");
    }
    if (state.view === "tracker") render(); else apply();
  }

  // ---------- profile
  function fillProfileForm() {
    const f = $("#profileForm"), P = state.profile;
    f.years.value = P.years; f.minSalary.value = P.minSalary || "";
    f.titles.value = P.titles.join(", "); f.skills.value = P.skills.join(", ");
    f.locations.value = P.locations.join(", "); f.hideCompanies.value = P.hideCompanies.join(", ");
    f.needsSponsor.checked = !!P.needsSponsor; f.remoteOk.checked = !!P.remoteOk; f.wantManager.checked = !!P.wantManager;
  }
  function saveProfile(e) {
    e.preventDefault();
    const f = $("#profileForm");
    state.profile = {
      years: Math.max(0, Number(f.years.value) || 0), minSalary: Math.max(0, Number(f.minSalary.value) || 0),
      titles: list(f.titles.value), skills: list(f.skills.value).map((s) => s.toLowerCase()),
      locations: list(f.locations.value), hideCompanies: list(f.hideCompanies.value),
      needsSponsor: f.needsSponsor.checked, remoteOk: f.remoteOk.checked, wantManager: f.wantManager.checked,
    };
    store.putProfile(state.profile);
    rescore(); apply();
    $("#profileSaved").textContent = `Saved · ${fmt.format(state.jobs.filter((j) => j._score >= 65).length)} strong matches`;
    toast("Profile saved. Scores updated.");
  }

  // ---------- sources
  function renderSources() {
    const rows = state.data.sources.map((s) => `<tr><td>${esc(s.name)}</td>
      <td><a href="${esc(safeUrl(s.repo))}" target="_blank" rel="noopener noreferrer">${esc(s.repo.replace(/^https?:\/\/(github\.com\/)?/, ""))}</a></td>
      <td class="right">${fmt.format(s.count)}</td><td>${s.status === "ok" ? "✓ OK" : `<span title="${esc(s.error || "")}">⚠ Skipped in last build</span>`}</td></tr>`);
    if (state.data.h1b_source) rows.push(`<tr><td>H-1B filings, FY2025 (U.S. Dept. of Labor)</td><td><a href="${esc(safeUrl(state.data.h1b_source))}" target="_blank" rel="noopener noreferrer">${esc(state.data.h1b_source.replace(/^https?:\/\/github\.com\//, ""))}</a></td><td class="right">${fmt.format(state.jobs.filter((j) => j.h1b).length)}</td><td>✓ matched to companies</td></tr>`);
    $("#sourcesBody").innerHTML = rows.join("");
  }

  // ---------- export / import
  const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const toCsv = (header, rows) => [header.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n");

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
    addEventListener("hashchange", routeFromHash);
    document.addEventListener("click", (e) => {
      const t = e.target.closest("[data-track]"); if (t) openDialog(t.dataset.track);
      const g = e.target.closest("[data-goto]"); if (g) setView(g.dataset.goto);
    });
    document.addEventListener("change", (e) => { const m = e.target.closest("[data-move]"); if (m) setStatus(m.dataset.move, m.value); });
    $("#prevPage").addEventListener("click", () => { state.page--; renderTable(); scrollTo(0, 0); });
    $("#nextPage").addEventListener("click", () => { state.page++; renderTable(); scrollTo(0, 0); });
    $("#addManual").addEventListener("click", () => openDialog(null));
    $("#jobDialog").addEventListener("close", onDialogClose);
    $("#dlgDelete").addEventListener("click", () => { $("#confirmRow").hidden = false; });
    $("#profileForm").addEventListener("submit", saveProfile);

    $("#exportJobs").addEventListener("click", () => saveFile("jobs.csv", toCsv(
      ["Match", "Company", "Title", "Locations", "Level", "Category", "Posted", "Remote", "Sponsorship", "H-1B filings FY25", "Years asked", "Salary", "URL"],
      state.filtered.map((j) => [j._score, j.c, j.t, j.l.join("; "), j.lvl, j.cat, localDate(new Date(j.p * 1000)), j.r ? "yes" : "", j.sp || "", j.h1b || "", j.y || "", j.sal ? `${j.sal[0]}-${j.sal[1]}` : j.$ || "", j.u]))));
    $("#exportTracker").addEventListener("click", () => saveFile(`job-tracker-${localDate()}.json`, JSON.stringify({ tracker: state.tracker, profile: state.profile }, null, 2)));
    $("#exportTrackerCsv").addEventListener("click", () => saveFile("job-tracker.csv", toCsv(
      ["Company", "Title", "Status", "Location", "Follow-up", "Notes", "URL", "Added", "Applied"],
      Object.values(state.tracker).map((x) => [x.c, x.t, x.status, x.l, x.follow, x.notes, x.u, x.added ? localDate(new Date(x.added * 1000)) : "", x.appliedAt ? localDate(new Date(x.appliedAt * 1000)) : ""]))));
    $("#importTracker").addEventListener("change", async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const raw = JSON.parse(await file.text());
        const data = raw && raw.tracker ? raw.tracker : raw;
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("bad");
        let n = 0;
        for (const [id, it] of Object.entries(data)) {
          if (!/^[A-Za-z0-9_\-.~:@+]{1,80}$/.test(id) || !it || typeof it.c !== "string" || typeof it.t !== "string") continue;
          const clean = { ...it, status: STAGES.includes(it.status) ? it.status : "Saved" };
          state.tracker[id] = clean; store.putTracked(id, clean); n++;
        }
        if (raw && raw.profile && typeof raw.profile === "object") { state.profile = { ...DEFAULT_PROFILE, ...raw.profile }; store.putProfile(state.profile); fillProfileForm(); rescore(); }
        apply(); toast(`Restored ${n} tracked jobs.`);
      } catch { toast("That file isn't a tracker backup."); }
      e.target.value = "";
    });
    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") { e.preventDefault(); if (!["overview", "jobs"].includes(state.view)) setView("jobs"); $("#q").focus(); }
    });
  }

  init();
}
// Label stacked table cells with their column header for the phone layout.
new MutationObserver(() => {
  for (const c of document.querySelectorAll("table.stack td:not([data-l])")) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest("table").rows[0].cells[i]?.textContent || "";
  }
}).observe(document.documentElement, { childList: true, subtree: true });
