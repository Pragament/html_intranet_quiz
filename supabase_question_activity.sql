-- Optional link from a question to an activity on the same subtopic, for example one on https://edulabs.technikh.com.
-- For every LevelUp database. Safe to run twice. Paste into the Supabase SQL Editor and run.
-- Old rows and old CSV imports leave the new column empty (null).
begin;

alter table public.question_bank add column if not exists activity_url text;

commit;

notify pgrst, 'reload schema';
