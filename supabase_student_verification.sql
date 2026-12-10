-- Run as the database owner before deploying the updated login pages.
begin;

create schema if not exists student_verification_private;
revoke all on schema student_verification_private from public, anon, authenticated;

create table if not exists student_verification_private.attempts (
  admission_key text primary key,
  window_start timestamptz not null,
  attempts integer not null
);
revoke all on student_verification_private.attempts from public, anon, authenticated;

create or replace function public.verify_student_credentials(
  p_admission_number text,
  p_phone_number text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  admission text := lower(btrim(coalesce(p_admission_number, '')));
  phone text := regexp_replace(coalesce(p_phone_number, ''), '[^0-9]', '', 'g');
  checked_at timestamptz := clock_timestamp();
  attempt_count integer;
  source_name text;
  student jsonb;
begin
  if admission = '' or length(admission) > 64 or length(phone) not between 10 and 15 then
    return null;
  end if;

  insert into student_verification_private.attempts as previous (admission_key, window_start, attempts)
  values (md5(admission), checked_at, 1)
  on conflict (admission_key) do update
  set window_start = case when previous.window_start <= checked_at - interval '5 minutes' then checked_at else previous.window_start end,
      attempts = case when previous.window_start <= checked_at - interval '5 minutes' then 1 else least(previous.attempts + 1, 9) end
  returning attempts into attempt_count;

  if attempt_count > 8 then
    return null;
  end if;

  foreach source_name in array array['hostel_9_class_2026_27', 'students'] loop
    if to_regclass(format('public.%I', source_name)) is null then
      continue;
    end if;

    execute format($lookup$
      select jsonb_build_object(
        'id', coalesce(record->>'SNO', record->>'id', credentials.admission_number),
        'name', coalesce(record->>'STUDENT NAME', record->>'student_name', record->>'name', record->>'full_name', 'Student ' || credentials.admission_number),
        'admission_number', credentials.admission_number,
        'grade_or_class', coalesce(record->>'CLASS', record->>'class', record->>'grade_or_class', '')
      )
      from public.%I as source
      cross join lateral (select to_jsonb(source) as record) as row_data
      cross join lateral (
        select btrim(coalesce(record->>'ADMIN', record->>'admin', record->>'admission_number', record->>'admission_no', record->>'roll_no', '')) as admission_number,
               regexp_replace(coalesce(record->>'PH-1', record->>'ph-1', record->>'PH_1', record->>'phone_number', record->>'phone', record->>'mobile', ''), '[^0-9]', '', 'g') as phone_number
      ) as credentials
      where lower(credentials.admission_number) = $1 and right(credentials.phone_number, 10) = right($2, 10)
      limit 1
    $lookup$, source_name) into student using admission, phone;

    if student is not null then
      return student;
    end if;
  end loop;

  return null;
end;
$$;

revoke all on function public.verify_student_credentials(text, text) from public;
grant execute on function public.verify_student_credentials(text, text) to anon, authenticated;

-- Keep directory reads out of the anonymous browser role.
do $$
begin
  if to_regclass('public.students') is not null then
    revoke select on public.students from public, anon;
    if exists (select 1 from pg_class where oid = 'public.students'::regclass and relkind in ('r', 'p')) then
      drop policy if exists "Allow students to verify credentials" on public.students;
    end if;
  end if;
  if to_regclass('public.hostel_9_class_2026_27') is not null then
    revoke select on public.hostel_9_class_2026_27 from public, anon;
    if exists (select 1 from pg_class where oid = 'public.hostel_9_class_2026_27'::regclass and relkind in ('r', 'p')) then
      drop policy if exists "Allow students to verify credentials" on public.hostel_9_class_2026_27;
    end if;
  end if;
end;
$$;

commit;
