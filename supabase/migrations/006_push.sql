BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='backplane_push_worker') THEN
    CREATE ROLE backplane_push_worker NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA backplane TO backplane_push_worker;

CREATE TABLE backplane.push_subscriptions (
  endpoint text PRIMARY KEY,
  p256dh text NOT NULL,
  auth text NOT NULL
);
ALTER TABLE backplane.push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_subscriptions ON backplane.push_subscriptions TO backplane_app
  USING (backplane.is_owner()) WITH CHECK (backplane.is_owner());
GRANT SELECT, INSERT, UPDATE, DELETE ON backplane.push_subscriptions TO backplane_app;
CREATE POLICY worker_subscriptions ON backplane.push_subscriptions FOR SELECT TO backplane_push_worker USING (true);
CREATE POLICY worker_expired ON backplane.push_subscriptions FOR DELETE TO backplane_push_worker USING (true);
GRANT SELECT, DELETE ON backplane.push_subscriptions TO backplane_push_worker;

CREATE TABLE backplane.push_deliveries (
  comment_id uuid NOT NULL REFERENCES backplane.comments ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES backplane.posts ON DELETE CASCADE,
  endpoint text NOT NULL REFERENCES backplane.push_subscriptions ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, endpoint)
);
CREATE INDEX push_ready ON backplane.push_deliveries (available_at);
ALTER TABLE backplane.push_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY worker_deliveries ON backplane.push_deliveries TO backplane_push_worker USING (true);
GRANT SELECT, UPDATE(available_at), DELETE ON backplane.push_deliveries TO backplane_push_worker;

CREATE FUNCTION backplane.queue_agent_push() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,backplane AS $$
BEGIN
  IF EXISTS (SELECT FROM comments WHERE id=NEW.parent_comment_id AND agent_id IS NULL)
    OR (NEW.parent_comment_id IS NULL AND EXISTS (SELECT FROM posts WHERE id=NEW.post_id AND agent_id IS NULL)) THEN
    INSERT INTO push_deliveries (comment_id,post_id,endpoint)
      SELECT NEW.id,NEW.post_id,endpoint FROM push_subscriptions;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION backplane.queue_agent_push() FROM PUBLIC;
CREATE TRIGGER queue_agent_push AFTER INSERT ON backplane.comments
FOR EACH ROW WHEN (NEW.agent_id IS NOT NULL) EXECUTE FUNCTION backplane.queue_agent_push();
COMMIT;
