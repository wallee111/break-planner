// Chronological break queue & vertical progress bar tests.
// Run: node test_break_list.mjs

import { buildChronologicalBreaks, computeBreakProgress, formatCountdown } from './src/utils/breakList.js';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
    if (cond) { passed++; console.log(`  ✓ ${name}`); }
    else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

const mkDate = (h, m) => new Date(2026, 10, 30, h, m, 0, 0);
const TODAY = '2026-11-30';

const employees = [
    { id: 'e1', name: 'Alex', startTime: '09:00', endTime: '17:00', avatarColor: '#34d399' },
    { id: 'e2', name: 'Sam', startTime: '10:00', endTime: '18:00', avatarColor: '#818cf8' }
];

const schedule = [
    {
        employeeId: 'e2',
        breaks: [
            { id: 'b3', type: 'meal', duration: 30, startTime: mkDate(14, 0), endTime: mkDate(14, 30) },
            { id: 'b1', type: 'paid', duration: 15, startTime: mkDate(11, 0), endTime: mkDate(11, 15) }
        ]
    },
    {
        employeeId: 'e1',
        breaks: [
            { id: 'b2', type: 'meal', duration: 30, startTime: mkDate(12, 0), endTime: mkDate(12, 30) }
        ]
    }
];

console.log('\n— chronological ordering & live statuses —');
const at1215 = mkDate(12, 15);
const items = buildChronologicalBreaks(schedule, employees, at1215, TODAY, TODAY);
check('sorted chronologically across employees', items.map(i => i.id).join(',') === 'b1,b2,b3', items.map(i => i.id).join(','));
check('start/end labels formatted as HH:mm', items[0].startLabel === '11:00' && items[0].endLabel === '11:15');
check('11:00–11:15 is done at 12:15', items[0].status === 'done');
check('12:00–12:30 is active at 12:15', items[1].status === 'active');
check('14:00–14:30 is upcoming at 12:15', items[2].status === 'upcoming');

console.log('\n— progress bar math —');
// 3 items: dot centers at 1/6 (0.1667), 3/6 (0.5), 5/6 (0.8333)
const midBeforeFirst = computeBreakProgress(
    buildChronologicalBreaks(schedule, employees, mkDate(10, 0), TODAY, TODAY),
    employees, mkDate(10, 0), TODAY, TODAY
);
// Earliest shift is 09:00, first break is 11:00 → 10:00 is halfway to dot 0 (1/6 * 0.5 = 1/12)
check('before first break progresses smoothly toward dot 0',
    Math.abs(midBeforeFirst.progress - (1 / 12)) < 0.005, String(midBeforeFirst.progress));
check('before first break: nextIndex is 0, countdown 60m',
    midBeforeFirst.nextIndex === 0 && midBeforeFirst.minutesUntilNext === 60);

const at1300 = mkDate(13, 0);
const between12And14 = computeBreakProgress(
    buildChronologicalBreaks(schedule, employees, at1300, TODAY, TODAY),
    employees, at1300, TODAY, TODAY
);
// Halfway between 12:00 (dot 1 = 0.5) and 14:00 (dot 2 = 5/6) → (0.5 + 5/6) / 2 = 2/3
check('halfway between 12:00 and 14:00 sits halfway between dot 1 and dot 2',
    Math.abs(between12And14.progress - (2 / 3)) < 0.005, String(between12And14.progress));
check('2 completed, nextIndex = 2, minutesUntilNext = 60',
    between12And14.completedCount === 2 && between12And14.nextIndex === 2 && between12And14.minutesUntilNext === 60);

const afterAll = computeBreakProgress(
    buildChronologicalBreaks(schedule, employees, mkDate(15, 0), TODAY, TODAY),
    employees, mkDate(15, 0), TODAY, TODAY
);
check('after final break ends → progress = 1.0, nextIndex = -1',
    afterAll.progress === 1 && afterAll.nextIndex === -1 && afterAll.completedCount === 3);

console.log('\n— past & future dates —');
const pastItems = buildChronologicalBreaks(schedule, employees, at1215, '2026-11-29', TODAY);
const pastProg = computeBreakProgress(pastItems, employees, at1215, '2026-11-29', TODAY);
check('past date marks all done and progress = 1', pastItems.every(i => i.status === 'done') && pastProg.progress === 1);

const futureItems = buildChronologicalBreaks(schedule, employees, at1215, '2026-12-01', TODAY);
const futureProg = computeBreakProgress(futureItems, employees, at1215, '2026-12-01', TODAY);
check('future date marks all planned and progress = 0', futureItems.every(i => i.status === 'planned') && futureProg.progress === 0);

console.log('\n— countdown formatting —');
check('minutes only', formatCountdown(12) === 'in 12m');
check('exact hour', formatCountdown(60) === 'in 1h');
check('hours + minutes', formatCountdown(75) === 'in 1h 15m');
check('zero → now', formatCountdown(0) === 'now');

console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
