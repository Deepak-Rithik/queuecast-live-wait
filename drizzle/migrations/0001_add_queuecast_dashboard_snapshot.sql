CREATE OR REPLACE FUNCTION public.get_queuecast_dashboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'counters', COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(counter_row) ORDER BY counter_row.name)
        FROM public.queue_counters AS counter_row
      ),
      '[]'::jsonb
    ),
    'entries', COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(entry_row) ORDER BY entry_row.created_at, entry_row.token_number)
        FROM (
          SELECT *
          FROM public.queue_entries
          WHERE status IN ('WAITING', 'SERVING')
          ORDER BY created_at ASC, token_number ASC
          LIMIT 120
        ) AS entry_row
      ),
      '[]'::jsonb
    ),
    'recentCompleted', COALESCE(
      (
        SELECT jsonb_agg(to_jsonb(entry_row) ORDER BY entry_row.completed_at DESC)
        FROM (
          SELECT *
          FROM public.queue_entries
          WHERE status IN ('COMPLETED', 'NO_SHOW')
            AND completed_at >= CURRENT_DATE
          ORDER BY completed_at DESC
          LIMIT 10
        ) AS entry_row
      ),
      '[]'::jsonb
    ),
    'waitingCount', (
      SELECT count(*)::integer
      FROM public.queue_entries
      WHERE status = 'WAITING'
    ),
    'servingCount', (
      SELECT count(*)::integer
      FROM public.queue_entries
      WHERE status = 'SERVING'
    ),
    'completedTodayCount', (
      SELECT count(*)::integer
      FROM public.queue_entries
      WHERE status = 'COMPLETED'
        AND completed_at >= CURRENT_DATE
    ),
    'issuedTodayCount', (
      SELECT count(*)::integer
      FROM public.queue_entries
      WHERE created_at >= CURRENT_DATE
    ),
    'activeCounterCount', (
      SELECT count(*)::integer
      FROM public.queue_counters
      WHERE is_active IS TRUE
    ),
    'averageServiceMinutes', (
      SELECT average_service_minutes
      FROM public.queue_settings
      WHERE id = 1
    )
  );
$$;
REVOKE ALL ON FUNCTION public.get_queuecast_dashboard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_queuecast_dashboard() TO anon, authenticated;