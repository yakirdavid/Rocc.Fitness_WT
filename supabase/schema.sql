-- =====================================================================
--  Raccoons Fitness · אתגר החודש — סכמת מסד הנתונים (Supabase / PostgreSQL)
--
--  הרצה: Supabase → SQL Editor → New query → הדביקו את כל הקובץ → Run.
--  לפני ההרצה הראשונה: החליפו את סיסמת המאמן בשורה שמסומנת ב-"CHANGE ME" למטה.
--  בטוח להריץ שוב (לעדכון גרסה): לא מוחק נתונים ולא משנה סיסמת מאמן קיימת.
--
--  עיקרון האבטחה: הדפדפן לא ניגש לטבלאות ישירות בכלל.
--  כל הגישה עוברת דרך פונקציות (RPC) שבודקות שם + קוד אישי,
--  כך שתוצאות של מי שבחר "פרטי" לא יוצאות מהשרת לאף אחד אחר.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- טבלאות ----------

create table if not exists athletes (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  name_key         text not null unique,
  pin_hash         text not null,
  is_public        boolean not null default true,
  failed_attempts  int not null default 0,
  locked_until     timestamptz,
  created_at       timestamptz not null default now()
);

create table if not exists challenges (
  id          uuid primary key default gen_random_uuid(),
  title       text not null default '',
  month       date not null unique,
  exercises   text[] not null,
  is_active   boolean not null default false,
  created_at  timestamptz not null default now()
);

alter table challenges add column if not exists start_date date;
alter table athletes add column if not exists recovery_question text;
alter table athletes add column if not exists recovery_hash text;
alter table challenges add column if not exists end_date date;

create table if not exists results (
  id            uuid primary key default gen_random_uuid(),
  athlete_id    uuid not null references athletes(id) on delete cascade,
  challenge_id  uuid not null references challenges(id) on delete cascade,
  exercise      text not null,
  phase         text not null check (phase in ('start', 'end')),
  weight        numeric(6,2) not null check (weight > 0 and weight < 1000),
  reps          int not null default 12,
  updated_at    timestamptz not null default now(),
  unique (athlete_id, challenge_id, exercise, phase)
);

create table if not exists app_settings (
  id          int primary key default 1 check (id = 1),
  admin_hash  text not null
);

alter table athletes     enable row level security;
alter table challenges   enable row level security;
alter table results      enable row level security;
alter table app_settings enable row level security;
-- אין policies בכוונה: אף משתמש אנונימי לא קורא/כותב לטבלאות ישירות.
revoke all on athletes, challenges, results, app_settings from anon, authenticated;

-- ---------- עזרים פנימיים ----------

create or replace function app_clean_name(p text) returns text
language sql immutable as $$
  select regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g')
$$;

create or replace function app_norm(p text) returns text
language sql immutable as $$
  select lower(app_clean_name(p))
$$;

-- מחזיר id של המתאמן, null אם שם/קוד שגויים, או uuid של אפסים אם נעול.
-- 5 ניסיונות שגויים => נעילה ל-15 דקות (הגנה מניחוש קוד בן 4 ספרות).
create or replace function app_auth(p_name text, p_pin text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare a athletes;
begin
  select * into a from athletes where name_key = app_norm(p_name) for update;
  if not found then return null; end if;
  if a.locked_until is not null and a.locked_until > now() then
    return '00000000-0000-0000-0000-000000000000'::uuid;
  end if;
  if a.pin_hash = crypt(coalesce(p_pin, ''), a.pin_hash) then
    if a.failed_attempts <> 0 or a.locked_until is not null then
      update athletes set failed_attempts = 0, locked_until = null where id = a.id;
    end if;
    return a.id;
  end if;
  update athletes
     set failed_attempts = case when failed_attempts + 1 >= 5 then 0 else failed_attempts + 1 end,
         locked_until    = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
   where id = a.id;
  return null;
end $$;

create or replace function app_auth_error(v uuid) returns jsonb
language sql immutable as $$
  select case
    when v is null then jsonb_build_object('error', 'bad_login')
    when v = '00000000-0000-0000-0000-000000000000'::uuid then jsonb_build_object('error', 'locked')
    else null end
$$;

create or replace function app_is_admin(p_admin text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select admin_hash = crypt(coalesce(p_admin, ''), admin_hash) from app_settings where id = 1), false)
$$;

create or replace function app_board_data(p_challenge uuid, p_include_private boolean) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object(
    'total',  (select count(distinct r.athlete_id) from results r where r.challenge_id = p_challenge),
    'hidden', (select count(distinct r.athlete_id) from results r join athletes a on a.id = r.athlete_id
                where r.challenge_id = p_challenge and not a.is_public),
    'rows', coalesce((
      select jsonb_agg(x order by x.name) from (
        select a.name, a.is_public,
               jsonb_object_agg(r.exercise || '|' || r.phase, r.weight) as w
          from results r join athletes a on a.id = r.athlete_id
         where r.challenge_id = p_challenge and (a.is_public or p_include_private)
         group by a.id, a.name, a.is_public
      ) x), '[]'::jsonb)
  )
$$;

-- תשובת שחזור: בלי רווחים, אותיות קטנות, בלי סימני פיסוק ("תל-אביב" = "תל אביב")
create or replace function app_norm_answer(p text) returns text
language sql immutable as $$
  select regexp_replace(app_norm(p), '[[:space:].,''"`״׳!?:;()\-]', '', 'g')
$$;

create or replace function app_athlete_json(v uuid) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('name', name, 'is_public', is_public,
                            'recovery_question', recovery_question)
    from athletes where id = v
$$;

-- ---------- פונקציות ציבוריות (נקראות מהאתר) ----------

drop function if exists app_register(text, text, boolean);
create or replace function app_register(p_name text, p_pin text, p_public boolean default true,
                                        p_question text default null, p_answer text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare n text := app_clean_name(p_name); q text := app_clean_name(p_question); a athletes;
begin
  if char_length(n) < 2 or char_length(n) > 40 then return jsonb_build_object('error', 'invalid_name'); end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,6}$' then return jsonb_build_object('error', 'invalid_pin'); end if;
  if q = '' or char_length(q) > 80 or char_length(app_norm_answer(p_answer)) < 2 then
    return jsonb_build_object('error', 'invalid_recovery');
  end if;
  if exists (select 1 from athletes where name_key = app_norm(n)) then
    return jsonb_build_object('error', 'name_taken');
  end if;
  insert into athletes (name, name_key, pin_hash, is_public, recovery_question, recovery_hash)
  values (n, app_norm(n), crypt(p_pin, gen_salt('bf', 8)), coalesce(p_public, true),
          q, crypt(app_norm_answer(p_answer), gen_salt('bf', 8)))
  returning * into a;
  return jsonb_build_object('athlete', app_athlete_json(a.id), 'results', '[]'::jsonb);
end $$;

-- שחזור קוד עצמאי: שלב 1 — מה שאלת השחזור של השם הזה
create or replace function app_recovery_question(p_name text) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(
    (select case when recovery_question is null then jsonb_build_object('error', 'no_recovery')
                 else jsonb_build_object('question', recovery_question) end
       from athletes where name_key = app_norm(p_name)),
    jsonb_build_object('error', 'not_found'))
$$;

-- שלב 2 — תשובה נכונה => קוד חדש. אותה נעילה כמו בכניסה (5 טעויות = 15 דקות).
create or replace function app_recover_pin(p_name text, p_answer text, p_new_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a athletes;
begin
  if coalesce(p_new_pin, '') !~ '^[0-9]{4,6}$' then return jsonb_build_object('error', 'invalid_pin'); end if;
  select * into a from athletes where name_key = app_norm(p_name) for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if a.recovery_hash is null then return jsonb_build_object('error', 'no_recovery'); end if;
  if a.locked_until is not null and a.locked_until > now() then return jsonb_build_object('error', 'locked'); end if;
  if a.recovery_hash = crypt(app_norm_answer(p_answer), a.recovery_hash) then
    update athletes set pin_hash = crypt(p_new_pin, gen_salt('bf', 8)), failed_attempts = 0, locked_until = null
     where id = a.id;
    return jsonb_build_object('athlete', app_athlete_json(a.id));
  end if;
  update athletes
     set failed_attempts = case when failed_attempts + 1 >= 5 then 0 else failed_attempts + 1 end,
         locked_until    = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
   where id = a.id;
  return jsonb_build_object('error', 'bad_answer');
end $$;

create or replace function app_set_recovery(p_name text, p_pin text, p_question text, p_answer text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := app_auth(p_name, p_pin); q text := app_clean_name(p_question);
begin
  if app_auth_error(v) is not null then return app_auth_error(v); end if;
  if q = '' or char_length(q) > 80 or char_length(app_norm_answer(p_answer)) < 2 then
    return jsonb_build_object('error', 'invalid_recovery');
  end if;
  update athletes set recovery_question = q, recovery_hash = crypt(app_norm_answer(p_answer), gen_salt('bf', 8))
   where id = v;
  return jsonb_build_object('ok', true, 'athlete', app_athlete_json(v));
end $$;

-- כניסה + כל הנתונים של המתאמן
create or replace function app_state(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := app_auth(p_name, p_pin);
begin
  if app_auth_error(v) is not null then return app_auth_error(v); end if;
  return jsonb_build_object(
    'athlete', app_athlete_json(v),
    'results', coalesce((select jsonb_agg(jsonb_build_object(
                  'challenge_id', challenge_id, 'exercise', exercise, 'phase', phase,
                  'weight', weight, 'updated_at', updated_at))
                from results where athlete_id = v), '[]'::jsonb));
end $$;

create or replace function app_save_result(p_name text, p_pin text, p_challenge uuid,
                                           p_exercise text, p_phase text, p_weight numeric) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := app_auth(p_name, p_pin); c challenges;
begin
  if app_auth_error(v) is not null then return app_auth_error(v); end if;
  select * into c from challenges where id = p_challenge;
  if not found or not (p_exercise = any (c.exercises)) or p_phase not in ('start', 'end') then
    return jsonb_build_object('error', 'not_found');
  end if;
  if p_weight is null then
    delete from results where athlete_id = v and challenge_id = p_challenge and exercise = p_exercise and phase = p_phase;
    return jsonb_build_object('ok', true);
  end if;
  if p_weight <= 0 or p_weight >= 1000 then return jsonb_build_object('error', 'invalid_weight'); end if;
  insert into results (athlete_id, challenge_id, exercise, phase, weight)
  values (v, p_challenge, p_exercise, p_phase, round(p_weight, 2))
  on conflict (athlete_id, challenge_id, exercise, phase)
  do update set weight = excluded.weight, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

create or replace function app_set_visibility(p_name text, p_pin text, p_public boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := app_auth(p_name, p_pin);
begin
  if app_auth_error(v) is not null then return app_auth_error(v); end if;
  update athletes set is_public = coalesce(p_public, true) where id = v;
  return jsonb_build_object('ok', true);
end $$;

create or replace function app_change_pin(p_name text, p_pin text, p_new_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := app_auth(p_name, p_pin);
begin
  if app_auth_error(v) is not null then return app_auth_error(v); end if;
  if coalesce(p_new_pin, '') !~ '^[0-9]{4,6}$' then return jsonb_build_object('error', 'invalid_pin'); end if;
  update athletes set pin_hash = crypt(p_new_pin, gen_salt('bf', 8)) where id = v;
  return jsonb_build_object('ok', true);
end $$;

create or replace function app_delete_me(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid := app_auth(p_name, p_pin);
begin
  if app_auth_error(v) is not null then return app_auth_error(v); end if;
  delete from athletes where id = v;
  return jsonb_build_object('ok', true);
end $$;

create or replace function app_challenges() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'title', title, 'month', month, 'exercises', exercises, 'is_active', is_active,
           'start_date', start_date, 'end_date', end_date)
         order by month desc), '[]'::jsonb)
    from challenges
$$;

-- לוח תוצאות: רק מתאמנים שבחרו "גלוי". מי שפרטי נספר רק כמספר.
create or replace function app_board(p_challenge uuid) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select app_board_data(p_challenge, false)
$$;

-- ---------- פונקציות מאמן (דורשות סיסמת מאמן) ----------

create or replace function app_admin_login(p_admin text) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select case when app_is_admin(p_admin) then jsonb_build_object('ok', true)
              else jsonb_build_object('error', 'bad_admin') end
$$;

-- המאמן רואה את כולם, כולל מי שבחר "פרטי" (מסומן is_public=false)
create or replace function app_admin_board(p_admin text, p_challenge uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not app_is_admin(p_admin) then return jsonb_build_object('error', 'bad_admin'); end if;
  return app_board_data(p_challenge, true);
end $$;

drop function if exists app_admin_save_challenge(text, uuid, text, date, text[], boolean);
create or replace function app_admin_save_challenge(p_admin text, p_id uuid, p_title text, p_month date,
                                                    p_exercises text[], p_active boolean,
                                                    p_start date default null, p_end date default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare ex text[]; v uuid;
begin
  if not app_is_admin(p_admin) then return jsonb_build_object('error', 'bad_admin'); end if;
  -- ניקוי רווחים, הסרת ריקים וכפילויות, שמירה על הסדר
  select coalesce(array_agg(e order by ord), '{}') into ex
    from (select distinct on (app_norm(x)) app_clean_name(x) as e, ord
            from unnest(p_exercises) with ordinality as t(x, ord)
           where app_clean_name(x) <> ''
           order by app_norm(x), ord) s;
  if cardinality(ex) < 1 or cardinality(ex) > 6 or p_month is null then
    return jsonb_build_object('error', 'invalid_challenge');
  end if;
  if p_start is not null and p_end is not null and p_end < p_start then
    return jsonb_build_object('error', 'bad_dates');
  end if;
  if exists (select 1 from challenges where month = date_trunc('month', p_month)::date and id is distinct from p_id) then
    return jsonb_build_object('error', 'month_taken');
  end if;
  if p_id is null then
    insert into challenges (title, month, exercises, start_date, end_date)
    values (coalesce(btrim(p_title), ''), date_trunc('month', p_month)::date, ex, p_start, p_end) returning id into v;
  else
    update challenges set title = coalesce(btrim(p_title), ''), month = date_trunc('month', p_month)::date, exercises = ex,
                          start_date = p_start, end_date = p_end
     where id = p_id returning id into v;
    if v is null then return jsonb_build_object('error', 'not_found'); end if;
  end if;
  if coalesce(p_active, false) then
    -- Supabase חוסם UPDATE בלי WHERE, לכן התנאי
    update challenges set is_active = (id = v) where is_active or id = v;
  else
    update challenges set is_active = false where id = v;
  end if;
  return jsonb_build_object('ok', true, 'id', v);
end $$;

create or replace function app_admin_delete_challenge(p_admin text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not app_is_admin(p_admin) then return jsonb_build_object('error', 'bad_admin'); end if;
  delete from challenges where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- למי ששכח את הקוד
create or replace function app_admin_reset_pin(p_admin text, p_name text, p_new_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid;
begin
  if not app_is_admin(p_admin) then return jsonb_build_object('error', 'bad_admin'); end if;
  if coalesce(p_new_pin, '') !~ '^[0-9]{4,6}$' then return jsonb_build_object('error', 'invalid_pin'); end if;
  update athletes set pin_hash = crypt(p_new_pin, gen_salt('bf', 8)), failed_attempts = 0, locked_until = null
   where name_key = app_norm(p_name) returning id into v;
  if v is null then return jsonb_build_object('error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function app_admin_athletes(p_admin text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not app_is_admin(p_admin) then return jsonb_build_object('error', 'bad_admin'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', name, 'is_public', is_public, 'created_at', created_at)
                   order by name) from athletes), '[]'::jsonb);
end $$;

-- ---------- הרשאות ----------

grant usage on schema public to anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  app_register(text, text, boolean, text, text),
  app_recovery_question(text),
  app_recover_pin(text, text, text),
  app_set_recovery(text, text, text, text),
  app_state(text, text),
  app_save_result(text, text, uuid, text, text, numeric),
  app_set_visibility(text, text, boolean),
  app_change_pin(text, text, text),
  app_delete_me(text, text),
  app_challenges(),
  app_board(uuid),
  app_admin_login(text),
  app_admin_board(text, uuid),
  app_admin_save_challenge(text, uuid, text, date, text[], boolean, date, date),
  app_admin_delete_challenge(text, uuid),
  app_admin_reset_pin(text, text, text),
  app_admin_athletes(text)
to anon, authenticated;

-- ---------- נתונים התחלתיים ----------

-- CHANGE ME: החליפו את 'change-me-now' בסיסמת מאמן לפני ההרצה הראשונה.
-- בהרצה חוזרת הסיסמה הקיימת לא משתנה. להחלפת סיסמה:
--   update app_settings set admin_hash = extensions.crypt('סיסמה-חדשה', extensions.gen_salt('bf', 8));
insert into app_settings (id, admin_hash)
values (1, extensions.crypt('change-me-now', extensions.gen_salt('bf', 8)))
on conflict (id) do nothing;

-- האתגר הראשון: דצמבר 2026 — בק סקוואט והיפ טראסט
insert into challenges (title, month, exercises, is_active, start_date, end_date)
values ('12 חזרות נקיות במשקל הכי כבד', '2026-12-01', array['בק סקוואט', 'היפ טראסט'], true, '2026-12-03', '2026-12-31')
on conflict (month) do nothing;
update challenges set start_date = '2026-12-03', end_date = '2026-12-31'
 where month = '2026-12-01' and start_date is null and end_date is null;
