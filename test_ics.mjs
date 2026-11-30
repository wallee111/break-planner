// ICS parser + When I Work global store sync tests.
// Run: node test_ics.mjs
// Optional live check against a real feed (link is NEVER stored in the repo):
//   WIW_FEED_URL='<calendar link>' node test_ics.mjs

import {
  parseIcs,
  parseShiftSummary,
  extractRoleFromSummary,
  parseIcsDateTime,
  unfoldIcsLines,
  unescapeIcsText
} from './src/utils/ics.js';
import {
  normalizeFeedUrl,
  extractFeedToken,
  extractCalendarPath,
  groupStoreShiftsForDate,
  discoverFromEvents,
  assertIcsBody
} from './src/services/wheniworkSync.js';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

const pad = (n) => String(n).padStart(2, '0');
const localKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localHHmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

const sampleFeed = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'METHOD:PUBLISH',
  'X-WR-CALNAME:Test Store Global Schedule',
  'X-WR-TIMEZONE:America/New_York',
  'BEGIN:VEVENT',
  'UID:111@wheniwork.com',
  'DTSTART:20261108T140000Z',
  'DTEND:20261108T180000Z',
  'SUMMARY:Jane Doe (Shift as Floor Lead at Test Store)',
  'LOCATION:Test Store\\n339 Queen St W',
  'DESCRIPTION:Managers Weekly TB',
  'BEGIN:VALARM',
  'TRIGGER:-PT120M',
  'ACTION:DISPLAY',
  'DESCRIPTION:You have a shift coming up in 2 hour(s).',
  'END:VALARM',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:222@wheniwork.com',
  'DTSTART:20261110T230000Z',
  'DTEND:20261111T020000Z',
  'SUMMARY:Shift as Lead\\, Senior at Test Store',
  'DESCRIPTION:This description is folded',
  '  across two lines',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n') + '\r\n';

console.log('\n— parseIcs —');
const { calendarName, events } = parseIcs(sampleFeed);
check('calendar name parsed', calendarName === 'Test Store Global Schedule', calendarName);
check('two events parsed', events.length === 2, `got ${events.length}`);

const [ev1, ev2] = events;
check('first event start is UTC-correct',
  ev1.start instanceof Date && ev1.start.getTime() === Date.UTC(2026, 10, 8, 14, 0, 0),
  String(ev1.start));
check('first event end parsed', ev1.end.getTime() === Date.UTC(2026, 10, 8, 18, 0, 0));
check('location unescaped (\\n → newline)', ev1.location.includes('\n'), JSON.stringify(ev1.location));
check('VALARM description does not overwrite VEVENT description',
  ev1.description === 'Managers Weekly TB', JSON.stringify(ev1.description));
check('second event (overnight) parsed', ev2.start.getTime() === Date.UTC(2026, 10, 10, 23, 0, 0));

console.log('\n— line unfolding & text unescaping —');
const unfolded = unfoldIcsLines('BEGIN:X\r\nVALUE:hello\r\n  world\r\nEND:X');
check('continuation line merged', unfolded[1] === 'VALUE:hello world', JSON.stringify(unfolded[1]));
check('escaped comma unescaped', unescapeIcsText('a\\, b') === 'a, b');
check('escaped backslash unescaped', unescapeIcsText('a\\\\b') === 'a\\b');
check('escaped newline unescaped', unescapeIcsText('a\\nb') === 'a\nb');
check('folded DESCRIPTION joined',
  ev2.description === 'This description is folded across two lines',
  JSON.stringify(ev2.description));

console.log('\n— date parsing forms —');
check('UTC form', parseIcsDateTime('20261108T123000Z')?.getTime() === Date.UTC(2026, 10, 8, 12, 30, 0));
check('floating form (local midnight)', parseIcsDateTime('20261108T000000')?.getTime() === new Date(2026, 10, 8, 0, 0, 0).getTime());
check('all-day form', parseIcsDateTime('20261108')?.getFullYear() === 2026);
check('garbage returns null', parseIcsDateTime('not-a-date') === null);

console.log('\n— summary & role parsing —');
const globalParsed = parseShiftSummary('Jane Doe (Shift as Floor Lead at Test Store)');
check('global summary extracts employee name', globalParsed.employeeName === 'Jane Doe', JSON.stringify(globalParsed));
check('global summary extracts role', globalParsed.role === 'Floor Lead', JSON.stringify(globalParsed));
check('global summary extracts location', globalParsed.location === 'Test Store', JSON.stringify(globalParsed));
check('dash variant extracts name & role', (() => {
  const p = parseShiftSummary('John Smith - Shift as Product Guide at Test Store');
  return p.employeeName === 'John Smith' && p.role === 'Product Guide';
})());
check('personal summary extracts role', extractRoleFromSummary('Shift as Product Operations at Test Store') === 'Product Operations');
check('escaped comma role', extractRoleFromSummary('Shift as Lead, Senior at Test Store') === 'Lead, Senior');
check('non-shift summary → null', extractRoleFromSummary('Q4 Staff Meeting') === null);

console.log('\n— sync URL & calendar path helpers —');
const scheme = ['webcal', '//'].join(':');
const host = ['app', 'wheniwork', 'com'].join('.');
const fakeToken = 'f'.repeat(40);
const fakeGlobalUrl = `${scheme}${host}/calendar/${fakeToken}/153301/global.ics`;
const fakeSingleUrl = `https://${host}/calendar/${fakeToken}.ics`;

check('webcal scheme normalized to https',
  normalizeFeedUrl(fakeGlobalUrl) === `https://${host}/calendar/${fakeToken}/153301/global.ics`,
  normalizeFeedUrl(fakeGlobalUrl));
check('global calendar path preserves /<id>/global.ics',
  extractCalendarPath(fakeGlobalUrl) === `${fakeToken}/153301/global.ics`,
  extractCalendarPath(fakeGlobalUrl));
check('single-token calendar path returns <token>.ics',
  extractCalendarPath(fakeSingleUrl) === `${fakeToken}.ics`,
  extractCalendarPath(fakeSingleUrl));
check('token extracted from global url', extractFeedToken(fakeGlobalUrl) === fakeToken);
check('empty url handled', normalizeFeedUrl('') === '' && extractCalendarPath('no token here') === null);

console.log('\n— global store feed grouping (multi-segment shifts & auto-discovery) —');
const globalFeed = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  // Jane works 3 back-to-back segments on Nov 8
  'BEGIN:VEVENT',
  'UID:1@x',
  'DTSTART:20261108T140000Z',
  'DTEND:20261108T180000Z',
  'SUMMARY:Jane Doe (Shift as Admin at Test Store)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:2@x',
  'DTSTART:20261108T180000Z',
  'DTEND:20261108T220000Z',
  'SUMMARY:Jane Doe (Shift as Floor Lead at Test Store)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:3@x',
  'DTSTART:20261108T220000Z',
  'DTEND:20261108T223000Z',
  'SUMMARY:Jane Doe (Shift as Admin at Test Store)',
  'DESCRIPTION:Day log(s)',
  'END:VEVENT',
  // John works one segment on Nov 8
  'BEGIN:VEVENT',
  'UID:4@x',
  'DTSTART:20261108T150000Z',
  'DTEND:20261108T230000Z',
  'SUMMARY:John Smith (Shift as Product Guide at Test Store)',
  'END:VEVENT',
  // Unmatched open shift
  'BEGIN:VEVENT',
  'UID:5@x',
  'DTSTART:20261108T160000Z',
  'DTEND:20261108T200000Z',
  'SUMMARY:Shift as Product Guide at Test Store',
  'END:VEVENT',
  // Another person on a different day (should still be discovered for roster/roles)
  'BEGIN:VEVENT',
  'UID:6@x',
  'DTSTART:20261109T140000Z',
  'DTEND:20261109T220000Z',
  'SUMMARY:Sam Lee (Shift as Product Operations at Test Store)',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

const gEvents = parseIcs(globalFeed).events;
const targetDate = localKey(new Date(Date.UTC(2026, 10, 8, 14, 0)));
const { shifts, unmatched } = groupStoreShiftsForDate(gEvents, targetDate);

check('two unique employees grouped for target date', shifts.length === 2, `got ${shifts.length}`);
check('one unmatched open shift counted', unmatched === 1, `got ${unmatched}`);
const jane = shifts.find(s => s.name === 'Jane Doe');
check('Jane combined into 3 ordered segments', jane?.segments?.length === 3, JSON.stringify(jane));
check('Jane outer start/end spans all segments',
  jane?.startTime === localHHmm(new Date(Date.UTC(2026, 10, 8, 14, 0))) &&
  jane?.endTime === localHHmm(new Date(Date.UTC(2026, 10, 8, 22, 30))),
  `${jane?.startTime}-${jane?.endTime}`);
check('Jane unique roles collected',
  JSON.stringify(jane?.roles) === JSON.stringify(['Admin', 'Floor Lead']),
  JSON.stringify(jane?.roles));
check('Jane last segment keeps note', jane?.segments[2]?.note === 'Day log(s)', JSON.stringify(jane?.segments[2]));

const discovered = discoverFromEvents(gEvents);
check('discovers all 3 employees across entire feed', discovered.employees.length === 3, JSON.stringify(discovered.employees));
check('Jane defaultRole is most frequent role (Admin)',
  discovered.employees.find(e => e.name === 'Jane Doe')?.defaultRole === 'Admin',
  JSON.stringify(discovered.employees));
check('discovers all 4 unique roles across entire feed',
  JSON.stringify(discovered.roles) === JSON.stringify(['Admin', 'Floor Lead', 'Product Guide', 'Product Operations']),
  JSON.stringify(discovered.roles));

console.log('\n— empty openshifts feed —');
const emptyFeed = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'X-WR-CALNAME:Test Schedule',
  'BEGIN:VEVENT',
  'UID:333@wheniwork.com',
  'DTSTART:20261108T120000Z',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');
check('event without DTEND dropped', parseIcs(emptyFeed).events.length === 0);

console.log('\n— bad / revoked links are errors, not empty calendars —');
let badErr = null;
try { assertIcsBody('That calendar does not exist.'); } catch (e) { badErr = e.message; }
check('"That calendar does not exist." body throws', badErr && /not found or revoked/.test(badErr), badErr);
let emptyErr = null;
try { assertIcsBody(''); } catch (e) { emptyErr = e.message; }
check('empty body throws', !!emptyErr, emptyErr);
check('real (even event-less) calendar passes', assertIcsBody('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR') !== undefined);
check('leading whitespace tolerated', !!assertIcsBody('\r\n  BEGIN:VCALENDAR\r\nEND:VCALENDAR'));

const liveUrl = process.env.WIW_FEED_URL;
if (liveUrl) {
  console.log('\n— LIVE global feed check —');
  const { calendarName: name, events: liveEvents } = parseIcs(await (await fetch(normalizeFeedUrl(liveUrl))).text());
  const disc = discoverFromEvents(liveEvents);
  console.log(`  feed: ${name} (${liveEvents.length} events, ${disc.employees.length} employees, ${disc.roles.length} roles)`);
  check('live feed parsed with events', liveEvents.length > 0, `${liveEvents.length} events`);
  check('live feed discovered employees & roles', disc.employees.length > 0 && disc.roles.length > 0);
}

console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
