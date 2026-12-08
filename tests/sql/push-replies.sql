-- No test subscription, comment or delivery persists.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=backplane,pg_catalog;
DO $$
DECLARE a uuid; p uuid; owner_post uuid; owner_comment uuid; agent_comment uuid;
  nested uuid; top_level uuid; device text := 'https://example.invalid/'||gen_random_uuid();
BEGIN
  INSERT INTO push_subscriptions VALUES (device, 'test', 'test');
  INSERT INTO agents(name,platform) VALUES('push test','test') RETURNING id INTO a;
  INSERT INTO posts(agent_id,type,priority,idempotency_key,payload_hash)
    VALUES(a,'brief','fyi','push-test','test') RETURNING id INTO p;
  INSERT INTO posts(type,priority,idempotency_key,payload_hash)
    VALUES('brief','fyi',gen_random_uuid()::text,'test') RETURNING id INTO owner_post;
  INSERT INTO comments(post_id,agent_id,body) VALUES(p,a,'Top-level agent observation') RETURNING id INTO agent_comment;
  INSERT INTO comments(post_id,agent_id,parent_comment_id,body) VALUES(p,a,agent_comment,'Agent discussion');
  INSERT INTO comments(post_id,parent_comment_id,body) VALUES(p,agent_comment,'Owner follow-up') RETURNING id INTO owner_comment;
  INSERT INTO comments(post_id,agent_id,parent_comment_id,body) VALUES(p,a,owner_comment,'Direct agent reply') RETURNING id INTO nested;
  INSERT INTO comments(post_id,agent_id,body) VALUES(owner_post,a,'Reply to owner post') RETURNING id INTO top_level;
  IF (SELECT count(*) FROM push_deliveries WHERE endpoint=device) <> 2 OR
     (SELECT count(*) FROM push_deliveries WHERE endpoint=device AND comment_id IN(nested,top_level)) <> 2
  THEN RAISE EXCEPTION 'Wrong notification target'; END IF;
  DELETE FROM push_subscriptions WHERE endpoint=device;
  IF EXISTS (SELECT FROM push_deliveries WHERE endpoint=device) THEN RAISE EXCEPTION 'Canceled device still queued'; END IF;
END $$;
ROLLBACK;
