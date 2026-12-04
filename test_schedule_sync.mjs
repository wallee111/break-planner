// Multi-device schedule sync & optimistic concurrency tests.
// Run: node test_schedule_sync.mjs

import { createScheduleSyncStore } from './src/utils/scheduleSync.js';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
    if (cond) { passed++; console.log(`  ✓ ${name}`); }
    else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

// Minimal in-memory mock of the Supabase schedules table API used by scheduleSync.js
const createMockSupabase = () => {
    let seq = 0;
    const rows = [];

    const makeQuery = (op, payload = null) => {
        const filters = [];
        let orderDesc = false;
        let limitN = null;

        const exec = async (singleMode) => {
            if (op === 'insert') {
                const inserted = payload.map(r => ({
                    id: `row-${++seq}`,
                    ...r
                }));
                rows.push(...inserted);
                return { data: singleMode === 'single' ? inserted[0] : inserted, error: null };
            }

            let matched = rows.filter(row =>
                filters.every(f => f.type === 'is' ? row[f.col] === f.val : row[f.col] === f.val)
            );

            if (op === 'select') {
                if (orderDesc) {
                    matched = [...matched].sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
                }
                if (limitN != null) matched = matched.slice(0, limitN);
                return { data: singleMode ? (matched[0] ?? null) : matched, error: null };
            }

            if (op === 'update') {
                if (matched.length === 0) {
                    return { data: null, error: null };
                }
                for (const r of matched) {
                    Object.assign(r, payload);
                }
                return { data: singleMode ? matched[0] : matched, error: null };
            }

            return { data: null, error: new Error(`Unknown op ${op}`) };
        };

        const builder = {
            select() { return builder; },
            eq(col, val) { filters.push({ type: 'eq', col, val }); return builder; },
            is(col, val) { filters.push({ type: 'is', col, val }); return builder; },
            order(_col, opts) { orderDesc = opts?.ascending === false; return builder; },
            limit(n) { limitN = n; return builder; },
            maybeSingle() { return exec('maybeSingle'); },
            single() { return exec('single'); }
        };
        return builder;
    };

    return {
        rows,
        from(table) {
            if (table !== 'schedules') throw new Error(`Unexpected table ${table}`);
            return {
                select() { return makeQuery('select'); },
                update(payload) { return makeQuery('update', payload); },
                insert(payload) { return makeQuery('insert', payload); }
            };
        }
    };
};

const run = async () => {
    const userId = 'store-user-1';
    const date = '2026-12-04';

    console.log('\n— 1. Sequential edits on a single device never self-conflict —');
    {
        const db = createMockSupabase();
        const deviceA = createScheduleSyncStore();
        deviceA.recordFetch(userId, date, null);

        const r1 = await deviceA.save(db, userId, date, [{ employeeId: 'a', breaks: [] }]);
        const r2 = await deviceA.save(db, userId, date, [{ employeeId: 'a', breaks: [{ id: '1' }] }]);
        check('first save inserts row', r1.status === 'saved' && db.rows.length === 1);
        check('second save updates same row cleanly', r2.status === 'saved' && db.rows.length === 1 && db.rows[0].schedule_data[0].breaks.length === 1);
    }

    console.log('\n— 2. Two devices editing the same day detects conflict instead of overwriting —');
    {
        const db = createMockSupabase();
        const deviceA = createScheduleSyncStore();
        const deviceB = createScheduleSyncStore();

        // Seed existing row at t0
        db.rows.push({
            id: 'row-seed',
            user_id: userId,
            date,
            schedule_data: [{ employeeId: 'initial', breaks: [] }],
            updated_at: '2026-12-04T10:00:00.000Z'
        });

        deviceA.recordFetch(userId, date, db.rows[0]);
        deviceB.recordFetch(userId, date, db.rows[0]);

        // Device A saves first
        const resA = await deviceA.save(db, userId, date, [{ employeeId: 'from-A', breaks: [] }]);
        check('Device A save succeeds', resA.status === 'saved');

        // Device B (still holding t0) tries to save
        const resB = await deviceB.save(db, userId, date, [{ employeeId: 'from-B', breaks: [] }]);
        check('Device B detects conflict', resB.status === 'conflict', JSON.stringify(resB));
        check('Database still preserves Device A data', db.rows[0].schedule_data[0].employeeId === 'from-A');
        check('Conflict payload includes latest remote schedule', resB.latest?.scheduleData?.[0]?.employeeId === 'from-A');

        // Device B chooses "Keep mine" (force: true)
        const resForce = await deviceB.save(db, userId, date, [{ employeeId: 'from-B', breaks: [] }], { force: true });
        check('Force save overwrites and succeeds', resForce.status === 'saved' && db.rows[0].schedule_data[0].employeeId === 'from-B');
    }

    console.log('\n— 3. Two devices on an initially empty day detects conflict on second save —');
    {
        const db = createMockSupabase();
        const deviceA = createScheduleSyncStore();
        const deviceB = createScheduleSyncStore();

        deviceA.recordFetch(userId, date, null);
        deviceB.recordFetch(userId, date, null);

        const resA = await deviceA.save(db, userId, date, [{ employeeId: 'first-device', breaks: [] }]);
        const resB = await deviceB.save(db, userId, date, [{ employeeId: 'second-device', breaks: [] }]);

        check('Device A inserts row', resA.status === 'saved' && db.rows.length === 1);
        check('Device B gets conflict instead of duplicate/overwrite', resB.status === 'conflict' && db.rows.length === 1);
        check('Device A data untouched', db.rows[0].schedule_data[0].employeeId === 'first-device');

        // After Device B refreshes (recordFetch), subsequent save succeeds
        deviceB.recordFetch(userId, date, db.rows[0]);
        const resBAfterRefresh = await deviceB.save(db, userId, date, [{ employeeId: 'merged-edit', breaks: [] }]);
        check('Device B can save cleanly after refreshing', resBAfterRefresh.status === 'saved' && db.rows[0].schedule_data[0].employeeId === 'merged-edit');
    }

    console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed} passed, ${failed} failed\n`);
    process.exit(failed === 0 ? 0 : 1);
};

run();
