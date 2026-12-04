/**
 * บันทึกงานรถตัดอ้อย — ที่เก็บข้อมูลบน Google Sheets + Google Drive
 *
 * วิธีใช้: เปิด Google Sheets ใหม่ > ส่วนขยาย (Extensions) > Apps Script
 * วางโค้ดนี้ทั้งหมด แล้วกดรันฟังก์ชัน setup หนึ่งครั้ง จากนั้น Deploy เป็น Web app
 * (รายละเอียดอยู่ใน README.md)
 */

const SHEET_RECORDS = "บันทึกงาน";
const SHEET_WORKERS = "รายชื่อ";
const SHEET_SETTINGS = "ตั้งค่า";
const FOLDER_NAME = "รูปงานรถตัดอ้อย";
const TZ = "Asia/Bangkok";
// true = หน้าแดชบอร์ดต้องใส่รหัส, false = ใครมีลิงก์แอปก็ดูได้
const REQUIRE_VIEW_KEY = false;
const RECORD_HEADERS = ["รหัส", "วันที่", "เวลา", "ชื่อ", "ทีม", "งานที่ทำ", "ละติจูด", "ลองจิจูด", "ความแม่นยำ (ม.)", "แผนที่", "รูป", "photoId", "takenAtMs", "บันทึกเมื่อ", "สถานที่", "ประเภท"];

/** รันครั้งแรกครั้งเดียว: สร้างชีต โฟลเดอร์รูป และรหัสหลังบ้าน */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();

  let rec = ss.getSheetByName(SHEET_RECORDS) || ss.insertSheet(SHEET_RECORDS);
  if (rec.getLastRow() === 0) {
    rec.appendRow(RECORD_HEADERS);
    rec.setFrozenRows(1);
    rec.getRange(1, 1, 1, RECORD_HEADERS.length).setFontWeight("bold");
  }

  let wk = ss.getSheetByName(SHEET_WORKERS) || ss.insertSheet(SHEET_WORKERS);
  if (wk.getLastRow() === 0) {
    wk.appendRow(["ทีม", "จังหวัด", "ชื่อ-นามสกุล"]);
    wk.setFrozenRows(1);
    wk.getRange(1, 1, 1, 3).setFontWeight("bold");
  }

  if (!props.getProperty("FOLDER_ID")) {
    const folder = DriveApp.createFolder(FOLDER_NAME);
    props.setProperty("FOLDER_ID", folder.getId());
  }

  if (!props.getProperty("ADMIN_KEY")) {
    props.setProperty("ADMIN_KEY", "k" + Utilities.getUuid().slice(0, 8));
  }
  let st = ss.getSheetByName(SHEET_SETTINGS) || ss.insertSheet(SHEET_SETTINGS);
  st.clear();
  st.getRange("B1").setNumberFormat("@"); // เก็บรหัสเป็นข้อความ ไม่ให้ชีตแปลงเป็นตัวเลข
  st.getRange(1, 1, 3, 2).setValues([
    ["รหัสหลังบ้าน", props.getProperty("ADMIN_KEY")],
    ["โฟลเดอร์รูป", "https://drive.google.com/drive/folders/" + props.getProperty("FOLDER_ID")],
    ["หมายเหตุ", "ใช้รหัสหลังบ้านนี้เข้าหน้า หลังบ้าน ในแอป ถ้าอยากเปลี่ยนรหัส ให้แก้ช่อง B1 แล้วรันฟังก์ชัน saveAdminKey"]
  ]);
  st.getRange("A1:A3").setFontWeight("bold");

  const def = ss.getSheetByName("Sheet1") || ss.getSheetByName("ชีต1");
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);
}

/** เปลี่ยนรหัสหลังบ้านตามค่าในชีต ตั้งค่า ช่อง B1 */
function saveAdminKey() {
  const v = String(SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_SETTINGS).getRange("B1").getValue()).trim();
  if (v.length < 4) throw new Error("รหัสต้องยาวอย่างน้อย 4 ตัวอักษร");
  PropertiesService.getScriptProperties().setProperty("ADMIN_KEY", v);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    const action = (e.parameter.action || "").toString();
    if (action === "workers") return json_({ ok: true, teams: getTeams_() });
    if (action === "photo") return json_(getPhoto_(e.parameter.id));
    if (action === "records") {
      if (REQUIRE_VIEW_KEY && !checkKey_(e.parameter.key)) return json_({ ok: false, error: "bad_key" });
      return json_({ ok: true, records: getRecords_() });
    }
    return json_({ ok: true, app: "cane-log" });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.action === "save") return json_(saveRecord_(body));
    return json_({ ok: false, error: "unknown_action" });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

// กันข้อความที่ขึ้นต้นด้วย = + - @ ไม่ให้กลายเป็นสูตรในชีต
function txt_(v, max) {
  const s = String(v == null ? "" : v).slice(0, max);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function checkKey_(k) {
  const key = PropertiesService.getScriptProperties().getProperty("ADMIN_KEY");
  return !!key && String(k || "") === key;
}

function getTeams_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_WORKERS);
  if (!sh || sh.getLastRow() < 2) return [];
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues();
  const order = [], map = {};
  rows.forEach(function (r) {
    const team = String(r[0] || "").trim(), prov = String(r[1] || "").trim(), name = String(r[2] || "").trim();
    if (!name) return;
    if (!map[team]) { map[team] = { team: team, province: prov, names: [] }; order.push(team); }
    if (!map[team].province && prov) map[team].province = prov;
    map[team].names.push(name);
  });
  return order.map(function (t) { return map[t]; });
}

/** ส่งไฟล์รูปให้แอป (สำหรับปุ่มดาวน์โหลด) เฉพาะรูปที่อยู่ในชีต บันทึกงาน เท่านั้น */
function getPhoto_(id) {
  id = String(id || "");
  if (!/^[\w-]{10,}$/.test(id)) return { ok: false, error: "bad_id" };
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_RECORDS);
  if (!sh || sh.getLastRow() < 2) return { ok: false, error: "not_found" };
  const found = sh.getRange(2, 12, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
  if (!found) return { ok: false, error: "not_found" };
  const blob = DriveApp.getFileById(id).getBlob();
  return { ok: true, mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

function getRecords_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_RECORDS);
  if (!sh || sh.getLastRow() < 2) return [];
  const n = Math.min(sh.getLastRow() - 1, 3000);
  const start = sh.getLastRow() - n + 1;
  const rows = sh.getRange(start, 1, n, RECORD_HEADERS.length).getValues();
  return rows.map(function (r) {
    return {
      id: String(r[0]), worker: String(r[3]), team: String(r[4]), task: String(r[5]),
      lat: r[6] === "" ? null : Number(r[6]), lng: r[7] === "" ? null : Number(r[7]), acc: r[8] === "" ? null : Number(r[8]),
      photoId: String(r[11]), takenAt: Number(r[12]), place: String(r[14] || ""), kind: ({ "เข้างาน": "in", "ระหว่างงาน": "work", "เลิกงาน": "out", "ทำ OT": "ot" })[String(r[15] || "")] || ""
    };
  }).filter(function (x) { return x.takenAt > 0; });
}

function saveRecord_(b) {
  if (!b.worker || typeof b.image !== "string" || b.image.indexOf("data:image/jpeg;base64,") !== 0) return { ok: false, error: "bad_request" };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_RECORDS);
    const id = String(b.id || Utilities.getUuid()).slice(0, 64);

    // กันบันทึกซ้ำ (เช่น ส่งซ้ำจากคิวออฟไลน์)
    if (sh.getLastRow() > 1) {
      const found = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
      if (found) return { ok: true, id: id, duplicate: true };
    }

    const takenAt = Number(b.takenAt) || Date.now();
    const d = new Date(takenAt);
    const bytes = Utilities.base64Decode(b.image.split(",")[1]);
    const fname = Utilities.formatDate(d, TZ, "yyyy-MM-dd_HHmmss") + "_" + String(b.worker).replace(/[\\/:*?"<>|]/g, "") + ".jpg";
    const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty("FOLDER_ID"));
    const file = folder.createFile(Utilities.newBlob(bytes, "image/jpeg", fname));
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    const lat = typeof b.lat === "number" ? b.lat : "", lng = typeof b.lng === "number" ? b.lng : "";
    sh.appendRow([
      id,
      Utilities.formatDate(d, TZ, "yyyy-MM-dd"),
      Utilities.formatDate(d, TZ, "HH:mm:ss"),
      txt_(b.worker, 100),
      txt_(b.team, 20),
      txt_(b.task, 500),
      lat, lng,
      typeof b.acc === "number" ? b.acc : "",
      lat !== "" ? "https://www.google.com/maps?q=" + lat + "," + lng : "",
      file.getUrl(),
      file.getId(),
      takenAt,
      Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH:mm:ss"),
      txt_(b.place, 200),
      ({ "in": "เข้างาน", "work": "ระหว่างงาน", "out": "เลิกงาน", "ot": "ทำ OT" })[b.kind] || ""
    ]);
    return { ok: true, id: id, photoId: file.getId() };
  } finally {
    lock.releaseLock();
  }
}
