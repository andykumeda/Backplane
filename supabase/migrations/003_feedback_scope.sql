BEGIN;
-- Feed readers can share an identity with a separately authorized feedback reader.
ALTER POLICY feedback_read ON backplane.reactions USING (
  backplane.scope_ok('feedback:read')
  AND EXISTS (
    SELECT FROM backplane.posts p
    WHERE p.id = post_id AND p.agent_id = backplane.actor_id()
  )
);
COMMIT;
