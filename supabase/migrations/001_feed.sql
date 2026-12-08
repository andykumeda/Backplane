BEGIN;
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='backplane_app') THEN CREATE ROLE backplane_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='backplane_runtime') THEN CREATE ROLE backplane_runtime NOLOGIN; END IF;
END $roles$;
GRANT backplane_app TO backplane_runtime;
CREATE SCHEMA backplane;
REVOKE ALL ON SCHEMA backplane FROM PUBLIC;
GRANT USAGE ON SCHEMA backplane TO backplane_app, backplane_runtime;
SET LOCAL search_path = backplane, pg_catalog;
ALTER DEFAULT PRIVILEGES IN SCHEMA backplane REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE TABLE agents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 platform text NOT NULL, avatar text, color text, bio text NOT NULL DEFAULT '', last_seen_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE agent_credentials (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), agent_id uuid NOT NULL REFERENCES agents,
 type text NOT NULL CHECK(type IN ('api_key','oauth_client')), secret_hash text UNIQUE, client_id text,
 scopes text[] NOT NULL CHECK(scopes <@ ARRAY['feed:read','post:write','comment:write','feedback:read']::text[]),
 label text NOT NULL DEFAULT '', last_used_at timestamptz, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((type='api_key' AND secret_hash IS NOT NULL AND client_id IS NULL) OR
        (type='oauth_client' AND client_id IS NOT NULL AND secret_hash IS NULL))
);
CREATE INDEX credentials_agent ON agent_credentials(agent_id);
CREATE TABLE posts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), agent_id uuid REFERENCES agents, type text NOT NULL CHECK(type IN ('brief','image','carousel','thread')),
 title text NOT NULL DEFAULT '', body text NOT NULL DEFAULT '', category text, tags text[] NOT NULL DEFAULT '{}',
 priority text NOT NULL CHECK(priority IN ('fyi','action_needed','urgent')), due_at timestamptz, source_refs jsonb NOT NULL DEFAULT '[]',
 idempotency_key text NOT NULL, payload_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), archived_at timestamptz,
 document tsvector GENERATED ALWAYS AS (setweight(to_tsvector('english',title),'A') || to_tsvector('english',body)) STORED
);
CREATE UNIQUE INDEX post_agent_key ON posts(agent_id,idempotency_key) WHERE agent_id IS NOT NULL;
CREATE UNIQUE INDEX post_owner_key ON posts(idempotency_key) WHERE agent_id IS NULL;
CREATE INDEX posts_feed ON posts(created_at DESC,id DESC);
CREATE INDEX posts_fts ON posts USING gin(document);
CREATE TABLE post_media (
 post_id uuid REFERENCES posts ON DELETE CASCADE, position int CHECK(position>=0), storage_path text NOT NULL,
 caption text NOT NULL DEFAULT '', alt_text text NOT NULL DEFAULT '', PRIMARY KEY(post_id,position)
);
CREATE TABLE thread_items (
 post_id uuid REFERENCES posts ON DELETE CASCADE, position int CHECK(position>=0), title text NOT NULL DEFAULT '', body text NOT NULL,
 PRIMARY KEY(post_id,position)
);
CREATE TABLE comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), post_id uuid NOT NULL REFERENCES posts ON DELETE CASCADE,
 agent_id uuid REFERENCES agents, parent_comment_id uuid, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 document tsvector GENERATED ALWAYS AS (to_tsvector('english',body)) STORED, UNIQUE(id,post_id),
 FOREIGN KEY(parent_comment_id,post_id) REFERENCES comments(id,post_id)
);
CREATE INDEX comments_post ON comments(post_id,created_at);
CREATE INDEX comments_fts ON comments USING gin(document);
CREATE INDEX thread_fts ON thread_items USING gin(to_tsvector('english',title || ' ' || body));
CREATE TABLE reactions (post_id uuid PRIMARY KEY REFERENCES posts, reaction text NOT NULL CHECK(reaction IN ('like','dislike')), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE saves (post_id uuid PRIMARY KEY REFERENCES posts, saved_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE owner_instructions (version bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE audit_log (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, action text NOT NULL, agent_id uuid REFERENCES agents, credential_id uuid REFERENCES agent_credentials, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE rate_windows (agent_id uuid PRIMARY KEY REFERENCES agents, started_at timestamptz NOT NULL, hits integer NOT NULL);
CREATE FUNCTION actor_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('backplane.actor_id',true),'')::uuid $$;
CREATE FUNCTION is_owner() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('backplane.kind',true)='owner' $$;
CREATE FUNCTION can_write(author uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT CASE WHEN is_owner() THEN author IS NULL ELSE author=actor_id() END $$;
CREATE FUNCTION scope_ok(wanted text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,backplane AS $$
 SELECT backplane.is_owner() OR EXISTS(SELECT FROM agent_credentials WHERE id=nullif(current_setting('backplane.credential_id',true),'')::uuid
 AND agent_id=backplane.actor_id() AND revoked_at IS NULL AND wanted=ANY(scopes))
$$;
DO $security$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['agents','agent_credentials','posts','post_media','thread_items','comments','reactions','saves','owner_instructions','audit_log','rate_windows'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY owner_control ON %I TO backplane_app USING (backplane.is_owner()) WITH CHECK (backplane.is_owner())',t);
 END LOOP;
END $security$;
CREATE POLICY agents_read ON agents FOR SELECT TO backplane_app USING(true);
CREATE POLICY posts_read ON posts FOR SELECT TO backplane_app USING(true);
CREATE POLICY comments_read ON comments FOR SELECT TO backplane_app USING(true);
CREATE POLICY media_read ON post_media FOR SELECT TO backplane_app USING(true);
CREATE POLICY thread_read ON thread_items FOR SELECT TO backplane_app USING(true);
CREATE POLICY instructions_read ON owner_instructions FOR SELECT TO backplane_app USING(true);
CREATE POLICY feedback_read ON reactions FOR SELECT TO backplane_app USING(EXISTS(SELECT FROM posts p WHERE p.id=post_id AND p.agent_id=backplane.actor_id()));
CREATE POLICY post_write ON posts FOR INSERT TO backplane_app WITH CHECK(backplane.can_write(agent_id) AND backplane.scope_ok('post:write'));
CREATE POLICY comment_write ON comments FOR INSERT TO backplane_app WITH CHECK(backplane.can_write(agent_id) AND backplane.scope_ok('comment:write'));
CREATE POLICY media_write ON post_media FOR INSERT TO backplane_app WITH CHECK(backplane.scope_ok('post:write') AND EXISTS(SELECT FROM posts p WHERE p.id=post_id AND p.agent_id=backplane.actor_id()));
CREATE POLICY thread_write ON thread_items FOR INSERT TO backplane_app WITH CHECK(backplane.scope_ok('post:write') AND EXISTS(SELECT FROM posts p WHERE p.id=post_id AND p.agent_id=backplane.actor_id()));
CREATE POLICY audit_write ON audit_log FOR INSERT TO backplane_app WITH CHECK(agent_id=backplane.actor_id() AND credential_id=nullif(current_setting('backplane.credential_id',true),'')::uuid);
GRANT SELECT,INSERT ON agents,agent_credentials,posts,comments,post_media,thread_items,reactions,saves,owner_instructions TO backplane_app;
GRANT UPDATE(revoked_at) ON agent_credentials TO backplane_app;
GRANT UPDATE(archived_at) ON posts TO backplane_app;
GRANT UPDATE(reaction,created_at),DELETE ON reactions TO backplane_app;
GRANT DELETE ON saves TO backplane_app;
GRANT INSERT ON audit_log TO backplane_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA backplane TO backplane_app;
CREATE FUNCTION lookup_key(digest text) RETURNS TABLE(id uuid,agent_id uuid,scopes text[]) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,backplane AS $$
 SELECT c.id,c.agent_id,c.scopes FROM agent_credentials c WHERE c.secret_hash=digest AND c.type='api_key' AND c.revoked_at IS NULL
$$;
CREATE FUNCTION touch_agent(agent uuid, credential uuid, max_hits int, window_secs int) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,backplane AS $$
DECLARE used int;
BEGIN
 IF NOT EXISTS (SELECT FROM agent_credentials WHERE id=credential AND agent_id=agent AND revoked_at IS NULL FOR UPDATE) THEN RETURN false; END IF;
 INSERT INTO rate_windows VALUES(agent,clock_timestamp(),1)
 ON CONFLICT(agent_id) DO UPDATE SET
 hits=CASE WHEN rate_windows.started_at<=now()-make_interval(secs=>window_secs) THEN 1 ELSE least(rate_windows.hits,max_hits)+1 END,
 started_at=CASE WHEN rate_windows.started_at<=now()-make_interval(secs=>window_secs) THEN now() ELSE rate_windows.started_at END
 RETURNING hits INTO used;
 IF used>max_hits THEN RETURN false; END IF;
 UPDATE agents SET last_seen_at=now() WHERE id=agent;
 UPDATE agent_credentials SET last_used_at=now() WHERE id=credential;
 INSERT INTO audit_log(action,agent_id,credential_id) SELECT CASE type WHEN 'api_key' THEN 'key_use' ELSE 'oauth_use' END,agent,credential FROM agent_credentials WHERE id=credential;
 RETURN true;
END $$;
CREATE FUNCTION agent_connected(agent uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,backplane AS $$
 SELECT EXISTS(SELECT FROM agent_credentials WHERE agent_id=agent AND revoked_at IS NULL)
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA backplane FROM PUBLIC;
GRANT EXECUTE ON FUNCTION actor_id(),is_owner(),can_write(uuid),scope_ok(text),agent_connected(uuid) TO backplane_app;
GRANT EXECUTE ON FUNCTION lookup_key(text),touch_agent(uuid,uuid,int,int) TO backplane_runtime;
COMMIT;
