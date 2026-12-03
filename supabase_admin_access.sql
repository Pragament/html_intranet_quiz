-- Run after supabase_schema.sql, or on an existing LevelUp database.
begin;

create or replace function public.admin_quiz_records(
  quiz_id_filter uuid default null,
  result_id_filter uuid default null,
  page_offset integer default 0
)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from auth.users u
    where u.id = auth.uid()
      and u.raw_app_meta_data -> 'quiz_admin' = 'true'::jsonb
  ) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  if result_id_filter is not null then
    return query
      select jsonb_build_object(
        'student_name', r.student_name,
        'score', r.score,
        'total_questions', r.total_questions,
        'responses', case
          when jsonb_typeof(to_jsonb(r) -> 'response_snapshot') = 'array'
            and to_jsonb(r) -> 'response_snapshot' <> '[]'::jsonb
          then to_jsonb(r) -> 'response_snapshot'
          else coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'question_text', s.question_text,
                'student_answer', s.student_answer,
                'marks_assigned', s.marks_assigned,
                'question_order', to_jsonb(s) -> 'question_order'
              ) order by to_jsonb(s) -> 'question_order', s.created_at, s.id
            )
            from public.student_responses s
            where s.student_result_id = r.id and s.quiz_id = r.quiz_id
          ), '[]'::jsonb)
        end
      )
      from public.student_results r
      where r.id = result_id_filter and r.quiz_id = quiz_id_filter;
  elsif quiz_id_filter is not null then
    return query
      select jsonb_build_object(
        'id', r.id, 'student_name', r.student_name, 'score', r.score,
        'total_questions', r.total_questions, 'completed_at', r.completed_at
      )
      from public.student_results r
      where r.quiz_id = quiz_id_filter
      order by r.completed_at desc, r.id desc
      offset greatest(page_offset, 0) limit 51;
  else
    return query
      select jsonb_build_object(
        'id', q.id, 'title', q.title, 'access_code', q.access_code,
        'question_count', q.question_count,
        'teacher', coalesce(nullif(p.full_name, ''), p.email, 'Unknown teacher')
      )
      from public.quizzes q
      left join public.profiles p on p.id = q.teacher_id
      order by q.created_at desc, q.id desc
      offset greatest(page_offset, 0) limit 51;
  end if;
end;
$$;

revoke all on function public.admin_quiz_records(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_quiz_records(uuid, uuid, integer) to authenticated;

-- The teacher directory shares the same admin-only access as quiz records.
create or replace function public.admin_teacher_records(
  teacher_id_filter uuid default null,
  page_offset integer default 0
)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from auth.users u
    where u.id = auth.uid()
      and u.raw_app_meta_data -> 'quiz_admin' = 'true'::jsonb
  ) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  if teacher_id_filter is null then
    return query
      select jsonb_build_object(
        'id', p.id,
        'name', coalesce(nullif(p.full_name, ''), p.email),
        'email', p.email,
        'quiz_count', (select count(*) from public.quizzes q where q.teacher_id = p.id)
      )
      from public.profiles p
      order by lower(coalesce(nullif(p.full_name, ''), p.email)), p.id
      offset greatest(page_offset, 0) limit 51;
  else
    return query
      select jsonb_build_object(
        'id', q.id, 'title', q.title, 'access_code', q.access_code,
        'question_count', q.question_count
      )
      from public.quizzes q
      where q.teacher_id = teacher_id_filter
      order by q.created_at desc, q.id desc
      offset greatest(page_offset, 0) limit 51;
  end if;
end;
$$;

revoke all on function public.admin_teacher_records(uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_teacher_records(uuid, integer) to authenticated;

commit;
