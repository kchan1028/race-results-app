create role anon;
create role authenticated;
create role service_role bypassrls;
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;

-- Disposable Postgres starts without Supabase Auth. Model only the user primary key.
create schema auth;
create table auth.users (id uuid primary key);
