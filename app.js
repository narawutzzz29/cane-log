"use strict";
const API = (window.CANE_CONFIG && window.CANE_CONFIG.API_URL || "").trim();
const TZ = "Asia/Bangkok";
const $ = id => document.getElementById(id);

let teams = [], fix = null, shot = null, records = [], selPerson = null, teamOf = {};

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
  try { const j = await apiGet({ action: "workers" }); teams = j.teams || []; ls("cane.teams", JSON.stringify(teams)); indexTeams(); renderWorkerSelect(); }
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
    if (shot && (!shot.loc || (fix.acc < (shot.loc.acc || 1e9) && Date.now() - shot.takenAt < 60000))) { shot.loc = fix; $("cap-note").hidden = true; stamp(); }
  }, e => {
    setGps("bad", e.code === 1 ? "ไม่ได้อนุญาตให้ใช้ตำแหน่ง กรุณาเปิด Location และอนุญาตให้เว็บนี้ใช้ตำแหน่ง แล้วรีเฟรชหน้า" : "ยังหาตำแหน่งไม่ได้ ลองออกไปที่โล่ง");
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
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
  shot = { bmp, takenAt: Date.now(), loc: fresh };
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
    { t: shot.loc ? ("GPS " + fmtLL(shot.loc.lat, shot.loc.lng) + "  ±" + shot.loc.acc + " ม.") : "GPS กำลังหาตำแหน่ง…", f: `500 ${fs}px 'IBM Plex Mono', monospace` },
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
  const rec = {
    action: "save", id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
    worker: w, team: teamOf[w] || "", task: $("task").value.trim(), takenAt: shot.takenAt,
    lat: shot.loc ? shot.loc.lat : null, lng: shot.loc ? shot.loc.lng : null, acc: shot.loc ? shot.loc.acc : null,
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

/* ---------- back office ---------- */
function adminKey() { return ls("cane.key") || ""; }
async function openOffice() {
  if (!API) { $("login").hidden = true; $("office-body").hidden = true; return; }
  if (!adminKey()) { $("login").hidden = false; $("office-body").hidden = true; return; }
  $("login").hidden = true; $("office-body").hidden = false;
  await loadRecords();
}
$("login").onsubmit = e => { e.preventDefault(); const k = $("admin-key").value.trim(); if (!k) return; ls("cane.key", k); openOffice(); };
async function loadRecords() {
  $("list").textContent = ""; const e0 = document.createElement("div"); e0.className = "empty"; e0.textContent = "กำลังโหลด…"; $("list").appendChild(e0);
  try { const j = await apiGet({ action: "records", key: adminKey() }); records = (j.records || []).filter(r => typeof r.takenAt === "number"); renderOffice(); }
  catch (e) {
    if (e.code === "bad_key") { ls("cane.key", null); toast("รหัสหลังบ้านไม่ถูกต้อง"); openOffice(); }
    else { e0.textContent = "โหลดข้อมูลไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วกด “โหลดใหม่”"; }
  }
}
function filtered() { const d = $("f-date").value; return records.filter(r => !d || dayKey(r.takenAt) === d); }
function renderOffice() {
  const rs = filtered(), by = {};
  teams.forEach(t => t.names.forEach(n => by[n] = { n: 0, last: 0 }));
  rs.forEach(r => { const k = r.worker || "ไม่ระบุชื่อ"; by[k] = by[k] || { n: 0, last: 0 }; by[k].n++; by[k].last = Math.max(by[k].last, r.takenAt); });
  const P = $("people"); P.textContent = "";
  const keys = Object.keys(by).sort((a, b) => by[b].n - by[a].n || (teamOf[a] || "~").localeCompare(teamOf[b] || "~") || a.localeCompare(b, "th"));
  if (!keys.length) { const e = document.createElement("div"); e.className = "empty"; e.textContent = "ยังไม่มีรายชื่อคนทำงาน"; P.appendChild(e); }
  keys.forEach(k => {
    const b = document.createElement("button"); b.type = "button"; b.className = "person"; b.setAttribute("aria-pressed", selPerson === k);
    const nm = document.createElement("b"); nm.textContent = k;
    const c = document.createElement("div"); c.className = "n"; c.textContent = by[k].n + " งาน";
    const l = document.createElement("span"); const tc = teamOf[k];
    l.textContent = (tc ? "ทีม " + tc + " · " : "") + (by[k].last ? "ล่าสุด " + fmtDate(by[k].last) + " " + fmtTime(by[k].last).slice(0, 5) : "ยังไม่มีบันทึก");
    b.append(nm, c, l); b.onclick = () => { selPerson = selPerson === k ? null : k; renderOffice(); }; P.appendChild(b);
  });
  const list = $("list"); list.textContent = "";
  const mine = rs.filter(r => !selPerson || (r.worker || "ไม่ระบุชื่อ") === selPerson);
  $("list-title").textContent = (selPerson ? "งานของ " + selPerson : "งานทั้งหมด") + " (" + mine.length + ")";
  if (!mine.length) { const e = document.createElement("div"); e.className = "empty"; e.textContent = records.length ? "ไม่มีบันทึกตามที่เลือก" : "ยังไม่มีบันทึกงาน เริ่มได้ที่หน้า “ถ่ายรูป”"; list.appendChild(e); return; }
  const groups = {}; mine.forEach(r => { (groups[dayKey(r.takenAt)] = groups[dayKey(r.takenAt)] || []).push(r); });
  Object.keys(groups).sort().reverse().forEach(d => {
    const g = document.createElement("div"); g.className = "day"; const h = document.createElement("h3"); h.textContent = fmtDateLong(groups[d][0].takenAt); g.appendChild(h);
    groups[d].sort((a, b) => b.takenAt - a.takenAt).forEach(r => g.appendChild(recCard(r))); list.appendChild(g);
  });
}
const driveImg = (id, w) => /^[\w-]{10,}$/.test(id || "") ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w" + w : "";
function recCard(r) {
  const el = document.createElement("div"); el.className = "rec";
  const im = document.createElement("img"); im.alt = "รูปงานของ " + (r.worker || ""); im.loading = "lazy"; im.referrerPolicy = "no-referrer";
  const s = driveImg(r.photoId, 300); if (s) im.src = s;
  im.onerror = () => im.removeAttribute("src");
  im.onclick = () => { const big = driveImg(r.photoId, 1600); if (big) { $("viewer-img").src = big; $("viewer").hidden = false; } };
  const b = document.createElement("div"); b.className = "body";
  const t = document.createElement("div"); t.className = "t"; t.textContent = fmtTime(r.takenAt) + " น.";
  const w = document.createElement("div"); w.className = "who"; w.textContent = r.worker || "ไม่ระบุชื่อ";
  const tg = document.createElement("div");
  [r.team && ("ทีม " + r.team)].filter(Boolean).forEach(x => { const sp = document.createElement("span"); sp.className = "tag"; sp.textContent = x; tg.appendChild(sp); });
  const m = document.createElement("div"); m.className = "meta"; m.textContent = r.task || "";
  const g = document.createElement("div"); g.className = "meta";
  if (typeof r.lat === "number" && typeof r.lng === "number") {
    const a = document.createElement("a"); a.href = "https://www.google.com/maps?q=" + r.lat + "," + r.lng; a.target = "_blank"; a.rel = "noopener"; a.textContent = "ดูบนแผนที่";
    const sp = document.createElement("span"); sp.className = "mono"; sp.textContent = " " + fmtLL(r.lat, r.lng) + (typeof r.acc === "number" ? " ±" + r.acc + "ม." : ""); g.append(a, sp);
  } else g.textContent = "ไม่มีพิกัด GPS";
  b.append(t, w); if (tg.childNodes.length) b.appendChild(tg); if (m.textContent) b.appendChild(m); b.appendChild(g);
  el.append(im, b); return el;
}
$("f-date").onchange = renderOffice; $("f-clear").onclick = () => { $("f-date").value = ""; renderOffice(); };
$("f-reload").onclick = loadRecords;
$("viewer-x").onclick = $("viewer").onclick = e => { if (e.target.id !== "viewer-img") $("viewer").hidden = true; };

/* ---------- boot ---------- */
$("setup-warn").hidden = !!API;
renderWorkerSelect(); route(); startGps(); loadWorkers(); refreshQueue(); flushQueue(false);
