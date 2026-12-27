// The salon. Edit here, then in Apps Script: Deploy > Manage deployments > Edit > New version.
const SALON = {
  name: 'Malar Salon',
  tamilName: 'மலர் சலூன்',
  address: '12 Gandhi Road, Kanchipuram, near the bus stand',
  open: '10:00',
  close: '20:00',
  closedWeekday: 2, // 0 = Sunday, 2 = Tuesday
  stylists: 2,
  bookAheadDays: 30,
  services: [
    { name: 'Haircut', minutes: 30, price: 200 },
    { name: 'Beard trim', minutes: 30, price: 100 },
    { name: 'Haircut and beard', minutes: 60, price: 280 },
    { name: 'Hair colour', minutes: 90, price: 900 },
    { name: 'Facial', minutes: 60, price: 700 },
    { name: 'Hair spa', minutes: 60, price: 800 },
  ],
};
const STEP = 30; // minutes between offered start times
const HEADERS = ['Call time', 'Name', 'Phone', 'Outcome', 'Details', 'Appointment', 'Seconds', 'Transcript', 'Call ID'];

// ---------- Pure logic (tested by test.mjs) ----------

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const toTime = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay();
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')) && addDays(d, 0) === d;
const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

function cleanPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '').replace(/^(0091|91|0)(?=\d{10}$)/, '');
  return /^\d{10}$/.test(digits) ? digits : null;
}

// Why no booking is possible on this date at all, or null.
function dayProblem(date, now) {
  if (!isDate(date)) return 'The date is not valid. Use YYYY-MM-DD.';
  if (date < now.date) return 'That date is in the past.';
  if (date > addDays(now.date, SALON.bookAheadDays)) return `Bookings open only ${SALON.bookAheadDays} days ahead.`;
  if (weekday(date) === SALON.closedWeekday) return 'The salon is closed on that day.';
  return null;
}

// busy: [{ start, end }] in minutes of the day, one entry per occupied stylist.
function freeSlots(date, minutes, busy, now) {
  if (dayProblem(date, now)) return [];
  const slots = [];
  for (let s = toMin(SALON.open); s + minutes <= toMin(SALON.close); s += STEP) {
    if (date === now.date && s <= now.min) continue;
    // Occupancy only rises where a booking starts, so checking those points is enough.
    const points = [s, ...busy.map((b) => b.start).filter((p) => p > s && p < s + minutes)];
    const full = points.some((p) => busy.filter((b) => b.start <= p && b.end > p).length >= SALON.stylists);
    if (!full) slots.push(toTime(s));
  }
  return slots;
}

// The caller's wished time if it is still ahead, otherwise 30 minutes from now, moved into opening hours.
function callbackTime(date, time, now) {
  if (isDate(date) && isTime(time) && (date > now.date || (date === now.date && toMin(time) > now.min))) return { date, time };
  let d = now.date;
  let m = Math.max(Math.ceil((now.min + 30) / 5) * 5, toMin(SALON.open));
  if (m >= toMin(SALON.close)) { d = addDays(d, 1); m = toMin(SALON.open); }
  while (weekday(d) === SALON.closedWeekday) { d = addDays(d, 1); m = toMin(SALON.open); }
  return { date: d, time: toTime(m) };
}

// Callers control this text, so stop Sheets from running it as a formula.
const safeCell = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? "'" + v : v);
const clip = (v, n) => String(v || '').trim().slice(0, n);

// ---------- Google side ----------

const props = () => PropertiesService.getScriptProperties();
const at = (date, time) => new Date(`${date}T${time}:00+05:30`);
const stamp = (d, f) => Utilities.formatDate(d, 'Asia/Kolkata', f);
const nowIST = () => { const d = new Date(); return { date: stamp(d, 'yyyy-MM-dd'), min: toMin(stamp(d, 'HH:mm')) }; };
const calendar = () => CalendarApp.getCalendarById(props().getProperty('CALENDAR'));
const sheet = () => SpreadsheetApp.openById(props().getProperty('SHEET')).getSheets()[0];

// Run once from the editor. Safe to run again: it keeps what exists.
function setup() {
  const p = props();
  if (!p.getProperty('CALENDAR')) {
    p.setProperty('CALENDAR', CalendarApp.createCalendar('Salon Demo', { timeZone: 'Asia/Kolkata' }).getId());
  }
  if (!p.getProperty('SHEET')) {
    const book = SpreadsheetApp.create('Salon Demo - Calls');
    const s = book.getSheets()[0];
    s.appendRow(HEADERS);
    s.setFrozenRows(1);
    s.getRange('A1:I1').setFontWeight('bold');
    p.setProperty('SHEET', book.getId());
  }
  console.log('Sheet: ' + SpreadsheetApp.openById(p.getProperty('SHEET')).getUrl());
  console.log('Emails left today: ' + MailApp.getRemainingDailyQuota());
}

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    out = authorised(req.key) ? handle(req) : { ok: false, error: 'Wrong key' };
  } catch (err) {
    console.error(err.stack || err);
    out = { ok: false, system: true, error: 'System error' };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// The first caller's key becomes the key, so nobody has to copy a secret by hand.
// Call it right after deploying. To reset, delete the KEY script property.
function authorised(key) {
  if (typeof key !== 'string' || key.length < 32) return false;
  const saved = props().getProperty('KEY');
  if (!saved) props().setProperty('KEY', key);
  return !saved || saved === key;
}

function handle(req) {
  if (req.action === 'info') {
    return { ok: true, salon: SALON, sheet: SpreadsheetApp.openById(props().getProperty('SHEET')).getUrl() };
  }
  if (req.action === 'day') return day(req);
  if (req.action === 'check') return check(req);

  const writers = { book, message, log };
  if (!Object.prototype.hasOwnProperty.call(writers, req.action)) return { ok: false, error: 'Unknown action' };
  if (!req.callId) return { ok: false, error: 'Missing call ID' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000); // one writer at a time, or two callers could take the same slot
  try {
    // A retried request gets its first answer back instead of a second booking.
    const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(req), Utilities.Charset.UTF_8);
    const cache = CacheService.getScriptCache();
    const cacheKey = Utilities.base64Encode(digest);
    const seen = cache.get(cacheKey);
    if (seen) return JSON.parse(seen);
    const out = writers[req.action](req);
    if (out.ok) cache.put(cacheKey, JSON.stringify(out), 900);
    return out;
  } finally {
    lock.releaseLock();
  }
}

function eventsOn(date) {
  const start = at(date, '00:00');
  const min = (d) => Math.round((d - start) / 60000);
  return calendar().getEvents(start, at(addDays(date, 1), '00:00')).map((ev) => ({
    start: ev.isAllDayEvent() ? 0 : min(ev.getStartTime()),
    end: ev.isAllDayEvent() ? 1440 : min(ev.getEndTime()),
    allDay: ev.isAllDayEvent(),
    callback: ev.getTag('type') === 'callback',
    title: ev.getTitle(),
  }));
}

// An all-day event in the calendar means a holiday, so it fills every stylist.
const busyOn = (date) => eventsOn(date).filter((ev) => !ev.callback)
  .flatMap((ev) => Array(ev.allDay ? SALON.stylists : 1).fill(ev));

function day(req) {
  if (!isDate(req.date)) return { ok: false, error: 'The date is not valid.' };
  return { ok: true, date: req.date, closed: weekday(req.date) === SALON.closedWeekday, events: eventsOn(req.date) };
}

function check(req) {
  const service = SALON.services.find((s) => s.name === req.service);
  if (!service) return { ok: false, error: 'Unknown service', services: SALON.services.map((s) => s.name) };
  const now = nowIST();
  const problem = dayProblem(req.date, now);
  if (problem) return { ok: false, error: problem };
  const free = freeSlots(req.date, service.minutes, busyOn(req.date), now);
  return free.length ? { ok: true, date: req.date, weekday: stamp(at(req.date, '12:00'), 'EEEE'), free } : { ok: false, error: 'No free slots that day.' };
}

function book(req) {
  const name = clip(req.name, 80);
  const phone = cleanPhone(req.phone);
  if (!name) return { ok: false, error: 'Ask for the caller\'s name.' };
  if (!phone) return { ok: false, error: 'The phone number must have 10 digits. Ask again.' };
  const slots = check(req);
  if (!slots.ok) return slots;
  if (!slots.free.includes(req.time)) return { ok: false, error: 'That time is not free.', free: slots.free };

  const service = SALON.services.find((s) => s.name === req.service);
  const start = at(req.date, req.time);
  const when = stamp(start, 'EEE d MMM, h:mm a');
  calendar().createEvent(`${service.name}: ${name}`, start, new Date(start.getTime() + service.minutes * 60000), {
    description: `Phone: ${phone}\nPrice: Rs ${service.price}\nBooked by the AI receptionist`,
  });
  record(req.callId, { Name: name, Phone: phone, Outcome: 'Booked', Details: service.name, Appointment: when },
    `New booking: ${service.name}, ${when}`, `${name}\n${phone}\n${service.name}, Rs ${service.price}\n${when}`);
  return { ok: true, booked: { name, phone, service: service.name, date: req.date, time: req.time, price: service.price } };
}

function message(req) {
  const name = clip(req.name, 80) || 'Unknown caller';
  const phone = cleanPhone(req.phone);
  const reason = clip(req.reason, 500);
  if (!phone) return { ok: false, error: 'The phone number must have 10 digits. Ask again.' };
  if (!reason) return { ok: false, error: 'Ask what the call is about.' };
  const cb = callbackTime(req.date, req.time, nowIST());
  const start = at(cb.date, cb.time);
  const when = stamp(start, 'EEE d MMM, h:mm a');
  const ev = calendar().createEvent(`Call back: ${name}`, start, new Date(start.getTime() + 15 * 60000), {
    description: `Phone: ${phone}\n${reason}`,
  });
  ev.setTag('type', 'callback');
  ev.addPopupReminder(10);
  record(req.callId, { Name: name, Phone: phone, Outcome: 'Call back', Details: reason, Appointment: when },
    `Call back ${name}, ${when}`, `${name}\n${phone}\n${reason}\nCall back: ${when}`);
  return { ok: true, callback: { name, phone, reason, date: cb.date, time: cb.time } };
}

function log(req) {
  upsertRow(req.callId, {
    Outcome: req.callerSpoke ? 'Enquiry only' : 'Hung up',
    Seconds: Math.max(0, Math.round(Number(req.seconds) || 0)),
    Transcript: clip(req.transcript, 45000),
  });
  return { ok: true };
}

// The calendar event is already saved here, so a Sheet or email failure must not tell the caller it failed.
function record(callId, fields, subject, body) {
  try { upsertRow(callId, fields); } catch (err) { console.error('Sheet: ' + err); }
  try {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), `[${SALON.name}] ${subject}`, body);
  } catch (err) { console.error('Email: ' + err); }
}

// One row per call. A second booking in the same call is added to the same row.
function upsertRow(callId, fields) {
  const s = sheet();
  const hit = s.getRange('I:I').createTextFinder(callId).matchEntireCell(true).findNext();
  const range = hit && s.getRange(hit.getRow(), 1, 1, HEADERS.length);
  const row = range ? range.getValues()[0] : HEADERS.map((h) => (h === 'Call time' ? new Date() : h === 'Call ID' ? callId : ''));
  HEADERS.forEach((h, i) => {
    if (!(h in fields)) return;
    if (h === 'Outcome' && 'Seconds' in fields && row[i]) return; // the end-of-call log never replaces a real outcome
    const add = ['Details', 'Appointment'].includes(h) && row[i];
    row[i] = add ? `${row[i]}; ${fields[h]}` : fields[h];
  });
  // Protect the whole row: reading a cell drops its leading quote, so old text would turn back into a formula.
  const safe = row.map(safeCell);
  if (range) range.setValues([safe]); else s.appendRow(safe);
}
