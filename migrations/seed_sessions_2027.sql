-- Populate a public session for every Thursday in 2027 (52 sessions: Jan 7, 2027 – Dec 30, 2027)
-- Start Time: 8:00 PM (20:00:00)
-- End Time: Midnight (00:00:00)
-- Safe to re-run: skips any date that already has a session.

INSERT INTO public.sessions (date, start_time, end_time, is_public, created_by)
SELECT
    d::date AS date,
    '20:00:00'::time AS start_time,
    '00:00:00'::time AS end_time,
    true AS is_public,
    (
        SELECT id
        FROM public.users
        ORDER BY CASE WHEN user_type = 'admin' THEN 0 ELSE 1 END, created_at ASC
        LIMIT 1
    ) AS created_by
FROM generate_series(
    '2027-01-07'::date,
    '2027-12-30'::date,
    '1 week'::interval
) AS d
WHERE NOT EXISTS (
    SELECT 1
    FROM public.sessions s
    WHERE s.date = d::date
);

-- Verification (should return 52 rows, 2027-01-07 through 2027-12-30)
SELECT date, start_time, end_time, is_public
FROM public.sessions
WHERE date BETWEEN '2027-01-01' AND '2027-12-31'
ORDER BY date;
