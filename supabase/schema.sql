-- ════════════════════════════════════════════════════════════════════════
--  Linz Compass Analytics — Supabase schema
--  Paste this whole file into Supabase → SQL Editor → Run.
--  Safe to run again (idempotent).
--
--  Privacy design
--  • No cookies, no localStorage on visitors' devices (the tracker stores nothing).
--  • IP addresses are NEVER saved. They are only used, inside lc_track(), to build a
--    daily visitor hash:  sha256(daily_random_salt + ip + user_agent).
--    The salt is replaced every day and the old one deleted, so yesterday's hashes
--    can no longer be linked to anyone and a visitor can't be followed across days.
--  • Only coarse data is kept: page path, referrer domain, device class, language,
--    approximate country (from the browser time zone), click target and position.
--  • Events older than 13 months are deleted automatically.
--  • Live presence (lc_live) keeps only hash + current page + last-seen time, deleted after 10 minutes.
--  • Visitors' browsers can only CALL lc_track(); they can't read anything.
--    The statistics are only returned to someone who knows the secret read key.
-- ════════════════════════════════════════════════════════════════════════

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.lc_events (
  id          bigint generated always as identity primary key,
  ts          timestamptz not null default now(),
  type        text not null check (type in ('pageview', 'click', 'leave')),
  path        text not null,
  title       text,
  referrer    text,          -- external domain or 'Direct'; only on the first page of a visit
  device      text,          -- mobile | tablet | desktop
  lang        text,          -- 2-letter browser language
  country     text,          -- approximate, from time zone
  name        text,          -- click: element label / data-track name (null = plain click, heatmap only)
  target      text,          -- click: link path or outbound domain
  x           real,          -- click position, 0..1 of page width
  y           real,          -- click position, px from the top of the page
  vw          int,           -- viewport width in px (for heatmap)
  duration_ms int,           -- leave: visible time on the page
  visitor     text not null  -- daily-salted hash, see above
);
create index if not exists lc_events_ts_idx      on public.lc_events (ts);
create index if not exists lc_events_type_ts_idx on public.lc_events (type, ts);
create index if not exists lc_events_path_idx    on public.lc_events (path, type, ts);

create table if not exists public.lc_salts    (day date primary key, salt text not null);
create table if not exists public.lc_settings (key text primary key, value text not null);
-- Live visitors: one row per visitor (daily hash), overwritten by heartbeats, removed after 10 minutes.
create table if not exists public.lc_live (visitor text primary key, path text not null, seen timestamptz not null default now());

alter table public.lc_events   enable row level security;
alter table public.lc_salts    enable row level security;
alter table public.lc_settings enable row level security;
alter table public.lc_live     enable row level security;
-- No policies on purpose: the public API key can't read or write these tables directly.
revoke all on public.lc_events, public.lc_salts, public.lc_settings, public.lc_live from anon, authenticated;

-- Secret key that unlocks the statistics (shown at the end of this script).
insert into public.lc_settings (key, value)
values ('read_key', encode(extensions.gen_random_bytes(18), 'hex'))
on conflict (key) do nothing;

-- ─────────────────────────── write: called by the tracker ───────────────────────────
create or replace function public.lc_track(e jsonb)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  h   json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  ip  text := trim(split_part(coalesce(h->>'x-forwarded-for', h->>'x-real-ip', ''), ',', 1));
  ua  text := coalesce(h->>'user-agent', '');
  d   date := (now() at time zone 'Europe/Vienna')::date;
  t   text := e->>'type';
  s   text;
  v   text;
begin
  if t is null or t not in ('pageview', 'click', 'leave', 'ping') then return; end if;
  if coalesce(e->>'path', '') = '' then return; end if;
  if ua ~* '(bot|crawl|spider|slurp|headless|lighthouse|preview)' then return; end if;

  select salt into s from lc_salts where day = d;
  if s is null then
    delete from lc_salts where day < d;                       -- forget yesterday's salt
    insert into lc_salts (day, salt) values (d, encode(gen_random_bytes(32), 'hex'))
    on conflict (day) do nothing;
    select salt into s from lc_salts where day = d;
  end if;
  v := left(encode(digest(s || ip || ua, 'sha256'), 'hex'), 32);

  -- live presence: heartbeat / any event marks the visitor as on the site; leaving removes them
  if t = 'leave' then
    delete from lc_live where visitor = v;
  else
    insert into lc_live (visitor, path, seen) values (v, left(e->>'path', 300), now())
    on conflict (visitor) do update set path = excluded.path, seen = excluded.seen;
  end if;
  if t = 'ping' then return; end if;                          -- heartbeats are not stored as events

  insert into lc_events (type, path, title, referrer, device, lang, country, name, target, x, y, vw, duration_ms, visitor)
  values (
    t,
    left(e->>'path', 300),
    left(e->>'title', 200),
    left(e->>'referrer', 200),
    left(e->>'device', 10),
    left(e->>'lang', 8),
    left(e->>'country', 60),
    left(nullif(trim(e->>'name'), ''), 120),
    left(e->>'target', 300),
    case when t = 'click' then least(greatest((e->>'x')::real, 0), 1) end,
    case when t = 'click' then least(greatest((e->>'y')::real, 0), 100000) end,
    nullif(e->>'vw', '')::int,
    case when t = 'leave' then least(greatest((e->>'duration_ms')::int, 0), 3600000) end,
    v
  );

  if random() < 0.002 then                                    -- data minimisation
    delete from lc_events where ts < now() - interval '13 months';
  end if;
  if random() < 0.05 then
    delete from lc_live where seen < now() - interval '10 minutes';
  end if;
exception when others then
  return;                                                     -- never error on bad input
end;
$$;

-- ─────────────────────────── read helpers (not callable from outside) ───────────────────────────
create or replace function public.lc_series(p_from date, p_to date)
returns jsonb
language sql
stable
set search_path = public
as $$
  with days as (
    select generate_series(p_from, p_to, interval '1 day')::date as day
  ),
  ev as (
    select type, visitor, name, duration_ms, (ts at time zone 'Europe/Vienna')::date as day
    from lc_events
    where ts >= (p_from::timestamp at time zone 'Europe/Vienna')
      and ts <  ((p_to + 1)::timestamp at time zone 'Europe/Vienna')
  ),
  per_visitor as (
    select day, visitor,
           count(*) filter (where type = 'pageview') as pvs,
           sum(duration_ms) filter (where type = 'leave') as dur
    from ev group by day, visitor
  ),
  agg as (
    select day,
           count(*) filter (where pvs > 0)                                   as visitors,
           coalesce(sum(pvs), 0)                                             as pageviews,
           coalesce(avg(dur) filter (where pvs > 0 and dur is not null), 0) / 1000.0 as duration,
           coalesce(avg((pvs = 1)::int) filter (where pvs > 0), 0)           as bounce
    from per_visitor group by day
  ),
  cl as (
    select day, count(*) as clicks from ev where type = 'click' and name is not null group by day
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'date',      to_char(d.day, 'YYYY-MM-DD'),
           'visitors',  coalesce(a.visitors, 0),
           'pageviews', coalesce(a.pageviews, 0),
           'sessions',  coalesce(a.visitors, 0),
           'clicks',    coalesce(c.clicks, 0),
           'duration',  round(coalesce(a.duration, 0)::numeric, 1),
           'bounce',    round(coalesce(a.bounce, 0)::numeric, 4)
         ) order by d.day), '[]'::jsonb)
  from days d
  left join agg a on a.day = d.day
  left join cl  c on c.day = d.day;
$$;

-- ─────────────────────────── read: called by the dashboard ───────────────────────────
create or replace function public.lc_stats(p_from date, p_to date, p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n    int  := p_to - p_from + 1;
  t0   timestamptz := (p_from::timestamp at time zone 'Europe/Vienna');
  t1   timestamptz := ((p_to + 1)::timestamp at time zone 'Europe/Vienna');
  res  jsonb;
begin
  if p_key is null or p_key is distinct from (select value from lc_settings where key = 'read_key') then
    raise exception 'invalid read key' using errcode = '28000';
  end if;
  if n < 1 or n > 400 then raise exception 'range must be 1..400 days'; end if;

  with ev as (
    select *, (ts at time zone 'Europe/Vienna') as lts, (ts at time zone 'Europe/Vienna')::date as day
    from lc_events where ts >= t0 and ts < t1
  ),
  pv as (select * from ev where type = 'pageview')
  select jsonb_build_object(
    'series',         lc_series(p_from, p_to),
    'previousSeries', lc_series(p_from - n, p_from - 1),
    'pages', (select coalesce(jsonb_agg(x order by (x->>'views')::int desc), '[]') from (
        select jsonb_build_object('path', p.path, 'title', p.title, 'views', p.views, 'visitors', p.visitors,
                                  'avgTime', round(coalesce(t.avg_ms, 0) / 1000.0, 1)) as x
        from (select path, coalesce(max(title), path) as title, count(*) as views,
                     count(distinct (day, visitor)) as visitors
              from pv group by path order by views desc limit 20) p
        left join (select path, avg(ms) as avg_ms
                   from (select path, day, visitor, sum(duration_ms) as ms from ev
                         where type = 'leave' group by 1, 2, 3) z
                   group by path) t on t.path = p.path) q),
    'referrers', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', value) order by value desc), '[]') from (
        select referrer as name, count(distinct (day, visitor)) as value from pv
        where referrer is not null group by referrer order by value desc limit 12) q),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'page', page, 'value', value) order by value desc), '[]') from (
        select name, mode() within group (order by path) as page, count(*) as value from ev
        where type = 'click' and name is not null group by name order by value desc limit 15) q),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('name', initcap(name), 'value', value) order by value desc), '[]') from (
        select coalesce(device, 'unknown') as name, count(distinct (day, visitor)) as value from pv group by 1) q),
    'countries', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', value) order by value desc), '[]') from (
        select coalesce(country, 'Other') as name, count(distinct (day, visitor)) as value from pv group by 1 order by value desc limit 12) q),
    'languages', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', value) order by value desc), '[]') from (
        select coalesce(lang, '?') as name, count(distinct (day, visitor)) as value from pv group by 1 order by value desc limit 10) q),
    'hours', (select jsonb_agg(row_arr order by dw) from (
        select g.dw, jsonb_agg(coalesce(c.value, 0) order by g.hr) as row_arr
        from (select dw, hr from generate_series(0, 6) dw, generate_series(0, 23) hr) g
        left join (select (extract(isodow from lts)::int - 1) as dw, extract(hour from lts)::int as hr,
                          count(distinct (day, visitor)) as value
                   from pv group by 1, 2) c on c.dw = g.dw and c.hr = g.hr
        group by g.dw) q),
    'clickPages', (select coalesce(jsonb_agg(jsonb_build_object('path', path, 'value', value) order by value desc), '[]') from (
        select path, count(*) as value from ev where type = 'click' group by path order by value desc limit 12) q),
    'activeNow', (select count(*) from lc_live where seen > now() - interval '90 seconds')
  ) into res;
  return res;
end;
$$;

-- Click positions for the click-map overlay on a page.
create or replace function public.lc_clicks(p_path text, p_days int, p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_key is null or p_key is distinct from (select value from lc_settings where key = 'read_key') then
    raise exception 'invalid read key' using errcode = '28000';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_array(round(x::numeric, 4), round(y::numeric), vw)), '[]')
          from (select x, y, vw from lc_events
                where type = 'click' and path = p_path and x is not null
                  and ts > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 400))
                order by ts desc limit 5000) q);
end;
$$;

-- Live visitors right now (polled by the dashboard every 15 s).
create or replace function public.lc_live_now(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_key is null or p_key is distinct from (select value from lc_settings where key = 'read_key') then
    raise exception 'invalid read key' using errcode = '28000';
  end if;
  return (
    with l as (select path from lc_live where seen > now() - interval '90 seconds')
    select jsonb_build_object(
      'count', (select count(*) from l),
      'pages', (select coalesce(jsonb_agg(jsonb_build_object('path', path, 'value', n) order by n desc, path), '[]')
                from (select path, count(*) as n from l group by path) q),
      'at', now())
  );
end;
$$;

-- ─────────────────────────── permissions ───────────────────────────
revoke all on function public.lc_track(jsonb)                from public, anon, authenticated;
revoke all on function public.lc_series(date, date)          from public, anon, authenticated;
revoke all on function public.lc_stats(date, date, text)     from public, anon, authenticated;
revoke all on function public.lc_clicks(text, int, text)     from public, anon, authenticated;
revoke all on function public.lc_live_now(text)              from public, anon, authenticated;
grant execute on function public.lc_track(jsonb)             to anon, authenticated;
grant execute on function public.lc_stats(date, date, text)  to anon, authenticated;
grant execute on function public.lc_clicks(text, int, text)  to anon, authenticated;
grant execute on function public.lc_live_now(text)           to anon, authenticated;

-- ─────────────────────────── your read key ───────────────────────────
-- Copy this value. You'll paste it into the dashboard once (it is kept only in your browser).
select value as your_read_key from public.lc_settings where key = 'read_key';
