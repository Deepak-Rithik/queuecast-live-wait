DROP POLICY IF EXISTS "QueueCast counters are visible in the public demo" ON public.queue_counters;
DROP POLICY IF EXISTS "QueueCast tokens are visible in the public demo" ON public.queue_entries;
DROP POLICY IF EXISTS "Visitors can issue waiting tokens in the public demo" ON public.queue_entries;
DROP POLICY IF EXISTS "QueueCast estimate settings are visible in the public demo" ON public.queue_settings;

REVOKE ALL PRIVILEGES ON TABLE public.queue_entries, public.queue_counters, public.queue_settings FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.broadcast_queuecast_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM realtime.send(
    '{"queue_updated": true}'::jsonb,
    'queue_updated',
    'queuecast:public',
    false
  );
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.broadcast_queuecast_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER queuecast_entries_broadcast
AFTER INSERT OR UPDATE OR DELETE ON public.queue_entries
FOR EACH ROW EXECUTE FUNCTION public.broadcast_queuecast_change();

CREATE TRIGGER queuecast_counters_broadcast
AFTER INSERT OR UPDATE OR DELETE ON public.queue_counters
FOR EACH ROW EXECUTE FUNCTION public.broadcast_queuecast_change();

CREATE TRIGGER queuecast_settings_broadcast
AFTER INSERT OR UPDATE OR DELETE ON public.queue_settings
FOR EACH ROW EXECUTE FUNCTION public.broadcast_queuecast_change();