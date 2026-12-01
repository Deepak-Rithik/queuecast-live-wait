CREATE SEQUENCE public.queue_entries_token_number_seq AS bigint START WITH 1;

CREATE TABLE public.queue_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.queue_counters TO anon, authenticated;
GRANT ALL ON public.queue_counters TO service_role;
ALTER TABLE public.queue_counters ENABLE ROW LEVEL SECURITY;
CREATE POLICY "QueueCast counters are visible in the public demo"
  ON public.queue_counters FOR SELECT TO anon, authenticated
  USING (true);

CREATE TABLE public.queue_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_number bigint NOT NULL DEFAULT nextval('public.queue_entries_token_number_seq'::regclass) UNIQUE,
  service_type text NOT NULL DEFAULT 'General',
  status text NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'SERVING', 'COMPLETED', 'NO_SHOW')),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  counter_id uuid REFERENCES public.queue_counters(id)
);
GRANT SELECT, INSERT ON public.queue_entries TO anon, authenticated;
GRANT ALL ON public.queue_entries TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.queue_entries_token_number_seq TO anon, authenticated;
ALTER TABLE public.queue_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "QueueCast tokens are visible in the public demo"
  ON public.queue_entries FOR SELECT TO anon, authenticated
  USING (true);
CREATE POLICY "Visitors can issue waiting tokens in the public demo"
  ON public.queue_entries FOR INSERT TO anon, authenticated
  WITH CHECK (
    status = 'WAITING'
    AND counter_id IS NULL
    AND started_at IS NULL
    AND completed_at IS NULL
    AND char_length(btrim(service_type)) BETWEEN 1 AND 40
  );
CREATE INDEX queue_entries_status_created_token_idx
  ON public.queue_entries (status, created_at, token_number);
CREATE INDEX queue_entries_counter_status_idx
  ON public.queue_entries (counter_id, status)
  WHERE counter_id IS NOT NULL;

CREATE TABLE public.queue_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  average_service_minutes integer NOT NULL DEFAULT 5,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.queue_settings TO anon, authenticated;
GRANT ALL ON public.queue_settings TO service_role;
ALTER TABLE public.queue_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "QueueCast estimate settings are visible in the public demo"
  ON public.queue_settings FOR SELECT TO anon, authenticated
  USING (true);

INSERT INTO public.queue_counters (name, is_active)
VALUES ('Counter A', true), ('Counter B', true), ('Counter C', true);

INSERT INTO public.queue_settings (id, average_service_minutes)
VALUES (1, 5);

ALTER PUBLICATION supabase_realtime ADD TABLE public.queue_entries;
ALTER PUBLICATION supabase_realtime ADD TABLE public.queue_counters;
ALTER PUBLICATION supabase_realtime ADD TABLE public.queue_settings;

CREATE OR REPLACE FUNCTION public.issue_queue_token(_service_type text DEFAULT 'General')
RETURNS public.queue_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  issued_entry public.queue_entries;
  clean_service_type text := btrim(coalesce(_service_type, ''));
BEGIN
  IF char_length(clean_service_type) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'Choose a service type with 1 to 40 characters.';
  END IF;

  INSERT INTO public.queue_entries (service_type)
  VALUES (clean_service_type)
  RETURNING * INTO issued_entry;

  RETURN issued_entry;
END;
$$;
REVOKE ALL ON FUNCTION public.issue_queue_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_queue_token(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.call_next_token(_counter_id uuid)
RETURNS public.queue_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  selected_counter public.queue_counters;
  next_entry public.queue_entries;
BEGIN
  SELECT * INTO selected_counter
  FROM public.queue_counters
  WHERE id = _counter_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Counter not found.';
  END IF;
  IF selected_counter.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'This counter is paused.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.queue_entries
    WHERE counter_id = _counter_id AND status = 'SERVING'
  ) THEN
    RAISE EXCEPTION 'Finish the current token before calling another.';
  END IF;

  SELECT * INTO next_entry
  FROM public.queue_entries
  WHERE status = 'WAITING'
  ORDER BY created_at ASC, token_number ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  UPDATE public.queue_entries
  SET status = 'SERVING', counter_id = _counter_id, started_at = now()
  WHERE id = next_entry.id
  RETURNING * INTO next_entry;

  RETURN next_entry;
END;
$$;
REVOKE ALL ON FUNCTION public.call_next_token(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.call_next_token(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.finish_queue_token(_token_id uuid, _outcome text DEFAULT 'COMPLETED')
RETURNS public.queue_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  finished_entry public.queue_entries;
BEGIN
  IF _outcome NOT IN ('COMPLETED', 'NO_SHOW') THEN
    RAISE EXCEPTION 'Choose a valid ending status.';
  END IF;

  UPDATE public.queue_entries
  SET status = _outcome, completed_at = now()
  WHERE id = _token_id AND status = 'SERVING'
  RETURNING * INTO finished_entry;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This token is no longer being served.';
  END IF;

  RETURN finished_entry;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_queue_token(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finish_queue_token(uuid, text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_queue_counter_active(_counter_id uuid, _active boolean)
RETURNS public.queue_counters
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  selected_counter public.queue_counters;
BEGIN
  SELECT * INTO selected_counter
  FROM public.queue_counters
  WHERE id = _counter_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Counter not found.';
  END IF;
  IF _active IS FALSE AND EXISTS (
    SELECT 1 FROM public.queue_entries
    WHERE counter_id = _counter_id AND status = 'SERVING'
  ) THEN
    RAISE EXCEPTION 'Finish the current token before pausing this counter.';
  END IF;

  UPDATE public.queue_counters
  SET is_active = _active
  WHERE id = _counter_id
  RETURNING * INTO selected_counter;

  RETURN selected_counter;
END;
$$;
REVOKE ALL ON FUNCTION public.set_queue_counter_active(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_queue_counter_active(uuid, boolean) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_queue_average_service_minutes(_minutes integer)
RETURNS public.queue_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  updated_settings public.queue_settings;
BEGIN
  IF _minutes NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Average service time must be between 1 and 120 minutes.';
  END IF;

  UPDATE public.queue_settings
  SET average_service_minutes = _minutes, updated_at = now()
  WHERE id = 1
  RETURNING * INTO updated_settings;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Queue settings are missing.';
  END IF;

  RETURN updated_settings;
END;
$$;
REVOKE ALL ON FUNCTION public.set_queue_average_service_minutes(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_queue_average_service_minutes(integer) TO anon, authenticated;