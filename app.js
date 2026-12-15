"use strict";
const API = (window.CANE_CONFIG && window.CANE_CONFIG.API_URL || "").trim();
const TZ = "Asia/Bangkok";
const $ = id => document.getElementById(id);

let teams = [], fix = null, shot = null, shots = [], records = [], teamOf = {};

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
  // give up after 90 s so one stuck upload (weak signal) doesn't hold the rest; the queue retries it
  const ac = window.AbortController ? new AbortController() : null, t = ac && setTimeout(() => ac.abort(), 90000);
  try {
    const r = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body), redirect: "follow", signal: ac ? ac.signal : undefined });
    const j = await r.json(); if (!j.ok) throw Object.assign(new Error(j.error || "error"), { code: j.error }); return j;
  } finally { if (t) clearTimeout(t); }
}

/* ---------- routing ---------- */
function route() {
  const v = location.hash === "#office" ? "office" : location.hash === "#ot" ? "ot" : "capture";
  ["capture", "office", "ot"].forEach(k => {
    $("v-" + k).hidden = v !== k;
    if (v === k) $("nav-" + k).setAttribute("aria-current", "page"); else $("nav-" + k).removeAttribute("aria-current");
  });
  if (v === "office") openOffice();
  if (v === "ot") openOt();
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
$("worker").onchange = () => { $("worker-other").hidden = $("worker").value !== "__other"; const w = workerName(); if (w) ls("cane.worker", w); kind = defaultKind(); renderKinds(); if (shot) stamp(); };
$("worker-other").oninput = () => { const w = workerName(); if (w) ls("cane.worker", w); if (shot) stamp(); };
$("task").value = ls("cane.task") || "";
$("task").oninput = () => { ls("cane.task", $("task").value); if (shot) stamp(); };

async function loadWorkers() {
  try { const c = ls("cane.teams"); if (c) { teams = JSON.parse(c); indexTeams(); renderWorkerSelect(); } } catch (e) {}
  if (!API) return;
  try { const j = await apiGet({ action: "workers" }); teams = j.teams || []; ls("cane.teams", JSON.stringify(teams)); indexTeams(); renderWorkerSelect(); if (!$("v-office").hidden && loadedAt) renderOffice(); if (!$("v-ot").hidden) { fillOtTeams(); if (loadedAt) renderOt(); } }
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
    shots.forEach(s => { if (!s.loc || (fix.acc < (s.loc.acc || 1e9) && Date.now() - s.takenAt < 60000)) { s.loc = fix; attachPlace(s); } });
    if (shot && shot.loc === fix) { $("cap-note").hidden = true; stamp(); }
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
async function attachPlace(s = shot) {
  if (!s || !s.loc) return;
  const loc = s.loc; s.placeFor = placeKey(loc);
  const name = await lookupPlace(loc);
  if (s.loc && placeKey(s.loc) === placeKey(loc)) { s.place = name; if (s === shot) stamp(); }
}

/* ---------- photo kind (clock in / clock out) ---------- */
const KINDS = [["in", "เข้างาน"], ["out", "เลิกงาน"]];
const KIND_LABELS = { in: "เข้างาน", out: "เลิกงาน", work: "ระหว่างงาน", ot: "ทำ OT" }; // old records may still have work/ot
const kindLabel = k => KIND_LABELS[k] || "";
let kind = "in";
function defaultKind() {
  // already clocked in today on this phone -> next photo is clock out
  const w = workerName(); if (!w) return "in";
  return ls("cane.lastday." + w) === todayKey() && ls("cane.lastkind." + w) === "in" ? "out" : "in";
}
function renderKinds() {
  const box = $("kinds"); box.textContent = "";
  KINDS.forEach(([k, label]) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip" + (k === "out" ? " ot" : ""); b.textContent = label;
    b.setAttribute("aria-pressed", k === kind); b.onclick = () => { kind = k; renderKinds(); if (shot) stamp(); };
    box.appendChild(b);
  });
}

/* ---------- photo + stamp ---------- */
$("shoot").onclick = () => {
  if (!workerName()) { toast("กรุณาเลือกชื่อผู้ถ่ายก่อน"); $("worker").focus(); return; }
  $("photo").value = ""; $("photo").click();
};
// ถ่ายใหม่ = replace the photo on screen; ถ่ายเพิ่ม = keep it and add another
$("retake").onclick = () => { if (shot) { shots = shots.filter(s => s !== shot); shot = shots[shots.length - 1] || null; } $("shoot").click(); };
$("more").onclick = () => $("shoot").click();
$("photo").onchange = async () => {
  const f = $("photo").files[0]; if (!f) return;
  let bmp;
  try { bmp = await createImageBitmap(f, { imageOrientation: "from-image" }); } catch (e) {
    bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(f); }).catch(() => null);
  }
  if (!bmp) { toast("เปิดรูปนี้ไม่ได้ ลองถ่ายใหม่อีกครั้ง"); return; }
  const fresh = fix && Date.now() - fix.at < 120000 ? fix : null;
  shot = { bmp, takenAt: Date.now(), loc: fresh, place: "" };
  shots.push(shot);
  attachPlace(shot);
  const n = $("cap-note");
  if (!shot.loc) { n.textContent = "ยังไม่ได้พิกัด GPS รอสักครู่ พิกัดจะเติมลงรูปเองเมื่อจับสัญญาณได้"; n.hidden = false; } else n.hidden = true;
  await stamp();
  $("preview").hidden = false; $("preview").scrollIntoView({ behavior: "smooth", block: "start" });
};
async function stamp() {
  if (!shot) { renderThumbs(); return; }
  try { await Promise.all([document.fonts.load("600 40px Kanit"), document.fonts.load("500 30px 'IBM Plex Sans Thai'"), document.fonts.load("500 30px 'IBM Plex Mono'")]); } catch (e) {}
  if (shot) renderShot(shot, $("cv"));
  renderThumbs();
}
function renderThumbs() {
  const box = $("thumbs"); box.textContent = "";
  box.hidden = shots.length < 2;
  $("shot-count").textContent = shots.length > 1 ? shots.length + " รูป" : "";
  $("save").textContent = shots.length > 1 ? "บันทึก " + shots.length + " รูป + เก็บลงเครื่อง" : "บันทึก + เก็บรูปลงเครื่อง";
  shots.forEach((s, i) => {
    const d = document.createElement("div"); d.className = "th" + (s === shot ? " on" : "");
    const c = document.createElement("canvas"), k = 120 / Math.max(s.bmp.width, s.bmp.height);
    c.width = Math.round(s.bmp.width * k); c.height = Math.round(s.bmp.height * k); c.getContext("2d").drawImage(s.bmp, 0, 0, c.width, c.height);
    c.onclick = () => { shot = s; stamp(); };
    const x = document.createElement("button"); x.type = "button"; x.textContent = "✕"; x.setAttribute("aria-label", "ลบรูปที่ " + (i + 1));
    x.onclick = () => { shots = shots.filter(t => t !== s); if (shot === s) shot = shots[shots.length - 1] || null; if (!shots.length) { $("preview").hidden = true; } stamp(); };
    d.append(c, x); box.appendChild(d);
  });
}
function renderShot(shot, cv) {
  const MAX = 1600, b = shot.bmp, sc = Math.min(1, MAX / Math.max(b.width, b.height));
  const W = Math.round(b.width * sc), H = Math.round(b.height * sc), c = cv.getContext("2d");
  cv.width = W; cv.height = H; c.drawImage(b, 0, 0, W, H);
  const u = Math.max(W, H) / 1600, fs = Math.round(Math.max(18, 34 * u * (W < H ? 1.15 : 1)));
  const w = workerName(), team = teamOf[w];
  const lines = [
    { t: fmtDateLong(shot.takenAt) + "  " + fmtTime(shot.takenAt) + " น.", f: `600 ${Math.round(fs * 1.25)}px Kanit, sans-serif` },
    ...(shot.place ? [{ t: shot.place, f: `600 ${fs}px 'IBM Plex Sans Thai', sans-serif` }] : []),
    { t: shot.loc ? ("GPS " + fmtLL(shot.loc.lat, shot.loc.lng) + "  ±" + shot.loc.acc + " ม.") : "GPS กำลังหาตำแหน่ง…", f: `500 ${Math.round(fs * (shot.place ? .8 : 1))}px 'IBM Plex Mono', monospace` },
    { t: "ผู้ถ่าย: " + (w || "-") + (team ? "  (ทีม " + team + ")" : "") + "   [" + kindLabel(kind) + "]", f: `500 ${fs}px 'IBM Plex Sans Thai', sans-serif` },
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
async function refreshQueue(progress) {
  let n = 0; try { n = (await idb.all()).length; } catch (e) {}
  $("queue").hidden = !n;
  $("queue-txt").textContent = progress ? "กำลังส่งรูป… เหลือ " + progress + " รูป อย่าเพิ่งปิดแอป" : "มี " + n + " รูปที่ยังส่งไม่ถึงระบบ (เก็บไว้ในเครื่องแล้ว)";
  $("queue-send").hidden = !!progress;
  return n;
}
let flushing = false, flushAgain = false;
async function flushQueue(manual) {
  if (!API) return;
  if (flushing) { flushAgain = true; return; }
  flushing = true; let sent = 0, failed = 0;
  try {
    do {
      flushAgain = false;
      const items = (await idb.all()).sort((a, b) => a.takenAt - b.takenAt);
      for (let i = 0; i < items.length; i++) {
        await refreshQueue(items.length - i);
        try { await apiPost(items[i]); await idb.del(items[i].id); sent++; } catch (e) { failed++; if (!navigator.onLine) break; }
      }
    } while (flushAgain && !failed);
  } catch (e) {}
  flushing = false; const left = await refreshQueue();
  if (left) toast((sent ? "ส่งแล้ว " + sent + " รูป " : "") + "ยังค้าง " + left + " รูป จะส่งให้เองเมื่อสัญญาณดีขึ้น");
  else if (sent) toast("ส่งครบแล้ว " + sent + " รูป ✓");
  else if (manual && failed) toast("ยังส่งไม่ได้ ลองใหม่เมื่อมีสัญญาณ");
}
$("queue-send").onclick = () => flushQueue(true);
addEventListener("online", () => flushQueue(false));
document.addEventListener("visibilitychange", () => { if (!document.hidden) flushQueue(false); });
setInterval(() => { if (!$("queue").hidden && navigator.onLine) flushQueue(false); }, 60000);

/* ---------- keep a copy of the stamped photo on the phone ---------- */
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let keepFile = null;
function dataUrlFile(u, name) { const b = atob(u.split(",")[1]), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new File([a], name, { type: "image/jpeg" }); }
function keepName(rec) { return (rec.worker + "_" + dayKey(rec.takenAt) + "_" + fmtTime(rec.takenAt).slice(0, 5).replace(":", ".") + "น_" + (kindLabel(rec.kind) || "รูป")).replace(/[\\/:*?"<>|\s]+/g, "_") + ".jpg"; }
async function shareKeep(fs) {
  // iPhone: the share sheet has "Save Images", which puts them in Photos
  await navigator.share({ files: fs });
}
function downloadKeep(f) {
  // Android / computer: saved to Downloads, which shows in the gallery app
  const u = URL.createObjectURL(f), a = document.createElement("a"); a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
async function keepOnDevice(recs) {
  const used = {}, fs = recs.map(r => { let n = keepName(r); if (used[n]) n = n.replace(/\.jpg$/, "_" + (++used[n]) + ".jpg"); else used[n] = 1; return dataUrlFile(r.image, n); });
  if (isIOS && navigator.canShare && navigator.canShare({ files: fs })) {
    try { await shareKeep(fs); return; }
    catch (e) { if (e && e.name === "AbortError") return; keepFile = fs; $("keep-bar").hidden = false; return; }
  }
  try { fs.forEach((f, i) => setTimeout(() => downloadKeep(f), i * 400)); } catch (e) { keepFile = fs; $("keep-bar").hidden = false; }
}
$("keep-go").onclick = async () => {
  if (!keepFile) { $("keep-bar").hidden = true; return; }
  try { if (isIOS && navigator.canShare && navigator.canShare({ files: keepFile })) await shareKeep(keepFile); else keepFile.forEach((f, i) => setTimeout(() => downloadKeep(f), i * 400)); keepFile = null; $("keep-bar").hidden = true; } catch (e) { }
};
$("keep-x").onclick = () => { keepFile = null; $("keep-bar").hidden = true; };

$("save").onclick = async () => {
  if (!shots.length) return;
  if (!API) { toast("ยังไม่ได้ตั้งค่าที่เก็บข้อมูล (config.js)"); return; }
  const w = workerName(); if (!w) { toast("กรุณาเลือกชื่อผู้ถ่ายก่อน"); return; }
  const list = shots.slice(), k = kind, task = $("task").value.trim(), off = document.createElement("canvas");
  // download the stamped photos to the phone now, while the tap still counts (iPhone needs it)
  keepOnDevice(list.map(s => { renderShot(s, off); return { worker: w, takenAt: s.takenAt, kind: k, image: off.toDataURL("image/jpeg", .9) }; }));
  const btn = $("save"); btn.disabled = true; btn.textContent = "กำลังบันทึก…";
  if (navigator.onLine) await Promise.all(list.filter(s => s.loc && !s.place).map(s =>
    Promise.race([lookupPlace(s.loc), new Promise(r => setTimeout(() => r(""), 4000))]).then(n => { if (n) s.place = n; })));
  // every photo goes into the phone's queue first, so none is lost if the app is closed
  // or the signal drops half way; the queue then sends them one by one (the sheet ignores repeats)
  let stored = 0, direct = 0, failed = 0, last = 0;
  for (const s of list) {
    renderShot(s, off);
    const rec = {
      action: "save", id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
      worker: w, team: teamOf[w] || "", kind: k, task, takenAt: s.takenAt,
      place: s.place || "", lat: s.loc ? s.loc.lat : null, lng: s.loc ? s.loc.lng : null, acc: s.loc ? s.loc.acc : null,
      image: off.toDataURL("image/jpeg", .82)
    };
    try { await idb.put(rec); stored++; last = rec.takenAt; }
    catch (e) {
      // no storage on this phone (private mode): send straight away
      btn.textContent = "กำลังบันทึก " + (stored + direct + failed + 1) + "/" + list.length + "…";
      try { await apiPost(rec); direct++; last = rec.takenAt; } catch (e2) { failed++; }
    }
  }
  btn.disabled = false;
  if (failed) { toast("บันทึกไม่สำเร็จ " + failed + " รูป ลองอีกครั้ง"); renderThumbs(); return; }
  ls("cane.lastday." + w, dayKey(last)); ls("cane.lastkind." + w, k); kind = k === "in" ? "out" : "in"; renderKinds();
  shots = []; shot = null; $("preview").hidden = true; $("cap-note").hidden = true; renderThumbs();
  scrollTo({ top: 0, behavior: "smooth" });
  if (stored) { toast("เก็บ " + list.length + " รูปแล้ว กำลังส่ง…"); flushQueue(false); }
  else toast("บันทึกแล้ว " + direct + " รูป");
};

/* ---------- dashboard ---------- */
const CFG_KEY = (window.CANE_CONFIG && window.CANE_CONFIG.VIEW_KEY) || "";
function viewKey() { return CFG_KEY || ls("cane.key") || ""; }
let mapRecs = [], loadedAt = 0, range = "day", selTeam = "", selPerson = "", map = null, markerLayer = null, markers = {};
function todayKey() { return dayKey(Date.now()); }
function shiftDay(k, n) { const d = new Date(k + "T12:00:00+07:00"); d.setUTCDate(d.getUTCDate() + n); return dayKey(d.getTime()); }
const keyMs = k => new Date(k + "T12:00:00+07:00").getTime();
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function openOffice() {
  if (!$("f-date").value) $("f-date").value = todayKey();
  initMap();
  if (!API) return;
  if (!records.length || Date.now() - loadedAt > 60000) loadRecords(); else renderOffice();
}
async function loadRecords() {
  const board = $("board"); board.textContent = ""; board.appendChild(el("div", "empty", "กำลังโหลด…"));
  try {
    const j = await apiGet({ action: "records", key: viewKey() });
    records = (j.records || []).filter(r => typeof r.takenAt === "number"); loadedAt = Date.now();
    $("login").hidden = true; renderOffice();
  } catch (e) {
    board.textContent = "";
    if (e.code === "bad_key") { ls("cane.key", null); $("login").hidden = false; }
    else board.appendChild(el("div", "empty", "โหลดข้อมูลไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วกด “โหลดใหม่”"));
  }
}
$("login-go").onclick = () => { const k = $("admin-key").value.trim(); if (!k) return; ls("cane.key", k); loadRecords(); };

function inRange(r) {
  const k = dayKey(r.takenAt);
  if (range === "day") return k === $("f-date").value;
  return k > shiftDay(todayKey(), -Number(range)) && k <= todayKey();
}
function recTeam(r) { return r.team || teamOf[r.worker] || ""; }

/* map */
function initMap() {
  if (map || !window.L) { if (!window.L) $("map").textContent = "โหลดแผนที่ไม่ได้"; return; }
  map = L.map("map", { zoomControl: true, attributionControl: true }).setView([15.2, 101.5], 6);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  markerLayer = L.layerGroup().addTo(map);
  map.on("zoomend", () => drawMarkers(false));
}
function renderMap(rs) {
  if (!map) return;
  setTimeout(() => map.invalidateSize(), 0);
  markerLayer.clearLayers(); markers = {};
  mapRecs = rs; drawMarkers(true);
}
// markers that would overlap on screen (or sit at the same spot) merge into one
function drawMarkers(fit) {
  if (!map) return;
  markerLayer.clearLayers(); markers = {};
  const rs = mapRecs.filter(r => typeof r.lat === "number" && typeof r.lng === "number" && !isNaN(r.lat));
  if (fit && rs.length) { const ll = rs.map(r => [r.lat, r.lng]); if (rs.length === 1) map.setView(ll[0], 14); else map.fitBounds(ll, { padding: [40, 40], maxZoom: 14 }); }
  const groups = [];
  rs.forEach(r => {
    const p = map.latLngToLayerPoint([r.lat, r.lng]);
    const g = groups.find(g => Math.abs(g.p.x - p.x) < 70 && Math.abs(g.p.y - p.y) < 66);
    if (g) g.rs.push(r); else groups.push({ p, rs: [r] });
  });
  const spots = new Set(rs.map(r => r.lat.toFixed(3) + "," + r.lng.toFixed(3))).size;
  groups.map(x => x.rs).forEach(g => {
    g.sort((a, b) => b.takenAt - a.takenAt);
    const lat = g.reduce((a, r) => a + r.lat, 0) / g.length, lng = g.reduce((a, r) => a + r.lng, 0) / g.length;
    const tms = [...new Set(g.map(r => recTeam(r) || "ไม่ระบุทีม"))];
    const label = tms.length === 1 ? tms[0] : tms.length === 2 ? tms.join(" · ") : tms.length + " ทีม";
    const m = L.marker([lat, lng], { icon: harvIcon(label, g.length), title: tms.join(", "), riseOnHover: true });
    const here = new Set(g.map(r => r.lat.toFixed(3) + "," + r.lng.toFixed(3))).size;
    if (here > 1 && map.getZoom() < 16) {
      // several nearby spots drawn as one: tap to zoom in and split them
      m.on("click", () => map.fitBounds(g.map(r => [r.lat, r.lng]), { padding: [50, 50], maxZoom: 16 }));
      m.addTo(markerLayer); g.forEach(r => markers[r.id] = m); return;
    }
    const box = el("div", "pop");
    box.appendChild(el("div", "pop-h", (tms.length > 1 ? "ทีม " + tms.join(", ") : "ทีม " + tms[0]) + " · " + g.length + " รูปที่จุดนี้"));
    const list = el("div", "pop-list");
    g.forEach(r => {
      const row = el("div", "pop-row");
      const src = driveImg(r.photoId, 300);
      if (src) { const im = el("img"); im.src = src; im.referrerPolicy = "no-referrer"; im.alt = ""; im.loading = "lazy"; im.onclick = () => openViewer(r); row.appendChild(im); }
      const tx = el("div");
      tx.append(el("b", "", r.worker || "ไม่ระบุชื่อ"), el("span", "", fmtTime(r.takenAt).slice(0, 5) + " น." + (r.task ? " · " + r.task : "")));
      if (r.place) tx.appendChild(el("span", "", r.place));
      row.appendChild(tx); list.appendChild(row);
    });
    box.appendChild(list);
    m.bindPopup(box, { maxWidth: 280, minWidth: 220 }); m.addTo(markerLayer); g.forEach(r => markers[r.id] = m);
  });
  $("map-hint").textContent = rs.length ? spots + " จุด · " + rs.length + " รูป" + (groups.length < spots ? " · ซูมเข้าเพื่อแยกจุด" : "") : "ยังไม่มีตำแหน่งในช่วงนี้";
}
// pin picture rendered from the team's 3D harvester model
const HARV_IMG = '<img src="img/harvester-pin.png" width="60" height="50" alt="" draggable="false">';
function harvIcon(label, n) {
  const d = el("div", "hv");
  d.innerHTML = HARV_IMG;
  d.appendChild(el("span", "hv-t", label));
  if (n > 1) d.appendChild(el("span", "hv-n", String(n)));
  return L.divIcon({ html: d, className: "hv-icon", iconSize: [64, 72], iconAnchor: [32, 50], popupAnchor: [0, -44] });
}
function focusOnMap(r) {
  const m = markers[r.id]; if (!m || !map) return;
  $("map").scrollIntoView({ behavior: "smooth", block: "center" });
  map.setView(m.getLatLng(), 15, { animate: false }); (markers[r.id] || m).openPopup();
}

/* render */
function renderOffice() {
  // header
  const isDay = range === "day", dk = $("f-date").value || todayKey();
  $("f-date-box").hidden = !isDay;
  document.querySelectorAll(".seg button").forEach(b => b.setAttribute("aria-pressed", b.dataset.range === range));
  $("dash-title").textContent = isDay ? (dk === todayKey() ? "วันนี้" : dk === shiftDay(todayKey(), -1) ? "เมื่อวาน" : "งานประจำวัน") : range + " วันล่าสุด";
  $("dash-sub").textContent = isDay ? fmtDateLong(keyMs(dk)) : fmtDate(keyMs(shiftDay(todayKey(), -Number(range) + 1))) + " – " + fmtDate(Date.now());

  const all = records.filter(inRange);
  const byWorker = {}; all.forEach(r => { (byWorker[r.worker] = byWorker[r.worker] || []).push(r); });
  const totalPeople = teams.reduce((a, t) => a + t.names.length, 0);
  const activePeople = teams.reduce((a, t) => a + t.names.filter(n => byWorker[n]).length, 0);
  const activeTeams = teams.filter(t => t.names.some(n => byWorker[n])).length;
  const latest = all.reduce((a, r) => !a || r.takenAt > a.takenAt ? r : a, null);

  // stats
  const T = $("tiles"); T.textContent = "";
  const stat = (big, small, label, pct) => {
    const d = el("div", "stat"); const b = el("b", "", big); if (small) b.appendChild(el("small", "", " " + small)); d.append(b, el("span", "", label));
    if (pct != null) { const bar = el("div", "bar"); const i = el("i"); i.style.width = Math.round(pct * 100) + "%"; bar.appendChild(i); d.appendChild(bar); }
    return d;
  };
  T.append(
    stat(String(all.length), "รูป", "รูปงานทั้งหมด"),
    stat(String(activePeople), "/ " + totalPeople, "พนักงานที่ส่งงาน", totalPeople ? activePeople / totalPeople : 0),
    stat(String(activeTeams), "/ " + teams.length, "ทีมที่ส่งงาน", teams.length ? activeTeams / teams.length : 0),
    stat(latest ? fmtTime(latest.takenAt).slice(0, 5) : "–", latest ? "น." : "", latest ? "ล่าสุด: " + latest.worker : "ยังไม่มีงาน")
  );

  // team grid
  const G = $("team-grid"); G.textContent = "";
  if (!teams.length) G.appendChild(el("div", "empty", "ยังไม่มีรายชื่อ เพิ่มได้ในแท็บ “รายชื่อ” ของชีต"));
  teams.forEach(t => {
    const done = t.names.filter(n => byWorker[n]).length;
    const b = el("button", "tcard" + (done && done === t.names.length ? " full" : "")); b.type = "button"; b.setAttribute("aria-pressed", selTeam === t.team);
    const top = el("div", "tc-top"); top.append(el("b", "", t.team || "อื่นๆ"), el("span", "tc-n", done + "/" + t.names.length));
    const dots = el("div", "dots"); t.names.forEach(n => { const i = el("i", byWorker[n] ? "on" : ""); i.title = n; dots.appendChild(i); });
    b.append(top, el("div", "tc-prov", t.province || ""), dots);
    b.onclick = () => { selTeam = selTeam === t.team ? "" : t.team; selPerson = ""; renderOffice(); };
    G.appendChild(b);
  });

  // people chips for selected team
  const team = teams.find(t => t.team === selTeam);
  const P = $("people-row"); P.textContent = ""; P.hidden = !team; $("f-clear").hidden = !team;
  if (team) {
    const allChip = el("button", "pchip", "ทั้งทีม"); allChip.type = "button"; allChip.setAttribute("aria-pressed", !selPerson); allChip.onclick = () => { selPerson = ""; renderOffice(); }; P.appendChild(allChip);
    team.names.forEach(n => {
      const c = (byWorker[n] || []).length;
      const b = el("button", "pchip" + (c ? "" : " idle")); b.type = "button"; b.setAttribute("aria-pressed", selPerson === n);
      b.append(el("span", "", n), el("span", "c", String(c)));
      b.onclick = () => { selPerson = selPerson === n ? "" : n; renderOffice(); }; P.appendChild(b);
    });
  }

  // person picker
  const W = $("f-who");
  if (W.options.length <= 1 && teams.length) teams.forEach(t => { const g = el("optgroup"); g.label = t.team || "อื่นๆ"; t.names.forEach(n => { const o = el("option", "", n); o.value = n; g.appendChild(o); }); W.appendChild(g); });
  W.value = selPerson || "";

  const F = $("board"); F.textContent = "";
  // person view: day-by-day history with photos
  if (selPerson) { renderPerson(F, dk); return; }
  // team view: every member, with that member's photos in time order
  if (team) { renderTeam(F, team, byWorker, isDay); return; }

  // feed (all teams)
  const rs = all.sort((a, b) => b.takenAt - a.takenAt);
  $("feed-title").textContent = "งานทั้งหมด · " + rs.length + " รูป";
  renderMap(rs);
  if (!rs.length) {
    F.appendChild(el("div", "empty", records.length || !isDay ? "ไม่มีงานในช่วงที่เลือก ลองเปลี่ยนวันหรือเลือกทีมอื่น" : "ยังไม่มีงานวันนี้ เมื่อพนักงานถ่ายรูปบันทึก งานจะขึ้นที่นี่"));
    F.firstChild.style.gridColumn = "1/-1"; return;
  }
  let lastDay = "";
  rs.forEach(r => {
    const k = dayKey(r.takenAt);
    if (!isDay && k !== lastDay) { F.appendChild(el("div", "day-sep", fmtDateLong(r.takenAt))); lastDay = k; }
    F.appendChild(card(r));
  });
}
const hhmm = ms => fmtTime(ms).slice(0, 5);
function strip(rs) { const s = el("div", "strip"); rs.forEach(r => s.appendChild(card(r))); return s; }
function memberBlock(head, sub, rs, emptyText) {
  const m = el("section", "mem"); const h = el("div", "mem-h"); h.appendChild(head);
  if (sub) h.appendChild(el("span", "mem-sub", sub));
  m.append(h, rs.length ? strip(rs) : el("div", "none", emptyText)); return m;
}
function summary(rs) { if (!rs.length) return ""; const a = rs[0], z = rs[rs.length - 1]; return rs.length + " รูป · " + hhmm(a.takenAt) + (rs.length > 1 ? "–" + hhmm(z.takenAt) : "") + " น." + (z.place ? " · " + z.place : ""); }
function renderTeam(F, team, byWorker, isDay) {
  const rsAll = [];
  const n = team.names.filter(x => byWorker[x]).length;
  $("feed-title").textContent = "ทีม " + team.team + (team.province ? " · " + team.province : "") + " · ส่งงาน " + n + "/" + team.names.length + " คน";
  team.names.forEach(name => {
    const rs = (byWorker[name] || []).slice().sort((a, b) => isDay ? a.takenAt - b.takenAt : b.takenAt - a.takenAt); rsAll.push(...rs);
    const b = el("button", "nm", name); b.type = "button"; b.onclick = () => { selPerson = name; renderOffice(); $("feed-title").scrollIntoView({ behavior: "smooth", block: "start" }); };
    const head = el("span", "nm-wrap"), dlb = el("button", "dl-mini", "⬇ ดาวน์โหลดรูป"); dlb.type = "button";
    head.append(b, dlb);
    const blk = memberBlock(head, isDay ? summary(rs) : rs.length ? rs.length + " รูป" : "", rs, isDay ? "ไม่มีบันทึกวันนี้" : "ไม่มีบันทึกในช่วงนี้");
    dlb.onclick = () => {
      const open = blk.querySelector(".dl");
      if (open) { open.remove(); dlb.setAttribute("aria-expanded", "false"); return; }
      const endKey = range === "day" ? ($("f-date").value || todayKey()) : todayKey();
      blk.querySelector(".mem-h").after(downloadBar(name, endKey)); dlb.setAttribute("aria-expanded", "true");
    };
    dlb.setAttribute("aria-expanded", "false");
    F.appendChild(blk);
  });
  renderMap(rsAll);
}
function renderPerson(F, dk) {
  const days = range === "day" ? 7 : Number(range), end = range === "day" ? dk : todayKey(), start = shiftDay(end, -days + 1);
  const mine = records.filter(r => r.worker === selPerson && dayKey(r.takenAt) >= start && dayKey(r.takenAt) <= end).sort((a, b) => a.takenAt - b.takenAt);
  const byDay = {}; mine.forEach(r => (byDay[dayKey(r.takenAt)] = byDay[dayKey(r.takenAt)] || []).push(r));
  const firsts = Object.values(byDay).map(v => v[0].takenAt);
  const avgMin = firsts.length ? Math.round(firsts.reduce((a, ms) => { const [h, m] = hhmm(ms).split(":").map(Number); return a + h * 60 + m; }, 0) / firsts.length) : 0;
  $("feed-title").textContent = "งานของ " + selPerson + (teamOf[selPerson] ? " · ทีม " + teamOf[selPerson] : "") + " · " + days + " วันถึง " + fmtDate(keyMs(end));
  const k = el("div", "pk");
  [[Object.keys(byDay).length + "/" + days, "วันที่ส่งงาน"], [String(mine.length), "รูปทั้งหมด"], [firsts.length ? String(Math.floor(avgMin / 60)).padStart(2, "0") + ":" + String(avgMin % 60).padStart(2, "0") + " น." : "–", "เริ่มงานเฉลี่ย"]]
    .forEach(([v, l]) => { const d = el("div"); d.append(el("b", "", v), el("span", "", l)); k.appendChild(d); });
  F.appendChild(k);
  F.appendChild(downloadBar(selPerson, end));
  for (let d = end; d >= start; d = shiftDay(d, -1)) {
    const rs = byDay[d] || [];
    F.appendChild(memberBlock(el("b", "", fmtDateLong(keyMs(d))), summary(rs), rs, "ไม่มีบันทึก"));
  }
  renderMap(mine);
}
/* ---------- photo download (per person) ---------- */
const safeName = s => String(s || "").replace(/[\\/:*?"<>|\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
function photoFileName(r, used) {
  const t = hhmm(r.takenAt).replace(":", "."), area = safeName(r.place) || "ไม่ระบุพื้นที่";
  let base = safeName(r.worker) + "_" + dayKey(r.takenAt) + "_" + t + "น_" + area, name = base + ".jpg", i = 2;
  while (used.has(name)) name = base + "_" + (i++) + ".jpg";
  used.add(name); return name;
}
function personRecs(name, endKey, days) {
  const start = shiftDay(endKey, -days + 1);
  return records.filter(r => r.worker === name && r.photoId && dayKey(r.takenAt) >= start && dayKey(r.takenAt) <= endKey).sort((a, b) => a.takenAt - b.takenAt);
}
let jszipP = null;
function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  return jszipP = jszipP || new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"; s.onload = () => ok(window.JSZip); s.onerror = () => { jszipP = null; no(new Error("jszip")); }; document.head.appendChild(s); });
}
function saveBlob(blob, name) {
  const u = URL.createObjectURL(blob), a = el("a"); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}
// put a day's clock-in and clock-out photos side by side in one JPEG
const blobImg = b => window.createImageBitmap ? createImageBitmap(b) : new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(b); });
async function pairImage(fin, fout, info) {
  const [a, b] = await Promise.all([blobImg(fin.blob), blobImg(fout.blob)]);
  const H = Math.min(1600, a.height, b.height), wa = Math.round(a.width * H / a.height), wb = Math.round(b.width * H / b.height);
  const gap = Math.round(H * .012), W = wa + wb + gap, top = Math.round(Math.max(64, H * .085)), lab = Math.round(top * .62);
  const c = document.createElement("canvas"); c.width = W; c.height = top + lab + H;
  const g = c.getContext("2d");
  g.fillStyle = "#1d2619"; g.fillRect(0, 0, W, c.height);
  g.fillStyle = "#fff"; g.textBaseline = "middle";
  const fs = Math.round(top * .36);
  g.font = `600 ${fs}px 'IBM Plex Sans Thai', sans-serif`;
  g.fillText(info.title, Math.round(fs * .6), top * .36, W - fs * 1.2);
  g.font = `500 ${Math.round(fs * .78)}px 'IBM Plex Sans Thai', sans-serif`; g.fillStyle = "#f2b45c";
  g.fillText(info.sub, Math.round(fs * .6), top * .76, W - fs * 1.2);
  const bar = (x, w, t, col) => { g.fillStyle = col; g.fillRect(x, top, w, lab); g.fillStyle = "#fff"; g.font = `600 ${Math.round(lab * .5)}px 'IBM Plex Sans Thai', sans-serif`; g.textAlign = "center"; g.fillText(t, x + w / 2, top + lab / 2); g.textAlign = "left"; };
  bar(0, wa, "เข้างาน " + hhmm(fin.t) + " น.", "#2f6b2a"); bar(wa + gap, wb, "เลิกงาน " + hhmm(fout.t) + " น.", "#d9771f");
  g.drawImage(a, 0, top + lab, wa, H); g.drawImage(b, wa + gap, top + lab, wb, H);
  return await new Promise(ok => c.toBlob(ok, "image/jpeg", .85));
}
async function pairDays(files, name) {
  const by = {}; files.forEach(f => (by[dayKey(f.t)] = by[dayKey(f.t)] || []).push(f));
  const out = [], used = new Set();
  for (const k of Object.keys(by).sort()) {
    const fs = by[k], fin = fs.find(f => f.r.kind === "in"), fout = fin && fs.filter(f => f.r.kind === "out" && f.t > fin.t).pop();
    if (!fin || !fout) { out.push(...fs); continue; }
    try {
      const x = dayHours(records.filter(r => r.worker === name && dayKey(r.takenAt) === k)) || { hours: (fout.t - fin.t) / 3.6e6, ot15: 0, ot3: 0 };
      const team = teamOf[name] || fin.r.team || "", area = safeName(fin.r.place || fout.r.place) || "ไม่ระบุพื้นที่";
      const blob = await pairImage(fin, fout, {
        title: name + (team ? "  ·  ทีม " + team : "") + "  ·  " + fmtDateLong(keyMs(k)),
        sub: "เข้างาน " + hhmm(fin.t) + " – เลิกงาน " + hhmm(fout.t) + " น.  ·  ทำงาน " + fmtH(x.hours) + " ชม." + (x.ot15 > 0 ? "  ·  OT 1.5 แรง " + fmtH(x.ot15) + " ชม." : "") + (x.ot3 > 0 ? "  ·  OT 3 แรง " + fmtH(x.ot3) + " ชม." : "") + "  ·  " + area
      });
      let base = safeName(name) + "_" + k + "_เข้า" + hhmm(fin.t).replace(":", ".") + "-เลิก" + hhmm(fout.t).replace(":", ".") + "_" + area, nm = base + ".jpg", i = 2;
      while (used.has(nm)) nm = base + "_" + (i++) + ".jpg"; used.add(nm);
      out.push({ name: nm, blob, t: fin.t, paired: true });
      fs.filter(f => f !== fin && f !== fout).forEach(f => out.push(f));
    } catch (e) { out.push(...fs); }
  }
  return out.sort((a, b) => a.t - b.t);
}
const b64Blob = (b64, mime) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], { type: mime || "image/jpeg" }); };
let dlBusy = false;
// fetch photo files from Apps Script, 4 at a time
async function fetchPhotos(rs, progress) {
  const used = new Set(), files = []; let done = 0, failed = 0, oldScript = false;
  const queue = rs.slice();
  const worker = async () => {
    while (queue.length && !oldScript) {
      const r = queue.shift();
      try {
        const j = await apiGet({ action: "photo", id: r.photoId });
        if (!j.data) { oldScript = true; break; }
        files.push({ name: photoFileName(r, used), blob: b64Blob(j.data, j.mime), t: r.takenAt, r });
      } catch (e) { failed++; }
      done++; progress(done, rs.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  files.sort((a, b) => a.t - b.t);
  return { files, failed, oldScript };
}

/* ---------- pick photos to download ---------- */
const picked = new Map();
function syncPicks() {
  document.querySelectorAll(".card[data-id]").forEach(c => { const on = picked.has(c.dataset.id); c.classList.toggle("picked", on); const b = c.querySelector(".pick"); if (b) { b.setAttribute("aria-pressed", on); b.textContent = on ? "✓" : ""; } });
  $("pick-bar").hidden = !picked.size;
  $("pick-n").textContent = "เลือกแล้ว " + picked.size + " รูป";
  if (viewerRec) $("viewer-pick").textContent = picked.has(viewerRec.id) ? "✓ เลือกแล้ว" : "เลือกรูปนี้";
}
function togglePick(r) { if (picked.has(r.id)) picked.delete(r.id); else picked.set(r.id, r); syncPicks(); }
async function downloadPicked(rs, status) {
  if (dlBusy || !rs.length) return;
  dlBusy = true; $("pick-go").disabled = true;
  try {
    status("กำลังเตรียมรูป 0/" + rs.length + "…");
    const { files, failed, oldScript } = await fetchPhotos(rs, (d, n) => status("กำลังเตรียมรูป " + d + "/" + n + "…"));
    if (oldScript) { status("ยังดาวน์โหลดไม่ได้: ต้องอัปเดต Apps Script ก่อน"); return; }
    if (!files.length) { status("ดาวน์โหลดไม่สำเร็จ ลองใหม่อีกครั้ง"); return; }
    if (files.length === 1) saveBlob(files[0].blob, files[0].name);
    else {
      const JSZip = await loadJSZip(), zip = new JSZip();
      files.forEach(f => zip.file(f.name, f.blob));
      status("กำลังรวมไฟล์ zip…");
      saveBlob(await zip.generateAsync({ type: "blob" }), "รูปที่เลือก_" + files.length + "รูป_" + todayKey() + ".zip");
    }
    status("ดาวน์โหลดแล้ว " + files.length + " รูป" + (failed ? " (โหลดไม่ได้ " + failed + " รูป)" : ""));
    return true;
  } catch (e) { status("ดาวน์โหลดไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่"); }
  finally { dlBusy = false; $("pick-go").disabled = false; }
}
$("pick-go").onclick = async () => { if (await downloadPicked([...picked.values()], t => $("pick-n").textContent = t)) setTimeout(() => { picked.clear(); syncPicks(); }, 1500); };
$("pick-clear").onclick = () => { picked.clear(); syncPicks(); };
let viewerRec = null;
function openViewer(r) {
  const big = driveImg(r.photoId, 1600); if (!big) return;
  viewerRec = r; $("viewer-img").src = big; $("viewer").hidden = false; $("viewer-dl").textContent = "⬇ ดาวน์โหลดรูปนี้"; syncPicks();
}
$("viewer-dl").onclick = e => { e.stopPropagation(); if (viewerRec) downloadPicked([viewerRec], t => $("viewer-dl").textContent = t); };
$("viewer-pick").onclick = e => { e.stopPropagation(); if (viewerRec) togglePick(viewerRec); };
async function downloadPhotos(name, endKey, days, status, btns) {
  if (dlBusy) return;
  const rs = personRecs(name, endKey, days);
  if (!rs.length) { status.textContent = "ไม่มีรูปในช่วงนี้"; return; }
  dlBusy = true; btns.forEach(b => b.disabled = true);
  status.textContent = "กำลังเตรียมรูป 0/" + rs.length + "…";
  try {
    const got = await fetchPhotos(rs, (d, n) => status.textContent = "กำลังเตรียมรูป " + d + "/" + n + "…");
    let files = got.files; const { failed, oldScript } = got;
    if (oldScript) { status.textContent = "ยังดาวน์โหลดไม่ได้: ต้องอัปเดต Apps Script เป็นเวอร์ชันใหม่ก่อน (Deploy > Manage deployments > New version)"; return; }
    if (!files.length) { status.textContent = "ดาวน์โหลดไม่สำเร็จ ลองใหม่อีกครั้ง"; return; }
    status.textContent = "กำลังรวมรูปเข้างาน–เลิกงาน…";
    const raw = files.length; files = await pairDays(files, name);
    const pairs = files.filter(f => f.paired).length;
    const start = shiftDay(endKey, -days + 1);
    if (files.length === 1) saveBlob(files[0].blob, files[0].name);
    else {
      const JSZip = await loadJSZip(), zip = new JSZip();
      files.forEach(f => zip.file(f.name, f.blob));
      status.textContent = "กำลังรวมไฟล์ zip…";
      const out = await zip.generateAsync({ type: "blob" });
      saveBlob(out, safeName(name) + "_" + (days === 1 ? endKey : start + "_ถึง_" + endKey) + ".zip");
    }
    status.textContent = "ดาวน์โหลดแล้ว " + raw + " รูป" + (pairs ? " (รวมเข้างาน+เลิกงานเป็นภาพเดียว " + pairs + " วัน)" : "") + (failed ? " (โหลดไม่ได้ " + failed + " รูป)" : "");
  } catch (e) { status.textContent = "ดาวน์โหลดไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่"; }
  finally { dlBusy = false; btns.forEach(b => b.disabled = false); }
}
function downloadBar(name, endKey) {
  const bar = el("div", "dl");
  const head = el("div", "dl-h");
  head.append(el("b", "", "ดาวน์โหลดรูป"), el("span", "", "นับย้อนหลังถึง " + fmtDate(keyMs(endKey)) + " · วันที่มีรูปเข้างานและเลิกงาน จะรวมเป็นภาพเดียว"));
  const row = el("div", "dl-row"), status = el("div", "dl-s"), btns = [];
  [[1, "1 วัน"], [15, "15 วัน"], [30, "30 วัน"]].forEach(([d, label]) => {
    const n = personRecs(name, endKey, d).length;
    const b = el("button", "dl-b"); b.type = "button";
    b.append(el("span", "", "⬇ " + label), el("small", "", n + " รูป"));
    if (!n) b.classList.add("empty");
    b.onclick = () => downloadPhotos(name, endKey, d, status, btns);
    btns.push(b); row.appendChild(b);
  });
  status.setAttribute("aria-live", "polite");
  bar.append(head, row, status); return bar;
}
const driveImg = (id, w) => /^[\w-]{10,}$/.test(id || "") ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w" + w : "";
function card(r) {
  const c = el("article", "card" + (picked.has(r.id) ? " picked" : "")); c.dataset.id = r.id;
  const ph = el("div", "ph"); const im = el("img"); im.alt = "รูปงานของ " + (r.worker || ""); im.loading = "lazy"; im.referrerPolicy = "no-referrer";
  const s = driveImg(r.photoId, 800); if (s) im.src = s; else im.hidden = true; im.onerror = () => { im.hidden = true; };
  im.onclick = () => openViewer(r);
  const pk = el("button", "pick", picked.has(r.id) ? "✓" : ""); pk.type = "button"; pk.setAttribute("aria-pressed", picked.has(r.id)); pk.setAttribute("aria-label", "เลือกรูปนี้เพื่อดาวน์โหลด"); pk.onclick = e => { e.stopPropagation(); togglePick(r); };
  ph.append(im, el("span", "tm", fmtTime(r.takenAt).slice(0, 5) + " น."), pk);
  if (recTeam(r)) ph.appendChild(el("span", "tmb", recTeam(r)));
  const cb = el("div", "cb");
  cb.appendChild(el("div", "who", r.worker || "ไม่ระบุชื่อ"));
  if (r.kind && r.kind !== "work") cb.appendChild(el("span", "kind-tag" + (r.kind === "out" || r.kind === "ot" ? " ot" : ""), kindLabel(r.kind)));
  if (r.task) cb.appendChild(el("div", "task", r.task));
  const hasLL = typeof r.lat === "number" && typeof r.lng === "number" && !isNaN(r.lat);
  cb.appendChild(el("div", "place", r.place || (hasLL ? fmtLL(r.lat, r.lng) : "ไม่มีพิกัด GPS")));
  if (hasLL) {
    const acts = el("div", "acts");
    const b = el("button", "", "ดูในแผนที่ด้านบน"); b.type = "button"; b.onclick = () => focusOnMap(r);
    const a = el("a", "", "เปิด Google Maps"); a.href = "https://www.google.com/maps?q=" + r.lat + "," + r.lng; a.target = "_blank"; a.rel = "noopener";
    acts.append(b, a); cb.appendChild(acts);
  }
  c.append(ph, cb); return c;
}
document.querySelectorAll(".seg button").forEach(b => b.onclick = () => { range = b.dataset.range; renderOffice(); });
$("f-date").onchange = renderOffice;
$("d-prev").onclick = () => { $("f-date").value = shiftDay($("f-date").value || todayKey(), -1); renderOffice(); };
$("d-next").onclick = () => { $("f-date").value = shiftDay($("f-date").value || todayKey(), 1); renderOffice(); };
$("d-today").onclick = () => { $("f-date").value = todayKey(); renderOffice(); };
$("f-clear").onclick = () => { selTeam = ""; selPerson = ""; renderOffice(); };
$("f-who").onchange = () => { selPerson = $("f-who").value; if (selPerson) selTeam = teamOf[selPerson] || selTeam; renderOffice(); };
$("f-reload").onclick = loadRecords;
$("viewer-x").onclick = $("viewer").onclick = e => { if (e.target.id !== "viewer-img") { $("viewer").hidden = true; viewerRec = null; } };

/* ---------- hours & OT ---------- */
// OT = time before the normal start plus time after the normal end, every day
const CFG = window.CANE_CONFIG || {};
const parseHM = (v, d) => { const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(v || "")); return m ? +m[1] * 60 + +m[2] : d; };
const WORK_START = parseHM(CFG.WORK_START, 8 * 60), WORK_END = parseHM(CFG.WORK_END, 17 * 60);
const minLabel = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const DOW = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
let weekStart = "";
const dow = k => new Date(k + "T12:00:00+07:00").getUTCDay();
const sundayOf = k => shiftDay(k, -dow(k));
const fmtH = h => h ? (Math.round(h * 100) / 100).toFixed(2).replace(/\.?0+$/, "") : "0";
const hm = ms => fmtTime(ms).slice(0, 5);

// hours worked in one day from that day's photos
function dayHours(list) {
  const rs = list.slice().sort((a, b) => a.takenAt - b.takenAt);
  if (!rs.length) return null;
  const ins = rs.filter(r => r.kind === "in"), ends = rs.filter(r => r.kind === "out" || r.kind === "ot");
  const start = ins.length ? ins[0] : rs[0];
  const endCands = ends.filter(r => r.takenAt >= start.takenAt);
  const end = endCands.length ? endCands[endCands.length - 1] : rs[rs.length - 1];
  const hours = Math.max(0, (end.takenAt - start.takenAt) / 3.6e6);
  const day0 = keyMs(dayKey(start.takenAt)) - 12 * 3.6e6; // midnight Bangkok
  const ws = day0 + WORK_START * 6e4, we = day0 + WORK_END * 6e4;
  const s0 = start.takenAt, e0 = end.takenAt;
  const outMs = e0 > s0 ? Math.max(0, Math.min(e0, ws) - s0) + Math.max(0, e0 - Math.max(s0, we)) : 0; // before 08:00 + after 17:00
  const inMs = Math.max(0, Math.min(e0, we) - Math.max(s0, ws));                                       // 08:00–17:00
  // weekday: outside normal hours = OT ×1.5 · Sat/Sun (day off): 08:00–17:00 = OT ×1.5, outside = OT ×3
  const weekend = [0, 6].includes(dow(dayKey(s0)));
  const ot15 = (weekend ? inMs : outMs) / 3.6e6, ot3 = weekend ? outMs / 3.6e6 : 0;
  return { hours, weekend, ot15, ot3, otH: ot15 + ot3, start: start.takenAt, end: end.takenAt, complete: !!ins.length && !!endCands.length && end !== start, photos: rs.length, ot: rs.some(r => r.kind === "ot") };
}
function weekData() {
  const days = [...Array(7)].map((_, i) => shiftDay(weekStart, i));
  const set = new Set(days), by = {};
  records.forEach(r => { const k = dayKey(r.takenAt); if (!set.has(k)) return; ((by[r.worker] = by[r.worker] || {})[k] = by[r.worker][k] || []).push(r); });
  const rows = [];
  const add = (team, name) => {
    const d = days.map(k => by[name] && by[name][k] ? dayHours(by[name][k]) : null);
    const total = d.reduce((a, x) => a + (x ? x.hours : 0), 0);
    const ot15 = d.reduce((a, x) => a + (x ? x.ot15 : 0), 0), ot3 = d.reduce((a, x) => a + (x ? x.ot3 : 0), 0);
    rows.push({ team, name, d, total, ot15, ot3, ot: ot15 + ot3, warn: d.some(x => x && !x.complete) });
  };
  const known = new Set();
  teams.forEach(t => t.names.forEach(n => { known.add(n); add(t.team, n); }));
  Object.keys(by).filter(n => !known.has(n)).forEach(n => add("", n));
  return { days, rows };
}
function openOt() {
  if (!weekStart) weekStart = sundayOf(todayKey());
  document.querySelectorAll(".ot-ws").forEach(e => e.textContent = minLabel(WORK_START));
  document.querySelectorAll(".ot-we").forEach(e => e.textContent = minLabel(WORK_END));
  fillOtTeams();
  if (!API) return;
  if (!records.length || Date.now() - loadedAt > 60000) loadOtRecords(); else renderOt();
}
async function loadOtRecords() {
  $("ot-table").textContent = ""; $("ot-sum").textContent = "กำลังโหลด…";
  try { const j = await apiGet({ action: "records", key: viewKey() }); records = (j.records || []).filter(r => typeof r.takenAt === "number"); loadedAt = Date.now(); renderOt(); }
  catch (e) { $("ot-sum").textContent = "โหลดข้อมูลไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วกด “โหลดใหม่”"; }
}
function fillOtTeams() {
  const s = $("ot-team"), cur = s.value; s.textContent = "";
  const o = document.createElement("option"); o.value = ""; o.textContent = "ทุกทีม"; s.appendChild(o);
  teams.forEach(t => { if (!t.team) return; const x = document.createElement("option"); x.value = t.team; x.textContent = t.team + (t.province ? " · " + t.province : ""); s.appendChild(x); });
  s.value = [...s.options].some(x => x.value === cur) ? cur : "";
}
function renderOt() {
  const { days, rows: all } = weekData(), team = $("ot-team").value;
  const rows = all.filter(r => !team || r.team === team);
  $("w-label").textContent = fmtDate(keyMs(days[0])) + " – " + fmtDate(keyMs(days[6])) + (days.includes(todayKey()) ? " (สัปดาห์นี้)" : "");
  const worked = rows.filter(r => r.total > 0), otRows = rows.filter(r => r.ot > 0);
  const S = $("ot-sum"); S.textContent = "";
  const tile = (v, l, hot) => { const d = el("div", "tile" + (hot ? " hot" : "")); d.append(el("b", "", v), el("span", "", l)); return d; };
  S.append(tile(String(worked.length) + "/" + rows.length, "คนที่มีชั่วโมงทำงาน"),
    tile(fmtH(rows.reduce((a, r) => a + r.total, 0)), "ชั่วโมงรวม"),
    tile(String(otRows.length), "คนที่มี OT", otRows.length > 0),
    tile(fmtH(rows.reduce((a, r) => a + r.ot15, 0)), "ชม. OT 1.5 แรง", otRows.length > 0),
    tile(fmtH(rows.reduce((a, r) => a + r.ot3, 0)), "ชม. OT 3 แรง", rows.some(r => r.ot3 > 0)));
  const T = $("ot-table"); T.textContent = "";
  const thead = el("thead"), hr = el("tr");
  hr.appendChild(el("th", "ot-nm", "ชื่อ"));
  days.forEach((k, i) => { const th = el("th", i === 0 || i === 6 ? "we" : "", DOW[i] + " " + Number(k.slice(8))); hr.appendChild(th); });
  hr.append(el("th", "", "รวม (ชม.)"), el("th", "", "OT 1.5 แรง"), el("th", "", "OT 3 แรง"));
  thead.appendChild(hr); T.appendChild(thead);
  const tb = el("tbody"); let lastTeam = null;
  rows.forEach(r => {
    if (!team && r.team !== lastTeam) { const tr = el("tr", "team-row"); const td = el("td", "", r.team ? "ทีม " + r.team : "ไม่อยู่ในรายชื่อ"); td.colSpan = 11; tr.appendChild(td); tb.appendChild(tr); lastTeam = r.team; }
    const tr = el("tr"); tr.appendChild(el("td", "ot-nm", r.name));
    r.d.forEach((x, i) => {
      const td = el("td", "hc" + (i === 0 || i === 6 ? " we" : ""));
      if (!x) td.appendChild(el("span", "ot-none", "–"));
      else {
        const b = el("button", x.complete ? "" : "warn");
        b.append(el("b", "", fmtH(x.hours) + (x.complete ? "" : "*")), el("small", "", hm(x.start) + "–" + hm(x.end)));
        if (x.ot15 > 0) b.appendChild(el("em", "", "1.5× " + fmtH(x.ot15)));
        if (x.ot3 > 0) b.appendChild(el("em", "x3", "3× " + fmtH(x.ot3)));
        b.type = "button"; b.title = "เข้างาน " + hm(x.start) + " · เลิกงาน " + hm(x.end) + " น. · " + x.photos + " รูป";
        b.onclick = () => toast(r.name + " · " + fmtDate(keyMs(days[i])) + " · เข้างาน " + hm(x.start) + " เลิกงาน " + hm(x.end) + " น. · " + fmtH(x.hours) + " ชม." + (x.ot15 > 0 ? " · OT 1.5 แรง " + fmtH(x.ot15) + " ชม." : "") + (x.ot3 > 0 ? " · OT 3 แรง " + fmtH(x.ot3) + " ชม." : "") + (x.complete ? "" : " (ไม่มีรูปเข้างานหรือเลิกงาน)"));
        td.appendChild(b);
      }
      tr.appendChild(td);
    });
    tr.appendChild(el("td", "tot", fmtH(r.total)));
    tr.appendChild(el("td", "ot" + (r.ot15 > 0 ? " has" : ""), r.ot15 > 0 ? fmtH(r.ot15) : "–"));
    tr.appendChild(el("td", "ot" + (r.ot3 > 0 ? " has x3" : ""), r.ot3 > 0 ? fmtH(r.ot3) : "–"));
    tb.appendChild(tr);
  });
  T.appendChild(tb);
}
function otCsv() {
  const { days, rows: all } = weekData(), team = $("ot-team").value;
  const rows = all.filter(r => !team || r.team === team);
  const q = v => '"' + String(v).replace(/"/g, '""') + '"';
  const head = ["ทีม", "ชื่อ", ...days.flatMap((k, i) => [DOW[i] + " " + k + " เข้างาน", "เลิกงาน", "ชม.", "OT 1.5", "OT 3"]), "รวม (ชม.)", "OT 1.5 แรง (ชม.)", "OT 3 แรง (ชม.)", "หมายเหตุ"];
  const lines = [head.map(q).join(",")];
  rows.forEach(r => lines.push([r.team, r.name, ...r.d.flatMap(x => x ? [hm(x.start), hm(x.end), fmtH(x.hours), x.ot15 ? fmtH(x.ot15) : "", x.ot3 ? fmtH(x.ot3) : ""] : ["", "", "", "", ""]), fmtH(r.total), fmtH(r.ot15), fmtH(r.ot3), r.warn ? "บางวันไม่มีรูปเข้างานหรือเลิกงาน" : ""].map(q).join(",")));
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "ชั่วโมง-OT_" + days[0] + "_ถึง_" + days[6] + (team ? "_" + team : "") + ".csv";
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
$("w-prev").onclick = () => { weekStart = shiftDay(weekStart, -7); renderOt(); };
$("w-next").onclick = () => { weekStart = shiftDay(weekStart, 7); renderOt(); };
$("w-this").onclick = () => { weekStart = sundayOf(todayKey()); renderOt(); };
$("ot-team").onchange = renderOt;
$("ot-reload").onclick = loadOtRecords;
$("ot-csv").onclick = otCsv;

/* ---------- boot ---------- */
$("setup-warn").hidden = !!API;
renderWorkerSelect(); kind = defaultKind(); renderKinds(); route(); startGps(); loadWorkers(); refreshQueue(); flushQueue(false);
