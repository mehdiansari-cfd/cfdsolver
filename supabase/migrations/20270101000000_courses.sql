-- ============================================================
-- Phase 4 (PRODUCT-PLAN.md §5, §7.1): courses, assignments, scores.
--
--   courses         owned by the instructor who made them
--   course_members  students who joined with the course's code
--   assignments     a lab case plus questions, as students see them
--   answer_keys     the expected answers: the course owner only
--   submissions     one row per student and assignment: attempts and results
--
-- Students never read answer_keys and never write submissions: submit_answer
-- grades one answer and records it. Instructors see the name a student chose
-- when joining, their answers and score; never their email or projects.
-- supabase/tests/courses.js checks all of this against a local stack.
-- ============================================================

create table public.courses (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 200),
  -- 12 random hex digits (48 bits). Not readable through the table: see course_join_code().
  join_code  text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  join_open  boolean not null default true,
  created_at timestamptz not null default now()
);
create index courses_owner on public.courses (owner);

create table public.course_members (
  course_id    uuid not null references public.courses on delete cascade,
  student      uuid not null references auth.users on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),   -- what the instructor sees
  joined_at    timestamptz not null default now(),
  primary key (course_id, student)
);
create index course_members_student on public.course_members (student);

create table public.assignments (
  id           uuid primary key default gen_random_uuid(),
  course_id    uuid not null references public.courses on delete cascade,
  title        text not null check (char_length(btrim(title)) between 1 and 200),
  instructions text not null default '' check (char_length(instructions) <= 4000),
  workspace    text not null check (workspace in ('shocktube', 'nozzle', 'facility')),
  case_json    jsonb not null check (jsonb_typeof(case_json) = 'object' and octet_length(case_json::text) <= 200000),
  questions    jsonb not null check (jsonb_typeof(questions) = 'array' and octet_length(questions::text) <= 100000),
  max_attempts int not null default 3 check (max_attempts between 1 and 20),
  due_at       timestamptz,
  created_at   timestamptz not null default now(),
  unique (id, course_id)
);
create index assignments_course on public.assignments (course_id, created_at);

create table public.answer_keys (
  assignment_id uuid primary key references public.assignments on delete cascade,
  answers       jsonb not null check (jsonb_typeof(answers) = 'object')
);

create table public.submissions (
  assignment_id uuid not null,
  course_id     uuid not null,
  student       uuid not null,
  results       jsonb not null default '{}',     -- { question id: { attempts, correct, given } }
  correct_count int not null default 0,
  updated_at    timestamptz not null default now(),
  primary key (assignment_id, student),
  foreign key (assignment_id, course_id) references public.assignments (id, course_id) on delete cascade,
  foreign key (course_id, student) references public.course_members (course_id, student) on delete cascade
);
create index submissions_member on public.submissions (course_id, student);

-- ---------- who is who ----------
-- Security definer, so that policies on courses and course_members don't call each other
-- in a loop. In a schema the API does not expose; they only answer about the caller.
create schema private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create function private.owns_course(p_course uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.courses where id = p_course and owner = auth.uid());
$$;
create function private.in_course(p_course uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.course_members where course_id = p_course and student = auth.uid());
$$;
revoke all on function private.owns_course(uuid), private.in_course(uuid) from public;
grant execute on function private.owns_course(uuid), private.in_course(uuid) to authenticated;

-- ---------- Row Level Security ----------
alter table public.courses        enable row level security;
alter table public.course_members enable row level security;
alter table public.assignments    enable row level security;
alter table public.answer_keys    enable row level security;
alter table public.submissions    enable row level security;

create policy "courses: read own or joined" on public.courses
  for select to authenticated using (owner = (select auth.uid()) or private.in_course(id));
create policy "courses: insert own" on public.courses
  for insert to authenticated with check (owner = (select auth.uid()));
create policy "courses: update own" on public.courses
  for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "courses: delete own" on public.courses
  for delete to authenticated using (owner = (select auth.uid()));

create policy "members: read self or own course" on public.course_members
  for select to authenticated using (student = (select auth.uid()) or private.owns_course(course_id));
create policy "members: the instructor removes" on public.course_members
  for delete to authenticated using (private.owns_course(course_id));

create policy "assignments: read own or joined" on public.assignments
  for select to authenticated using (private.owns_course(course_id) or private.in_course(course_id));
create policy "assignments: update own" on public.assignments
  for update to authenticated using (private.owns_course(course_id)) with check (private.owns_course(course_id));
create policy "assignments: delete own" on public.assignments
  for delete to authenticated using (private.owns_course(course_id));

create policy "answer_keys: the instructor reads" on public.answer_keys
  for select to authenticated using (
    exists (select 1 from public.assignments a where a.id = assignment_id and private.owns_course(a.course_id)));

create policy "submissions: read self or own course" on public.submissions
  for select to authenticated using (student = (select auth.uid()) or private.owns_course(course_id));

revoke all on public.courses, public.course_members, public.assignments, public.answer_keys, public.submissions from anon, authenticated;
grant select (id, owner, name, join_open, created_at) on public.courses to authenticated;    -- not join_code
grant insert (name), update (name, join_open), delete on public.courses to authenticated;
grant select, delete on public.course_members to authenticated;
grant select, delete, update (title, instructions, due_at) on public.assignments to authenticated;   -- questions are fixed once published
grant select on public.answer_keys to authenticated;
grant select on public.submissions to authenticated;

-- ---------- limits, so one account cannot fill the database ----------
create function public.enforce_course_quota() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare
  max_courses constant int := 20;
begin
  if (select count(*) from public.courses where owner = new.owner) >= max_courses then
    raise exception 'Course limit reached (% courses). Delete one to add another.', max_courses using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger courses_quota before insert on public.courses
  for each row execute function public.enforce_course_quota();
revoke all on function public.enforce_course_quota() from public, anon, authenticated;

-- ---------- joining ----------
create function public.course_join_code(p_course uuid) returns text
  language sql stable security definer set search_path = '' as $$
  select join_code from public.courses where id = p_course and owner = auth.uid();
$$;

create function public.reset_join_code(p_course uuid) returns text
  language sql security definer set search_path = '' as $$
  update public.courses set join_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
    where id = p_course and owner = auth.uid() returning join_code;
$$;

-- What the join page shows before the student agrees. Null when the code is wrong or joining is closed.
create function public.course_for_code(p_code text) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'own', c.owner = auth.uid(),
                            'joined', exists (select 1 from public.course_members m where m.course_id = c.id and m.student = auth.uid()))
    from public.courses c where c.join_code = p_code and c.join_open and auth.uid() is not null;
$$;

create function public.join_course(p_code text, p_name text) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare
  max_members constant int := 300;
  v public.courses;
begin
  if auth.uid() is null then raise exception 'Not signed in.' using errcode = 'insufficient_privilege'; end if;
  select * into v from public.courses where join_code = p_code and join_open for update;   -- the lock keeps the count below honest
  if not found then raise exception 'This join link doesn’t work. Ask your instructor for a new one.' using errcode = 'no_data_found'; end if;
  if v.owner = auth.uid() then raise exception 'You teach this course, so you can’t join it as a student.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.course_members where course_id = v.id and student = auth.uid()) then return v.id; end if;
  if (select count(*) from public.course_members where course_id = v.id) >= max_members then
    raise exception 'This course is full (% students).', max_members using errcode = 'check_violation';
  end if;
  insert into public.course_members (course_id, student, display_name) values (v.id, auth.uid(), btrim(p_name));
  return v.id;
end;
$$;

-- ---------- publishing ----------
-- The assignment and its answers go in together. The questions may hold only fields students may see.
create function public.create_assignment(p_course uuid, p_title text, p_instructions text, p_workspace text, p_case jsonb,
                                         p_questions jsonb, p_answers jsonb, p_max_attempts int, p_due_at timestamptz) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare
  max_assignments constant int := 100;
  max_questions   constant int := 20;
  shown constant text[] := array['id', 'type', 'prompt', 'hint', 'unit', 'tol', 'options'];
  q jsonb; k jsonb; v_id uuid; n int := 0;
begin
  if not private.owns_course(p_course) then raise exception 'This course doesn’t exist, or it isn’t yours.' using errcode = 'insufficient_privilege'; end if;
  if (select count(*) from public.assignments where course_id = p_course) >= max_assignments then
    raise exception 'Assignment limit reached (% per course).', max_assignments using errcode = 'check_violation';
  end if;
  if coalesce(jsonb_typeof(p_questions), '') <> 'array' or coalesce(jsonb_typeof(p_answers), '') <> 'object'
     or jsonb_array_length(p_questions) not between 1 and max_questions then
    raise exception 'An assignment needs 1 to % questions.', max_questions using errcode = 'check_violation';
  end if;
  for q in select value from jsonb_array_elements(p_questions) loop
    n := n + 1;
    if jsonb_typeof(q) <> 'object' then raise exception 'Question % is malformed.', n using errcode = 'check_violation'; end if;
    if q - shown <> '{}'::jsonb then raise exception 'Question % holds a field students must not see.', n using errcode = 'check_violation'; end if;
    k := p_answers -> (q ->> 'id');
    if (q ->> 'type') = 'number' then
      if coalesce(jsonb_typeof(k -> 'value'), '') <> 'number' or coalesce(jsonb_typeof(k -> 'tol'), '') <> 'number' then
        raise exception 'Question % has no valid answer.', n using errcode = 'check_violation'; end if;
      if not ((k ->> 'tol')::numeric > 0 and (k ->> 'tol')::numeric <= 0.2 and (k ->> 'value')::numeric <> 0) then
        raise exception 'Question % has no valid answer.', n using errcode = 'check_violation'; end if;
    elsif (q ->> 'type') = 'choice' then
      if coalesce(jsonb_typeof(q -> 'options'), '') <> 'array' or coalesce(jsonb_typeof(k -> 'choice'), '') <> 'string'
         or not (q -> 'options') @> jsonb_build_array(jsonb_build_object('value', k ->> 'choice')) then
        raise exception 'Question % has no valid answer.', n using errcode = 'check_violation'; end if;
    else
      raise exception 'Question % has an unknown type.', n using errcode = 'check_violation';
    end if;
  end loop;
  -- every id is used once, and there is no answer without a question
  if (select count(distinct value ->> 'id') from jsonb_array_elements(p_questions)) <> n
     or (select count(*) from jsonb_object_keys(p_answers)) <> n then
    raise exception 'Questions and answers don’t match.' using errcode = 'check_violation';
  end if;

  insert into public.assignments (course_id, title, instructions, workspace, case_json, questions, max_attempts, due_at)
    values (p_course, btrim(p_title), coalesce(p_instructions, ''), p_workspace, p_case, p_questions, p_max_attempts, p_due_at)
    returning id into v_id;
  insert into public.answer_keys (assignment_id, answers) values (v_id, p_answers);
  return v_id;
end;
$$;

-- ---------- grading ----------
-- Grades one answer and records the attempt. Same rule as checkAnswer in teaching.js:
-- |given - value| <= tol |value| for numbers, equality for choices.
create function public.submit_answer(p_assignment uuid, p_question text, p_answer jsonb) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  a public.assignments; k jsonb; r jsonb; v_all jsonb; v_correct boolean; v_attempts int; g numeric;
begin
  select * into a from public.assignments where id = p_assignment;
  if not found or not private.in_course(a.course_id) then
    raise exception 'This assignment doesn’t exist, or you haven’t joined its course.' using errcode = 'insufficient_privilege'; end if;
  if a.due_at is not null and now() > a.due_at then raise exception 'This assignment is closed: the due date has passed.' using errcode = 'check_violation'; end if;
  select answers -> p_question into k from public.answer_keys where assignment_id = a.id;
  if k is null then raise exception 'Unknown question.' using errcode = 'check_violation'; end if;

  if k ? 'choice' then
    if coalesce(jsonb_typeof(p_answer), '') <> 'string' or octet_length(p_answer::text) > 200 then
      raise exception 'Choose an option.' using errcode = 'check_violation'; end if;
    v_correct := (p_answer #>> '{}') = (k ->> 'choice');
  else
    if coalesce(jsonb_typeof(p_answer), '') <> 'number' or octet_length(p_answer::text) > 400 then
      raise exception 'Enter a number.' using errcode = 'check_violation'; end if;
    g := (p_answer #>> '{}')::numeric;
    v_correct := abs(g - (k ->> 'value')::numeric) <= (k ->> 'tol')::numeric * abs((k ->> 'value')::numeric);
  end if;

  insert into public.submissions (assignment_id, course_id, student) values (a.id, a.course_id, auth.uid()) on conflict do nothing;
  select results into v_all from public.submissions where assignment_id = a.id and student = auth.uid() for update;   -- parallel answers wait here
  r := coalesce(v_all -> p_question, '{"attempts": 0, "correct": false}'::jsonb);
  if (r ->> 'correct')::boolean then return r; end if;                       -- already right: nothing to add
  v_attempts := (r ->> 'attempts')::int;
  if v_attempts >= a.max_attempts then raise exception 'No attempts left for this question.' using errcode = 'check_violation'; end if;

  r := jsonb_build_object('attempts', v_attempts + 1, 'correct', v_correct, 'given', p_answer);
  update public.submissions
    set results = v_all || jsonb_build_object(p_question, r), correct_count = correct_count + v_correct::int, updated_at = now()
    where assignment_id = a.id and student = auth.uid();
  return r;
end;
$$;

revoke all on function public.course_join_code(uuid), public.reset_join_code(uuid), public.course_for_code(text), public.join_course(text, text),
  public.create_assignment(uuid, text, text, text, jsonb, jsonb, jsonb, int, timestamptz), public.submit_answer(uuid, text, jsonb) from public, anon;
grant execute on function public.course_join_code(uuid), public.reset_join_code(uuid), public.course_for_code(text), public.join_course(text, text),
  public.create_assignment(uuid, text, text, text, jsonb, jsonb, jsonb, int, timestamptz), public.submit_answer(uuid, text, jsonb) to authenticated;
