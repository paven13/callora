// Run: node test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('apps-script/Code.gs', import.meta.url), 'utf8');
// A tiny stand-in for one Google Sheet. Like the real one, it drops the leading quote when read back.
const rows = [[]];
const written = [];
const write = (r, i) => { written.push(r); rows[i] = r.map((v) => (typeof v === 'string' ? v.replace(/^'/, '') : v)); };
const fakeSheet = {
  getRange: (r) => (r === 'I:I'
    ? { createTextFinder: (id) => ({ matchEntireCell: () => ({ findNext: () => {
      const i = rows.findIndex((x) => x[8] === id);
      return i < 0 ? null : { getRow: () => i };
    } }) }) }
    : { getValues: () => [[...rows[r]]], setValues: ([v]) => write(v, r) }),
  appendRow: (r) => write(r, rows.length),
};
const google = {
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'x' }) },
  SpreadsheetApp: { openById: () => ({ getSheets: () => [fakeSheet] }) },
};
const t = vm.runInNewContext(`${src}; ({ upsertRow, freeSlots, dayProblem, callbackTime, cleanPhone, safeCell, isDate })`, google);
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));
const now = { date: '2027-01-04', min: 14 * 60 }; // a Monday, 2 pm
const wed = '2027-01-06';
const at = (h, mins) => ({ start: h * 60, end: h * 60 + mins });

// Whole day: first slot at opening, last one ends exactly at closing.
same(t.freeSlots(wed, 60, [], now).slice(0, 1), ['10:00']);
same(t.freeSlots(wed, 60, [], now).slice(-1), ['19:00']);
// One stylist busy leaves the slot open. Two busy closes it, and long jobs that run into it.
assert(t.freeSlots(wed, 30, [at(17, 30)], now).includes('17:00'));
const both = [at(17, 30), at(17, 30)];
assert(!t.freeSlots(wed, 30, both, now).includes('17:00'));
assert(!t.freeSlots(wed, 60, both, now).includes('16:30'));
assert(t.freeSlots(wed, 60, both, now).includes('16:00'));
assert(t.freeSlots(wed, 60, both, now).includes('17:30'));
// Back-to-back bookings use one stylist, not two.
assert(t.freeSlots(wed, 60, [at(17, 30), at(17.5, 30)], now).includes('17:00'));
// Past times today, past dates, Tuesday, too far ahead, nonsense dates.
same(t.freeSlots(now.date, 30, [], now)[0], '14:30');
for (const d of ['2027-01-03', '2027-01-05', '2027-03-01', '2027-02-30', 'tomorrow']) {
  assert(t.dayProblem(d, now), d);
  same(t.freeSlots(d, 30, [], now), []);
}
// Callbacks: wished time, default, after closing on Monday skips closed Tuesday, a past wish is ignored.
same(t.callbackTime(wed, '11:00', now), { date: wed, time: '11:00' });
same(t.callbackTime('', '', now), { date: now.date, time: '14:30' });
same(t.callbackTime('', '', { ...now, min: 21 * 60 }), { date: wed, time: '10:00' });
same(t.callbackTime('2027-01-01', '11:00', now), { date: now.date, time: '14:30' });
// Phones and spreadsheet formulas.
for (const p of ['98765 43210', '+91 98765-43210', '09876543210']) same(t.cleanPhone(p), '9876543210');
for (const p of ['98765', '', null, '123456789012']) same(t.cleanPhone(p), null);
same(t.safeCell('=IMPORTXML("x")'), '\'=IMPORTXML("x")');
same(t.safeCell('Haircut'), 'Haircut');
// One row per call. Formulas stay text and the outcome survives when the call ends.
t.upsertRow('c1', { Name: '=1+1', Outcome: 'Booked', Details: 'Haircut' });
t.upsertRow('c1', { Outcome: 'Enquiry only', Seconds: 40, Transcript: '-x' });
assert.equal(rows.length, 2);
same(written[1].slice(1), ["'=1+1", '', 'Booked', 'Haircut', '', 40, "'-x", 'c1']);
console.log('All checks passed');
