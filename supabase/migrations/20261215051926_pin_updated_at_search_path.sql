-- Keep the timestamp trigger independent of the caller's search path.
alter function public.touch_updated_at() set search_path = '';
