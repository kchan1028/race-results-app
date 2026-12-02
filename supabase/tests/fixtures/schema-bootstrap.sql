create role anon;
create role authenticated;
create role service_role bypassrls;
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;

-- Disposable Postgres starts without Supabase Auth. Model the user key and session subject.
create schema auth;
create table auth.users (id uuid primary key);

create function auth.uid()
returns uuid
language sql
stable
set search_path = ''
as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
$$;
