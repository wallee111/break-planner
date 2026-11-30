-- Multi-segment shifts (employees switching roles during a single day).
-- Additive and idempotent: safe to run more than once, deletes nothing.
--
-- Stores an ordered JSON array of shift segments for a daily employee row:
--   [{ "startTime": "09:00", "endTime": "13:00", "role": "Floor Lead", "note": "" }, ...]
-- Rows with NULL segments fall back to [start_time, end_time] + roles[].
alter table public.employees add column if not exists segments jsonb;
