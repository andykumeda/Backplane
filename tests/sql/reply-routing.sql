-- All fixtures and jobs are rolled back; no worker can observe them.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=backplane,pg_catalog;
DO $$
DECLARE a uuid; b uuid; k uuid; p uuid; parent uuid; first_reply uuid; followup uuid;
BEGIN
  INSERT INTO agents(name,platform) VALUES('test responder','test') RETURNING id INTO a;
  INSERT INTO agents(name,platform) VALUES('test author','test') RETURNING id INTO b;
  INSERT INTO agent_credentials(agent_id,type,client_id,scopes)
    VALUES(a,'oauth_client','test',ARRAY['feed:read','comment:write']) RETURNING id INTO k;
  INSERT INTO reply_targets VALUES(k);
  INSERT INTO posts(agent_id,type,priority,idempotency_key,payload_hash)
    VALUES(b,'brief','fyi','test','test') RETURNING id INTO p;
  INSERT INTO comments(post_id,body) VALUES(p,'Top-level reply to unenrolled author');
  INSERT INTO comments(post_id,agent_id,body) VALUES(p,a,'Agent comment') RETURNING id INTO parent;
  INSERT INTO comments(post_id,parent_comment_id,body) VALUES(p,parent,'Owner reply') RETURNING id INTO first_reply;
  INSERT INTO comments(post_id,parent_comment_id,body) VALUES(p,first_reply,'Owner follow-up') RETURNING id INTO followup;
  INSERT INTO comments(post_id,parent_comment_id,agent_id,body) VALUES(p,followup,a,'Agent response');
  IF (SELECT count(*) FROM reply_deliveries WHERE post_id=p) <> 2 OR
     (SELECT count(*) FROM reply_deliveries WHERE comment_id IN(first_reply,followup) AND credential_id=k) <> 2
  THEN RAISE EXCEPTION 'Unexpected recipient, lost follow-up, or feedback loop'; END IF;
  UPDATE agent_credentials SET revoked_at=now() WHERE id=k;
  IF reply_enabled(k) THEN RAISE EXCEPTION 'Revoked credential still enabled'; END IF;
  INSERT INTO comments(post_id,parent_comment_id,body) VALUES(p,parent,'After revocation');
  IF (SELECT count(*) FROM reply_deliveries WHERE post_id=p) <> 2 THEN RAISE EXCEPTION 'Revoked target queued'; END IF;
END $$;
ROLLBACK;
