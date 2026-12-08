begin;
create table backplane.oauth_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  redirect_uris text[] not null,
  auth_method text not null check (auth_method in ('none','client_secret_basic','client_secret_post')),
  secret_hash text,
  grants text[] not null,
  scopes text[] not null,
  created_at timestamptz not null default now()
);
create table backplane.oauth_codes (
  hash text primary key,
  credential_id uuid not null references backplane.agent_credentials(id) on delete cascade,
  redirect_uri text not null,
  challenge text not null,
  resource text not null,
  expires_at timestamptz not null
);
create table backplane.oauth_tokens (
  access_hash text primary key,
  refresh_hash text not null unique,
  credential_id uuid not null references backplane.agent_credentials(id) on delete cascade,
  scopes text[] not null,
  resource text not null,
  access_expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  rotated_at timestamptz
);
create index oauth_tokens_credential on backplane.oauth_tokens(credential_id);
create index oauth_clients_created on backplane.oauth_clients(created_at);
alter table backplane.oauth_clients enable row level security;
alter table backplane.oauth_codes enable row level security;
alter table backplane.oauth_tokens enable row level security;
grant select, insert, delete on backplane.oauth_clients, backplane.oauth_codes to backplane_runtime;
grant update(expires_at) on backplane.oauth_codes to backplane_runtime;
grant select, insert, update, delete on backplane.oauth_tokens to backplane_runtime;
create policy oauth_backend_clients on backplane.oauth_clients to backplane_runtime using (true) with check (true);
create policy oauth_backend_codes on backplane.oauth_codes to backplane_runtime using (true) with check (true);
create policy oauth_backend_tokens on backplane.oauth_tokens to backplane_runtime using (true) with check (true);
grant select on backplane.oauth_clients to backplane_app;
grant insert on backplane.oauth_codes to backplane_app;
create policy consent_reads_client on backplane.oauth_clients for select to backplane_app using (current_setting('backplane.kind',true)='owner');
create policy consent_issues_code on backplane.oauth_codes for insert to backplane_app with check (current_setting('backplane.kind',true)='owner');

-- Token exchange starts before an application actor exists. Expose only active OAuth grants.
create function backplane.oauth_grant(grant_id uuid)
returns table(agent_id uuid, client_id text, scopes text[])
language sql stable security definer set search_path = pg_catalog,backplane as $$
  select g.agent_id, g.client_id, g.scopes from backplane.agent_credentials g
  where g.id = grant_id and g.type='oauth_client' and g.revoked_at is null
$$;
create function backplane.oauth_revoke(grant_id uuid)
returns void language sql security definer set search_path = pg_catalog,backplane as $$
  with revoked as (
    update backplane.agent_credentials set revoked_at=now()
    where id=grant_id and type='oauth_client' and revoked_at is null returning agent_id,id
  ) insert into backplane.audit_log(action,agent_id,credential_id) select 'oauth.revoke',agent_id,id from revoked
$$;
create function backplane.oauth_use(grant_id uuid, activity text)
returns void language sql security definer set search_path = pg_catalog,backplane as $$
  with used as (
    update backplane.agent_credentials set last_used_at=now()
    where id=grant_id and type='oauth_client' and revoked_at is null returning agent_id,id
  ), seen as (
    update backplane.agents a set last_seen_at=now() from used u where a.id=u.agent_id
  ) insert into backplane.audit_log(action,agent_id,credential_id) select activity,agent_id,id from used
$$;
revoke all on function backplane.oauth_grant(uuid), backplane.oauth_revoke(uuid), backplane.oauth_use(uuid,text) from public;
grant execute on function backplane.oauth_grant(uuid), backplane.oauth_revoke(uuid), backplane.oauth_use(uuid,text) to backplane_runtime;
commit;
