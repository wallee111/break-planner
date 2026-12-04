// Break adjacency & drag-merge tests.
// Run: node test_break_merge.mjs

import { findAdjacentMergeTarget, shiftBreakTo, combineBreaks } from './src/utils/breakMerge.js';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
    if (cond) { passed++; console.log(`  ✓ ${name}`); }
    else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

const t = (h, m) => new Date(2026, 11, 4, h, m, 0, 0);
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

const meal = { id: 'b-meal', type: 'meal', duration: 30, startTime: t(12, 0), endTime: t(12, 30) };
const rest1 = { id: 'b-rest1', type: 'paid', duration: 15, startTime: t(10, 15), endTime: t(10, 30) };
const rest2 = { id: 'b-rest2', type: 'paid', duration: 15, startTime: t(14, 0), endTime: t(14, 15) };
const breaks = [rest1, meal, rest2];

console.log('\n— adjacency detection —');
{
    // Dragging rest2 to immediately after meal (12:30–12:45)
    const rightMatch = findAdjacentMergeTarget(breaks, rest2.id, t(12, 30), 15, -50);
    check('detects adjacent neighbor on the left (dragged is on right)',
        rightMatch && rightMatch.target.id === meal.id && rightMatch.side === 'right' &&
        hm(rightMatch.mergedStart) === '12:00' && hm(rightMatch.mergedEnd) === '12:45');

    // Dragging rest1 to immediately before meal (11:45–12:00)
    const leftMatch = findAdjacentMergeTarget(breaks, rest1.id, t(11, 45), 15, 50);
    check('detects adjacent neighbor on the right (dragged is on left)',
        leftMatch && leftMatch.target.id === meal.id && leftMatch.side === 'left' &&
        hm(leftMatch.mergedStart) === '11:45' && hm(leftMatch.mergedEnd) === '12:30');

    // Non-adjacent (15m gap) should NOT match
    const gapMatch = findAdjacentMergeTarget(breaks, rest2.id, t(12, 45), 15, -50);
    check('does not match when there is a 15m gap', gapMatch === null);

    // Overlapping (same start time, swap zone) should NOT match
    const overlapMatch = findAdjacentMergeTarget(breaks, rest2.id, t(12, 0), 15, -50);
    check('does not match when overlapping another break', overlapMatch === null);
}

console.log('\n— shifting and combining breaks —');
{
    const movedRest2 = shiftBreakTo(rest2, t(12, 30));
    const merged = combineBreaks(movedRest2, meal, 'merged-1');
    check('merged break spans 12:00–12:45 (45m)',
        merged.type === 'merged' && merged.duration === 45 &&
        hm(merged.startTime) === '12:00' && hm(merged.endTime) === '12:45');
    check('subBreaks preserved in chronological order for unlink',
        merged.subBreaks.length === 2 &&
        merged.subBreaks[0].id === meal.id &&
        merged.subBreaks[1].id === rest2.id &&
        hm(merged.subBreaks[1].startTime) === '12:30');

    // Shifting a merged break also shifts its subBreaks so unlink stays aligned
    const shiftedMerged = shiftBreakTo(merged, t(13, 0));
    check('shifting a merged break shifts its subBreaks by the same delta',
        hm(shiftedMerged.startTime) === '13:00' &&
        hm(shiftedMerged.endTime) === '13:45' &&
        hm(shiftedMerged.subBreaks[0].startTime) === '13:00' &&
        hm(shiftedMerged.subBreaks[1].startTime) === '13:30');
}

console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
