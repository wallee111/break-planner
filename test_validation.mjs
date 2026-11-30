// Scheduler/validation regression tests.
// Run: node test_validation.mjs

import { generateSchedule, validateSchedule, getTotalWorkedMinutes } from './src/utils/scheduler.js';
import { INITIAL_RULES, INITIAL_COVERAGE_RULES } from './src/utils/initialData.js';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
    if (cond) { passed++; console.log(`  ✓ ${name}`); }
    else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

const team = [
    { id: 'alex', name: 'Alex', roles: ['Manager'], startTime: '10:00', endTime: '18:30' },
    { id: 'sam', name: 'Sam', roles: ['Product Guide'], startTime: '11:00', endTime: '19:30' },
    { id: 'will', name: 'Will', roles: ['Product Guide'], startTime: '14:00', endTime: '19:00' }
];

const byKind = (warnings, kind) => warnings.filter(w => w.kind === kind);
const fmt = (ws) => ws.map(w => `${w.time} ${w.message}`).join(' | ');

console.log('\n— generator honours coverage rules —');
const blind = generateSchedule(team, INITIAL_RULES);
const aware = generateSchedule(team, INITIAL_RULES, INITIAL_COVERAGE_RULES);
const blindWarnings = validateSchedule(blind, team, INITIAL_COVERAGE_RULES);
const awareWarnings = validateSchedule(aware, team, INITIAL_COVERAGE_RULES);
console.log(`  (blind: ${blindWarnings.length} warnings, coverage-aware: ${awareWarnings.length})`);
check('coverage-aware generation causes no more break conflicts than blind generation',
    byKind(awareWarnings, 'break').length <= byKind(blindWarnings, 'break').length,
    `aware=${byKind(awareWarnings, 'break').length} blind=${byKind(blindWarnings, 'break').length}`);

console.log('\n— warnings are classified —');
check('every warning has a kind', awareWarnings.every(w => w.kind === 'staffing' || w.kind === 'break'),
    JSON.stringify(awareWarnings.slice(0, 2)));
const staffing = byKind(awareWarnings, 'staffing');
check('10:00–10:45 flagged as a staffing gap (only Alex scheduled)',
    ['10:00', '10:15', '10:30', '10:45'].every(t => staffing.some(w => w.time === t && w.message.includes('[Any]'))),
    fmt(staffing));
check('staffing gaps are not reported as break conflicts',
    !byKind(awareWarnings, 'break').some(w => ['10:00', '10:15', '10:30', '10:45'].includes(w.time) && w.message.includes('[Any]')));
check('18:30–19:15 with no manager scheduled is a staffing gap',
    staffing.some(w => w.time === '18:30' && w.message.includes('[Manager]')), fmt(staffing));

console.log('\n— a fully covered day validates clean —');
const fullTeam = [
    { id: 'm1', name: 'M1', roles: ['Manager'], startTime: '09:00', endTime: '17:00' },
    { id: 'm2', name: 'M2', roles: ['Manager'], startTime: '09:00', endTime: '17:00' },
    { id: 'g1', name: 'G1', roles: ['Product Guide'], startTime: '09:00', endTime: '17:00' },
    { id: 'g2', name: 'G2', roles: ['Product Guide'], startTime: '09:00', endTime: '17:00' }
];
const fullSched = generateSchedule(fullTeam, INITIAL_RULES, INITIAL_COVERAGE_RULES);
const fullWarnings = validateSchedule(fullSched, fullTeam, INITIAL_COVERAGE_RULES);
check('two managers + two guides → zero warnings', fullWarnings.length === 0, fmt(fullWarnings));

console.log('\n— modern multi-role coverage rules (roles[] + operator) —');
const modernRules = [
    { type: 'min_staff', roles: ['Floor Lead'], operator: 'OR', count: 1 },
    { type: 'min_staff', roles: ['Product Guide', 'Floor Lead'], operator: 'OR', count: 2 }
];
const modernTeam = [
    { id: 'fl1', name: 'FL1', roles: ['Floor Lead'], startTime: '09:00', endTime: '17:00' },
    { id: 'fl2', name: 'FL2', roles: ['Floor Lead'], startTime: '09:00', endTime: '17:00' },
    { id: 'pg1', name: 'PG1', roles: ['Product Guide'], startTime: '09:00', endTime: '17:00' },
    { id: 'pg2', name: 'PG2', roles: ['Product Guide'], startTime: '09:00', endTime: '17:00' }
];
const modernSched = generateSchedule(modernTeam, INITIAL_RULES, modernRules);
const modernWarnings = validateSchedule(modernSched, modernTeam, modernRules);
check('generator honours modern roles[] rules with zero conflicts', modernWarnings.length === 0, fmt(modernWarnings));

console.log('\n— multi-segment shifts (role switches & off-duty gaps) —');
const segmentedTeam = [
    {
        id: 't1',
        name: 'Tamera',
        roles: ['Admin', 'Floor Lead'],
        startTime: '09:00',
        endTime: '17:30',
        segments: [
            { startTime: '09:00', endTime: '13:00', role: 'Admin' },
            { startTime: '13:00', endTime: '17:00', role: 'Floor Lead' },
            { startTime: '17:00', endTime: '17:30', role: 'Admin' }
        ]
    },
    {
        id: 'c1',
        name: 'Criso',
        roles: ['Initiatives', 'Product Guide', 'Floor Lead'],
        startTime: '08:30',
        endTime: '19:30',
        segments: [
            { startTime: '08:30', endTime: '09:30', role: 'Initiatives' },
            { startTime: '12:00', endTime: '16:00', role: 'Product Guide' },
            { startTime: '16:00', endTime: '19:30', role: 'Floor Lead' }
        ]
    }
];
check('contiguous multi-segment worked minutes = 8.5h (510m)', getTotalWorkedMinutes(segmentedTeam[0]) === 510);
check('split shift excludes off-duty gap (1h + 7.5h = 510m, not 11h)', getTotalWorkedMinutes(segmentedTeam[1]) === 510);

const segSched = generateSchedule(segmentedTeam, INITIAL_RULES, [
    { type: 'min_staff', roles: ['Floor Lead'], operator: 'OR', count: 1 }
]);
const tameraBreaks = segSched.find(s => s.employeeId === 't1')?.breaks || [];
const crisoBreaks = segSched.find(s => s.employeeId === 'c1')?.breaks || [];
check('Tamera gets full 8.5h break entitlement (3 breaks, not per-segment)', tameraBreaks.length === 3, `got ${tameraBreaks.length}`);
check('Criso gets full 8.5h break entitlement (3 breaks)', crisoBreaks.length === 3, `got ${crisoBreaks.length}`);
check('Criso breaks never placed in 09:30–12:00 off-duty gap',
    crisoBreaks.every(b => {
        const mins = b.startTime.getHours() * 60 + b.startTime.getMinutes();
        const endMins = b.endTime.getHours() * 60 + b.endTime.getMinutes();
        return (mins >= 8 * 60 + 30 && endMins <= 9 * 60 + 30) || (mins >= 12 * 60 && endMins <= 19 * 60 + 30);
    }),
    JSON.stringify(crisoBreaks.map(b => `${b.startTime.getHours()}:${b.startTime.getMinutes()}`)));

const segWarnings = validateSchedule(segSched, segmentedTeam, [
    { type: 'min_staff', roles: ['Floor Lead'], operator: 'OR', count: 1 }
]);
check('Admin segment (09:00–13:00) does NOT count as Floor Lead coverage',
    segWarnings.some(w => w.time === '10:00' && w.kind === 'staffing' && w.message.includes('[Floor Lead]')),
    fmt(segWarnings.slice(0, 5)));

console.log('\n— validation counts string break times (merged / restored breaks) —');
const pair = [
    { id: 'm', name: 'M', roles: ['Manager'], startTime: '09:00', endTime: '17:00' },
    { id: 'g', name: 'G', roles: ['Product Guide'], startTime: '09:00', endTime: '17:00' }
];
const stringBreaks = [
    { employeeId: 'm', breaks: [] },
    { employeeId: 'g', breaks: [{ id: 'x', type: 'merged', startTime: '12:00', endTime: '12:30', duration: 30 }] }
];
let threw = null;
let stringWarnings = [];
try { stringWarnings = validateSchedule(stringBreaks, pair, INITIAL_COVERAGE_RULES); } catch (e) { threw = e.message; }
check('no crash on HH:mm string break times', threw === null, threw);
check('string-time break is counted as off the floor (12:00 and 12:15 flagged)',
    ['12:00', '12:15'].every(t => stringWarnings.some(w => w.time === t && w.kind === 'break')),
    fmt(stringWarnings));
check('break boundary is exclusive (12:30 not flagged)', !stringWarnings.some(w => w.time === '12:30'), fmt(stringWarnings));

console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
