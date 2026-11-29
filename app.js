"use strict";
const API = (window.CANE_CONFIG && window.CANE_CONFIG.API_URL || "").trim();
const TZ = "Asia/Bangkok";
const $ = id => document.getElementById(id);

let teams = [], fix = null, shot = null, records = [], teamOf = {};

/* ---------- helpers ---------- */
function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
function toast(m) { const t = $("toast"); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 3500); }
const fmtDate = ms => new Intl.DateTimeFormat("th-TH", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" }).format(ms);
const fmtDateLong = ms => new Intl.DateTimeFormat("th-TH", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(ms);
const fmtTime = ms => new Intl.DateTimeFormat("th-TH", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(ms);
const dayKey = ms => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(ms);
const fmtLL = (a, b) => a.toFixed(6) + ", " + b.toFixed(6);

async function apiGet(params) {
  const u = new URL(API); Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u.toString(), { redirect: "follow" });
  const j = await r.json(); if (!j.ok) throw Object.assign(new Error(j.error || "error"), { code: j.error }); return j;
}
async function apiPost(body) {
  // text/plain avoids a CORS preflight, which Apps Script cannot answer
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body), redirect: "follow" });
  const j = await r.json(); if (!j.ok) throw Object.assign(new Error(j.error || "error"), { code: j.error }); return j;
}

/* ---------- routing ---------- */
function route() {
  const v = location.hash === "#office" ? "office" : "capture";
  $("v-capture").hidden = v !== "capture"; $("v-office").hidden = v !== "office";
  $("nav-capture").toggleAttribute("aria-current", v === "capture");
  $("nav-office").toggleAttribute("aria-current", v === "office");
  (v === "capture" ? $("nav-capture") : $("nav-office")).setAttribute("aria-current", "page");
  if (v === "office") openOffice();
}
addEventListener("hashchange", route);

/* ---------- workers ---------- */
function renderWorkerSelect() {
  const s = $("worker"), cur = s.value && s.value !== "__other" ? s.value : (ls("cane.worker") || "");
  s.textContent = "";
  const all = [];
  const o0 = document.createElement("option"); o0.value = ""; o0.textContent = teams.length ? "— เลือกชื่อ —" : "— ยังไม่มีรายชื่อ —"; s.appendChild(o0);
  teams.forEach(t => {
    const og = document.createElement("optgroup"); og.label = t.team ? ("ทีม " + t.team + (t.province ? " · " + t.province : "")) : "อื่นๆ";
    t.names.forEach(n => { all.push(n); const o = document.createElement("option"); o.value = n; o.textContent = n; og.appendChild(o); });
    s.appendChild(og);
  });
  const oo = document.createElement("option"); oo.value = "__other"; oo.textContent = "ชื่ออื่น (พิมพ์เอง)"; s.appendChild(oo);
  if (all.includes(cur)) s.value = cur; else if (cur) { s.value = "__other"; $("worker-other").value = cur; }
  $("worker-other").hidden = s.value !== "__other";
}
function workerName() { const s = $("worker"); return s.value === "__other" ? $("worker-other").value.trim() : s.value; }
$("worker").onchange = () => { $("worker-other").hidden = $("worker").value !== "__other"; const w = workerName(); if (w) ls("cane.worker", w); if (shot) stamp(); };
$("worker-other").oninput = () => { const w = workerName(); if (w) ls("cane.worker", w); if (shot) stamp(); };
$("task").oninput = () => { if (shot) stamp(); };

async function loadWorkers() {
  try { const c = ls("cane.teams"); if (c) { teams = JSON.parse(c); indexTeams(); renderWorkerSelect(); } } catch (e) {}
  if (!API) return;
  try { const j = await apiGet({ action: "workers" }); teams = j.teams || []; ls("cane.teams", JSON.stringify(teams)); indexTeams(); renderWorkerSelect(); if (!$("v-office").hidden) { fillTeamSelect(); fillPersonSelect(); renderOffice(); } }
  catch (e) { if (!teams.length) { renderWorkerSelect(); toast("โหลดรายชื่อไม่ได้ ตรวจสอบอินเทอร์เน็ต"); } }
}
function indexTeams() { teamOf = {}; teams.forEach(t => t.names.forEach(n => teamOf[n] = t.team || "")); }

/* ---------- GPS ---------- */
function setGps(cls, txt) { $("gps-dot").className = "dot " + cls; $("gps-txt").textContent = txt; }
function startGps() {
  if (!navigator.geolocation) { setGps("bad", "เครื่องนี้ไม่รองรับ GPS"); return; }
  navigator.geolocation.watchPosition(p => {
    fix = { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: Date.now() };
    setGps(fix.acc <= 50 ? "ok" : "warn", "GPS พร้อม ±" + fix.acc + " ม. · " + fmtLL(fix.lat, fix.lng));
    lookupPlace(fix).then(n => { if (n && fix && placeKey(fix) === placeKey({ lat: p.coords.latitude, lng: p.coords.longitude })) setGps(fix.acc <= 50 ? "ok" : "warn", n + " · ±" + fix.acc + " ม."); });
    if (shot && (!shot.loc || (fix.acc < (shot.loc.acc || 1e9) && Date.now() - shot.takenAt < 60000))) { shot.loc = fix; $("cap-note").hidden = true; stamp(); attachPlace(); }
  }, e => {
    setGps("bad", e.code === 1 ? "ไม่ได้อนุญาตให้ใช้ตำแหน่ง กรุณาเปิด Location และอนุญาตให้เว็บนี้ใช้ตำแหน่ง แล้วรีเฟรชหน้า" : "ยังหาตำแหน่งไม่ได้ ลองออกไปที่โล่ง");
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
}

/* ---------- place name (reverse geocoding, OpenStreetMap) ---------- */
const placeCache = {};
let lastPlaceReq = 0;
function placeKey(l) { return l.lat.toFixed(3) + "," + l.lng.toFixed(3); }
function formatPlace(j) {
  const a = j && j.address || {};
  const parts = [a.village || a.hamlet || a.isolated_dwelling, a.suburb || a.town || a.quarter || a.city_district, a.county || a.city || a.municipality, a.province || a.state]
    .filter(Boolean).map(x => String(x).trim().replace(/^ตำบล/, "ต.").replace(/^อำเภอ/, "อ.").replace(/^จังหวัด/, "จ."));
  const uniq = parts.filter((x, i) => parts.indexOf(x) === i);
  if (uniq.length) return uniq.join(" ");
  return j && j.display_name ? String(j.display_name).split(",").slice(0, 3).join(" ").trim() : "";
}
function lookupPlace(l) {
  if (!l) return Promise.resolve("");
  const k = placeKey(l);
  if (placeCache[k]) return placeCache[k];
  const wait = Math.max(0, 1100 - (Date.now() - lastPlaceReq)); lastPlaceReq = Date.now() + wait;
  const p = new Promise(r => setTimeout(r, wait))
    .then(() => fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&addressdetails=1&accept-language=th&lat=" + l.lat + "&lon=" + l.lng))
    .then(r => r.ok ? r.json() : null).then(formatPlace).catch(() => "")
    .then(name => { if (!name) delete placeCache[k]; return name; });
  placeCache[k] = p; return p;
}
async function attachPlace() {
  if (!shot || !shot.loc) return;
  const loc = shot.loc; shot.placeFor = placeKey(loc);
  const name = await lookupPlace(loc);
  if (shot && shot.loc && placeKey(shot.loc) === placeKey(loc)) { shot.place = name; stamp(); }
}

/* ---------- photo + stamp ---------- */
$("shoot").onclick = () => {
  if (!workerName()) { toast("กรุณาเลือกชื่อผู้ถ่ายก่อน"); $("worker").focus(); return; }
  $("photo").value = ""; $("photo").click();
};
$("retake").onclick = () => $("shoot").click();
$("photo").onchange = async () => {
  const f = $("photo").files[0]; if (!f) return;
  let bmp;
  try { bmp = await createImageBitmap(f, { imageOrientation: "from-image" }); } catch (e) {
    bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(f); }).catch(() => null);
  }
  if (!bmp) { toast("เปิดรูปนี้ไม่ได้ ลองถ่ายใหม่อีกครั้ง"); return; }
  const fresh = fix && Date.now() - fix.at < 120000 ? fix : null;
  shot = { bmp, takenAt: Date.now(), loc: fresh, place: "" };
  attachPlace();
  const n = $("cap-note");
  if (!shot.loc) { n.textContent = "ยังไม่ได้พิกัด GPS รอสักครู่ พิกัดจะเติมลงรูปเองเมื่อจับสัญญาณได้"; n.hidden = false; } else n.hidden = true;
  await stamp();
  $("preview").hidden = false; $("preview").scrollIntoView({ behavior: "smooth", block: "start" });
};
async function stamp() {
  if (!shot) return;
  try { await Promise.all([document.fonts.load("600 40px Kanit"), document.fonts.load("500 30px 'IBM Plex Sans Thai'"), document.fonts.load("500 30px 'IBM Plex Mono'")]); } catch (e) {}
  const MAX = 1600, b = shot.bmp, sc = Math.min(1, MAX / Math.max(b.width, b.height));
  const W = Math.round(b.width * sc), H = Math.round(b.height * sc), cv = $("cv"), c = cv.getContext("2d");
  cv.width = W; cv.height = H; c.drawImage(b, 0, 0, W, H);
  const u = Math.max(W, H) / 1600, fs = Math.round(Math.max(18, 34 * u * (W < H ? 1.15 : 1)));
  const w = workerName(), team = teamOf[w];
  const lines = [
    { t: fmtDateLong(shot.takenAt) + "  " + fmtTime(shot.takenAt) + " น.", f: `600 ${Math.round(fs * 1.25)}px Kanit, sans-serif` },
    ...(shot.place ? [{ t: shot.place, f: `600 ${fs}px 'IBM Plex Sans Thai', sans-serif` }] : []),
    { t: shot.loc ? ("GPS " + fmtLL(shot.loc.lat, shot.loc.lng) + "  ±" + shot.loc.acc + " ม.") : "GPS กำลังหาตำแหน่ง…", f: `500 ${Math.round(fs * (shot.place ? .8 : 1))}px 'IBM Plex Mono', monospace` },
    { t: "ผู้ถ่าย: " + (w || "-") + (team ? "  (ทีม " + team + ")" : ""), f: `500 ${fs}px 'IBM Plex Sans Thai', sans-serif` },
  ];
  const task = $("task").value.trim();
  if (task) lines.push({ t: "งาน: " + task, f: `500 ${fs}px 'IBM Plex Sans Thai', sans-serif` });
  const pad = Math.round(fs * .7), lh = Math.round(fs * 1.5), bh = pad * 2 + lh * lines.length + Math.round(fs * .25);
  c.fillStyle = "rgba(10,18,8,.62)"; c.fillRect(0, H - bh, W, bh);
  c.fillStyle = "#c9a227"; c.fillRect(0, H - bh, Math.round(8 * u + 4), bh);
  c.textBaseline = "top";
  lines.forEach((l, i) => {
    c.font = l.f; c.fillStyle = i === 0 ? "#ffe08a" : "#ffffff";
    let t = l.t; while (c.measureText(t).width > W - pad * 3 && t.length > 4) t = t.slice(0, -2); if (t !== l.t) t += "…";
    c.fillText(t, pad * 1.6, H - bh + pad + i * lh);
  });
}

/* ---------- offline queue (IndexedDB) ---------- */
const idb = (() => {
  let p; const open = () => p || (p = new Promise((res, rej) => { const r = indexedDB.open("cane-log", 1); r.onupgradeneeded = () => r.result.createObjectStore("q", { keyPath: "id" }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction("q", mode), s = t.objectStore("q"), out = fn(s); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); };
  return { put: v => tx("readwrite", s => s.put(v)), del: id => tx("readwrite", s => s.delete(id)), all: () => tx("readonly", s => s.getAll()) };
})();
async function refreshQueue() {
  let n = 0; try { n = (await idb.all()).length; } catch (e) {}
  $("queue").hidden = !n; $("queue-txt").textContent = "มี " + n + " รูปที่ยังไม่ได้ส่ง (ไม่มีสัญญาณตอนบันทึก)";
}
let flushing = false;
async function flushQueue(manual) {
  if (flushing || !API) return; flushing = true; let sent = 0, failed = 0;
  try {
    const items = await idb.all();
    for (const it of items) { try { await apiPost(it); await idb.del(it.id); sent++; } catch (e) { failed++; if (!navigator.onLine) break; } }
  } catch (e) {}
  flushing = false; await refreshQueue();
  if (sent) toast("ส่งรูปที่ค้างไว้แล้ว " + sent + " รูป"); else if (manual && failed) toast("ยังส่งไม่ได้ ลองใหม่เมื่อมีสัญญาณ");
}
$("queue-send").onclick = () => flushQueue(true);
addEventListener("online", () => flushQueue(false));

$("save").onclick = async () => {
  if (!shot) return;
  if (!API) { toast("ยังไม่ได้ตั้งค่าที่เก็บข้อมูล (config.js)"); return; }
  const w = workerName(); if (!w) { toast("กรุณาเลือกชื่อผู้ถ่ายก่อน"); return; }
  const btn = $("save"); btn.disabled = true; btn.textContent = "กำลังบันทึก…";
  if (shot.loc && !shot.place && navigator.onLine) {
    const name = await Promise.race([lookupPlace(shot.loc), new Promise(r => setTimeout(() => r(""), 4000))]);
    if (name && shot) { shot.place = name; await stamp(); }
  }
  const rec = {
    action: "save", id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
    worker: w, team: teamOf[w] || "", task: $("task").value.trim(), takenAt: shot.takenAt,
    place: shot.place || "", lat: shot.loc ? shot.loc.lat : null, lng: shot.loc ? shot.loc.lng : null, acc: shot.loc ? shot.loc.acc : null,
    image: $("cv").toDataURL("image/jpeg", .82)
  };
  const done = () => { shot = null; $("preview").hidden = true; $("task").value = ""; $("cap-note").hidden = true; scrollTo({ top: 0, behavior: "smooth" }); };
  try {
    await apiPost(rec); toast("บันทึกแล้ว"); done();
  } catch (e) {
    try { await idb.put(rec); toast("ไม่มีสัญญาณ เก็บรูปไว้ในเครื่องแล้ว จะส่งให้เองเมื่อมีสัญญาณ"); done(); await refreshQueue(); }
    catch (e2) { toast("บันทึกไม่สำเร็จ ลองอีกครั้ง"); }
  } finally { btn.disabled = false; btn.textContent = "บันทึก"; }
};

/* ---------- dashboard ---------- */
const CFG_KEY = (window.CANE_CONFIG && window.CANE_CONFIG.VIEW_KEY) || "";
function viewKey() { return CFG_KEY || ls("cane.key") || ""; }
let loadedAt = 0;
function todayKey() { return dayKey(Date.now()); }
function shiftDay(k, n) { const d = new Date(k + "T12:00:00+07:00"); d.setUTCDate(d.getUTCDate() + n); return dayKey(d.getTime()); }

function openOffice() {
  if (!$("f-date").value) $("f-date").value = todayKey();
  fillTeamSelect(); fillPersonSelect();
  if (!API) { $("board").textContent = ""; return; }
  if (!records.length || Date.now() - loadedAt > 60000) loadRecords(); else renderOffice();
}
async function loadRecords() {
  const board = $("board"); board.textContent = "";
  const e0 = document.createElement("div"); e0.className = "empty"; e0.textContent = "กำลังโหลด…"; board.appendChild(e0);
  try {
    const j = await apiGet({ action: "records", key: viewKey() });
    records = (j.records || []).filter(r => typeof r.takenAt === "number"); loadedAt = Date.now();
    $("login").hidden = true; renderOffice();
  } catch (e) {
    if (e.code === "bad_key") { ls("cane.key", null); $("login").hidden = false; e0.textContent = "ใส่รหัสดูข้อมูลด้านบนหนึ่งครั้ง แล้วเครื่องนี้จะจำไว้"; }
    else e0.textContent = "โหลดข้อมูลไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วกด “โหลดใหม่”";
  }
}
$("login-go").onclick = () => { const k = $("admin-key").value.trim(); if (!k) return; ls("cane.key", k); loadRecords(); };

function fillTeamSelect() {
  const s = $("f-team"), cur = s.value; s.textContent = "";
  const o = document.createElement("option"); o.value = ""; o.textContent = "ทุกทีม"; s.appendChild(o);
  teams.forEach(t => { if (!t.team) return; const x = document.createElement("option"); x.value = t.team; x.textContent = t.team + (t.province ? " · " + t.province : ""); s.appendChild(x); });
  s.value = [...s.options].some(x => x.value === cur) ? cur : "";
}
function fillPersonSelect() {
  const s = $("f-person"), cur = s.value, team = $("f-team").value; s.textContent = "";
  const o = document.createElement("option"); o.value = ""; o.textContent = "ทุกคน"; s.appendChild(o);
  teams.filter(t => !team || t.team === team).forEach(t => t.names.forEach(n => { const x = document.createElement("option"); x.value = n; x.textContent = n; s.appendChild(x); }));
  s.value = [...s.options].some(x => x.value === cur) ? cur : "";
}
function inRange(r) {
  const rg = $("f-range").value, k = dayKey(r.takenAt);
  if (rg === "day") return k === $("f-date").value;
  if (rg === "all") return true;
  return k > shiftDay(todayKey(), -Number(rg)) && k <= todayKey();
}
function rangeLabel() {
  const rg = $("f-range").value;
  if (rg === "day") { const k = $("f-date").value; return (k === todayKey() ? "วันนี้ · " : "") + fmtDateLong(new Date(k + "T12:00:00+07:00").getTime()); }
  return rg === "all" ? "ทั้งหมด" : rg + " วันล่าสุด";
}
function tile(n, label) { const d = document.createElement("div"); d.className = "tile"; const b = document.createElement("b"); b.textContent = n; const s = document.createElement("span"); s.textContent = label; d.append(b, s); return d; }

function renderOffice() {
  const team = $("f-team").value, person = $("f-person").value, multiDay = $("f-range").value !== "day";
  $("f-date-box").hidden = multiDay;
  $("dash-sub").textContent = rangeLabel();
  const rs = records.filter(r => inRange(r) && (!team || (r.team || teamOf[r.worker] || "") === team) && (!person || r.worker === person));

  // which teams / people to show
  let shownTeams = teams.filter(t => !team || t.team === team).map(t => ({ team: t.team, province: t.province, names: t.names.filter(n => !person || n === person) })).filter(t => t.names.length);
  const known = new Set(); teams.forEach(t => t.names.forEach(n => known.add(n)));
  const extra = [...new Set(rs.filter(r => !known.has(r.worker)).map(r => r.worker || "ไม่ระบุชื่อ"))];
  if (extra.length && !team) shownTeams.push({ team: "", province: "", names: extra });

  const byWorker = {}; rs.forEach(r => { const k = known.has(r.worker) ? r.worker : (r.worker || "ไม่ระบุชื่อ"); (byWorker[k] = byWorker[k] || []).push(r); });
  const people = shownTeams.reduce((a, t) => a + t.names.length, 0);
  const active = shownTeams.reduce((a, t) => a + t.names.filter(n => byWorker[n]).length, 0);
  const activeTeams = shownTeams.filter(t => t.names.some(n => byWorker[n])).length;

  const T = $("tiles"); T.textContent = "";
  T.append(tile(rs.length, "รูปงาน"), tile(active + "/" + people, "คนที่ส่งงาน"), tile(activeTeams + "/" + shownTeams.length, "ทีมที่ส่งงาน"));

  const board = $("board"); board.textContent = "";
  if (!shownTeams.length) { const e = document.createElement("div"); e.className = "empty"; e.textContent = "ยังไม่มีรายชื่อพนักงาน เพิ่มได้ในแท็บ “รายชื่อ” ของ Google Sheets"; board.appendChild(e); return; }

  shownTeams.forEach(t => {
    const sec = document.createElement("section"); sec.className = "team";
    const h = document.createElement("h2"); h.textContent = t.team ? "ทีม " + t.team : "ไม่อยู่ในรายชื่อ";
    const sm = document.createElement("small"); sm.textContent = (t.province ? t.province + " · " : "") + "ส่งงาน " + t.names.filter(n => byWorker[n]).length + "/" + t.names.length + " คน";
    h.appendChild(sm); sec.appendChild(h);
    const idle = [];
    t.names.forEach(n => {
      const list = (byWorker[n] || []).sort((a, b) => b.takenAt - a.takenAt);
      if (!list.length) { idle.push(n); return; }
      sec.appendChild(workerBlock(n, list, multiDay));
    });
    if (idle.length) {
      const d = document.createElement("div"); d.className = "idle";
      const l = document.createElement("span"); l.textContent = multiDay ? "ไม่มีงานในช่วงนี้:" : "ยังไม่มีงานวันนี้:"; d.appendChild(l);
      idle.forEach(n => { const p = document.createElement("span"); p.className = "p"; p.textContent = n; d.appendChild(p); });
      sec.appendChild(d);
    }
    board.appendChild(sec);
  });
}
function workerBlock(name, list, multiDay) {
  const w = document.createElement("div"); w.className = "worker";
  const h = document.createElement("div"); h.className = "worker-h";
  const b = document.createElement("b"); b.textContent = name;
  const c = document.createElement("span"); c.className = "cnt"; c.textContent = list.length + " รูป";
  const l = document.createElement("span"); l.className = "last"; l.textContent = "ล่าสุด " + (multiDay ? fmtDate(list[0].takenAt) + " " : "") + fmtTime(list[0].takenAt).slice(0, 5) + " น.";
  h.append(b, c, l); w.appendChild(h);
  let grid = null, lastDay = "";
  list.forEach(r => {
    const k = dayKey(r.takenAt);
    if (!grid || (multiDay && k !== lastDay)) {
      if (multiDay) { const dl = document.createElement("div"); dl.className = "day-lbl"; dl.textContent = fmtDateLong(r.takenAt); w.appendChild(dl); }
      grid = document.createElement("div"); grid.className = "shots"; w.appendChild(grid); lastDay = k;
    }
    grid.appendChild(shotCard(r));
  });
  return w;
}
const driveImg = (id, w) => /^[\w-]{10,}$/.test(id || "") ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w" + w : "";
function shotCard(r) {
  const el = document.createElement("div"); el.className = "shot";
  const im = document.createElement("img"); im.alt = "รูปงานของ " + (r.worker || ""); im.loading = "lazy"; im.referrerPolicy = "no-referrer";
  const s = driveImg(r.photoId, 600); if (s) im.src = s;
  im.onerror = () => im.removeAttribute("src");
  im.onclick = () => { const big = driveImg(r.photoId, 1600); if (big) { $("viewer-img").src = big; $("viewer").hidden = false; } };
  const cap = document.createElement("div"); cap.className = "cap";
  const t = document.createElement("div"); t.className = "t"; t.textContent = fmtTime(r.takenAt) + " น.";
  cap.appendChild(t);
  if (r.task) { const k = document.createElement("div"); k.className = "task"; k.textContent = r.task; cap.appendChild(k); }
  if (r.place) { const pl = document.createElement("div"); pl.className = "task"; pl.textContent = "สถานที่: " + r.place; cap.appendChild(pl); }
  const g = document.createElement("div"); g.className = "ll";
  if (typeof r.lat === "number" && typeof r.lng === "number" && !isNaN(r.lat)) {
    const a = document.createElement("a"); a.href = "https://www.google.com/maps?q=" + r.lat + "," + r.lng; a.target = "_blank"; a.rel = "noopener"; a.textContent = "ดูบนแผนที่"; a.style.display = "inline-block"; a.style.fontFamily = "var(--f-body)";
    g.append(fmtLL(r.lat, r.lng) + (typeof r.acc === "number" && !isNaN(r.acc) ? " ±" + r.acc + "ม. " : " "), a);
  } else g.textContent = "ไม่มีพิกัด GPS";
  cap.appendChild(g);
  el.append(im, cap); return el;
}
$("f-range").onchange = renderOffice; $("f-date").onchange = renderOffice;
$("d-prev").onclick = () => { $("f-date").value = shiftDay($("f-date").value || todayKey(), -1); renderOffice(); };
$("d-next").onclick = () => { $("f-date").value = shiftDay($("f-date").value || todayKey(), 1); renderOffice(); };
$("f-team").onchange = () => { fillPersonSelect(); renderOffice(); };
$("f-person").onchange = renderOffice;
$("f-reload").onclick = loadRecords;
$("viewer-x").onclick = $("viewer").onclick = e => { if (e.target.id !== "viewer-img") $("viewer").hidden = true; };

/* ---------- boot ---------- */
$("setup-warn").hidden = !!API;
renderWorkerSelect(); route(); startGps(); loadWorkers(); refreshQueue(); flushQueue(false);
