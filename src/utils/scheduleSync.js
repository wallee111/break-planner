/**
 * Per-(user, date) schedule version tracking and optimistic concurrency guard.
 * Prevents a stale browser tab or second device from silently overwriting a
 * newer schedule saved elsewhere.
 */
export const createScheduleSyncStore = () => {
    const metaMap = new Map();
    const saveQueues = new Map();

    const keyFor = (userId, date) => `${userId}:${date}`;

    const clear = () => {
        metaMap.clear();
        saveQueues.clear();
    };

    const recordFetch = (userId, date, row) => {
        if (!userId || !date) return;
        const key = keyFor(userId, date);
        if (row && row.id) {
            metaMap.set(key, {
                id: row.id,
                updatedAt: row.updated_at ?? null,
                hasLoaded: true
            });
        } else {
            metaMap.set(key, {
                id: null,
                updatedAt: null,
                hasLoaded: true
            });
        }
    };

    const getMeta = (userId, date) => metaMap.get(keyFor(userId, date)) || null;

    const fetchLatestRow = async (client, date) => {
        const { data, error } = await client
            .from('schedules')
            .select('id, schedule_data, updated_at')
            .eq('date', date)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        return { data, error };
    };

    const writeSchedule = async (client, userId, date, scheduleData, { force = false } = {}) => {
        const key = keyFor(userId, date);
        const now = new Date().toISOString();
        const meta = metaMap.get(key);

        let id = meta?.id ?? null;
        let expectedUpdatedAt = meta?.updatedAt ?? null;

        if (!id) {
            const { data: existing, error: findError } = await fetchLatestRow(client, date);
            if (findError) console.error('Error finding schedule row:', findError);

            if (existing) {
                if (!force && meta?.hasLoaded && meta.id === null) {
                    return {
                        status: 'conflict',
                        latest: {
                            id: existing.id,
                            scheduleData: existing.schedule_data,
                            updatedAt: existing.updated_at ?? null
                        }
                    };
                }
                id = existing.id;
                expectedUpdatedAt = existing.updated_at ?? null;
            }
        }

        if (id) {
            let updateQuery = client
                .from('schedules')
                .update({ schedule_data: scheduleData, updated_at: now })
                .eq('id', id);

            if (!force) {
                updateQuery = expectedUpdatedAt !== null
                    ? updateQuery.eq('updated_at', expectedUpdatedAt)
                    : updateQuery.is('updated_at', null);
            }

            const { data, error } = await updateQuery
                .select('id, updated_at')
                .maybeSingle();

            if (error) {
                console.error('Error updating schedule:', error);
                return { status: 'error', error };
            }

            if (data) {
                metaMap.set(key, {
                    id: data.id,
                    updatedAt: data.updated_at ?? now,
                    hasLoaded: true
                });
                return { status: 'saved', id: data.id, updatedAt: data.updated_at ?? now };
            }

            // 0 rows matched: either another device updated updated_at or the row was deleted.
            const { data: latest, error: latestError } = await fetchLatestRow(client, date);
            if (latestError) {
                console.error('Error checking latest schedule:', latestError);
                return { status: 'error', error: latestError };
            }
            if (latest && !force) {
                return {
                    status: 'conflict',
                    latest: {
                        id: latest.id,
                        scheduleData: latest.schedule_data,
                        updatedAt: latest.updated_at ?? null
                    }
                };
            }
            if (latest && force) {
                const { data: forced, error: forceErr } = await client
                    .from('schedules')
                    .update({ schedule_data: scheduleData, updated_at: now })
                    .eq('id', latest.id)
                    .select('id, updated_at')
                    .maybeSingle();
                if (forceErr || !forced) {
                    console.error('Error force-updating schedule:', forceErr);
                    return { status: 'error', error: forceErr };
                }
                metaMap.set(key, {
                    id: forced.id,
                    updatedAt: forced.updated_at ?? now,
                    hasLoaded: true
                });
                return { status: 'saved', id: forced.id, updatedAt: forced.updated_at ?? now };
            }
            // Row vanished — fall through to insert
            metaMap.delete(key);
        }

        const { data, error } = await client
            .from('schedules')
            .insert([{ date, schedule_data: scheduleData, user_id: userId, updated_at: now }])
            .select('id, updated_at')
            .single();
        if (error) {
            console.error('Error saving schedule:', error);
            return { status: 'error', error };
        }
        metaMap.set(key, {
            id: data.id,
            updatedAt: data.updated_at ?? now,
            hasLoaded: true
        });
        return { status: 'saved', id: data.id, updatedAt: data.updated_at ?? now };
    };

    const save = (client, userId, date, scheduleData, options = {}) => {
        const key = keyFor(userId, date);
        const prev = saveQueues.get(key) || Promise.resolve();
        const next = prev
            .catch(() => {})
            .then(() => writeSchedule(client, userId, date, scheduleData, options));
        saveQueues.set(key, next);
        return next;
    };

    return { clear, recordFetch, getMeta, save };
};
