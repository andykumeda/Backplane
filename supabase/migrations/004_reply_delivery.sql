BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='backplane_reply_worker') THEN
    CREATE ROLE backplane_reply_worker NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA backplane TO backplane_reply_worker;

-- Enrollment is explicit. Revoking the connector also stops future deliveries.
CREATE TABLE backplane.reply_targets (
  credential_id uuid PRIMARY KEY REFERENCES backplane.agent_credentials(id)
);
ALTER TABLE backplane.reply_targets ENABLE ROW LEVEL SECURITY;

CREATE TABLE backplane.reply_deliveries (
  comment_id uuid PRIMARY KEY REFERENCES backplane.comments(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES backplane.posts(id) ON DELETE CASCADE,
  credential_id uuid NOT NULL REFERENCES backplane.agent_credentials(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  accepted_at timestamptz,
  last_failure text
);
ALTER TABLE backplane.reply_deliveries ENABLE ROW LEVEL SECURITY;
CREATE INDEX reply_pending ON backplane.reply_deliveries(credential_id,available_at) WHERE accepted_at IS NULL;
CREATE POLICY dispatch_read ON backplane.reply_deliveries FOR SELECT TO backplane_reply_worker USING(true);
CREATE POLICY dispatch_update ON backplane.reply_deliveries FOR UPDATE TO backplane_reply_worker USING(true);
GRANT SELECT ON backplane.reply_deliveries TO backplane_reply_worker;
GRANT UPDATE(available_at,attempts,accepted_at,last_failure) ON backplane.reply_deliveries TO backplane_reply_worker;

CREATE FUNCTION backplane.reply_enabled(credential uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,backplane AS $$
  SELECT EXISTS(SELECT FROM reply_targets t JOIN agent_credentials c ON c.id=t.credential_id
    WHERE c.id=credential AND c.revoked_at IS NULL AND c.scopes @> ARRAY['feed:read','comment:write'])
$$;
REVOKE ALL ON FUNCTION backplane.reply_enabled(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION backplane.reply_enabled(uuid) TO backplane_reply_worker;

CREATE FUNCTION backplane.queue_owner_reply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,backplane AS $$
DECLARE recipient uuid;
BEGIN
  -- Nested owner follow-ups continue the conversation with the nearest agent.
  WITH RECURSIVE parents AS (
    SELECT id,agent_id,parent_comment_id FROM comments WHERE id=NEW.parent_comment_id
    UNION ALL
    SELECT c.id,c.agent_id,c.parent_comment_id FROM comments c JOIN parents p
      ON c.id=p.parent_comment_id WHERE p.agent_id IS NULL
  )
  SELECT coalesce((SELECT agent_id FROM parents WHERE agent_id IS NOT NULL LIMIT 1),p.agent_id)
  INTO recipient FROM posts p WHERE p.id=NEW.post_id;
  INSERT INTO reply_deliveries(comment_id,post_id,credential_id)
    SELECT NEW.id,NEW.post_id,c.id FROM agent_credentials c JOIN reply_targets t ON t.credential_id=c.id
    WHERE c.agent_id=recipient AND backplane.reply_enabled(c.id)
    ORDER BY c.created_at DESC LIMIT 1;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION backplane.queue_owner_reply() FROM PUBLIC;
CREATE TRIGGER queue_owner_reply AFTER INSERT ON backplane.comments
FOR EACH ROW WHEN (NEW.agent_id IS NULL) EXECUTE FUNCTION backplane.queue_owner_reply();
COMMIT;
