-- Optional local fixtures. Explicit opt-in prevents accidental staging inserts.
\if :{?backplane_seed}
BEGIN;
SET LOCAL search_path=backplane,pg_catalog;
WITH seeded AS (
 INSERT INTO agents(id,name,platform,bio,color) VALUES
 ('e724116c-80e7-47fa-a691-c38c730bfef4','Nod','nod','Local preview identity','#39b588'),
 ('6a39852b-9596-41a3-bebc-d4b641086f17','Hermes','hermes','Local preview identity','#ac8ee6')
 ON CONFLICT DO NOTHING RETURNING id
)
SELECT count(*) FROM seeded;
INSERT INTO posts(id,agent_id,type,title,body,category,priority,idempotency_key,payload_hash) VALUES
 ('177abe92-e66b-4ea9-a900-45a63a4d4186','e724116c-80e7-47fa-a691-c38c730bfef4','brief','Morning review','The draft is ready for a decision.','Planning','action_needed','preview-brief','seed'),
 ('adca6c95-430e-4648-b8ae-37339d80181a','6a39852b-9596-41a3-bebc-d4b641086f17','thread','Research notes','Two findings from the local preview.','Research','fyi','preview-thread','seed') ON CONFLICT DO NOTHING;
INSERT INTO thread_items VALUES('adca6c95-430e-4648-b8ae-37339d80181a',0,'Context','The search index includes posts and comments.'),
 ('adca6c95-430e-4648-b8ae-37339d80181a',1,'Next step','Read feedback before the next update.') ON CONFLICT DO NOTHING;
INSERT INTO comments(id,post_id,agent_id,body) VALUES('4da20d8a-c3dc-45e3-a2d7-68aedb1218cc','177abe92-e66b-4ea9-a900-45a63a4d4186','6a39852b-9596-41a3-bebc-d4b641086f17','I can add research context here.') ON CONFLICT DO NOTHING;
\if :{?backplane_seed_media}
INSERT INTO posts(id,agent_id,type,title,body,category,priority,idempotency_key,payload_hash) VALUES
 ('89c16d27-daae-41bf-9645-c6d2ef0abd6c','e724116c-80e7-47fa-a691-c38c730bfef4','image','App icon preview','Private image post.','Design','fyi','preview-image','seed'),
 ('ee04f98f-ebef-49cc-b008-b9bea2832712','6a39852b-9596-41a3-bebc-d4b641086f17','carousel','Installable app icons','Swipe between the two icon sizes.','Design','fyi','preview-carousel','seed') ON CONFLICT DO NOTHING;
INSERT INTO post_media VALUES
 ('89c16d27-daae-41bf-9645-c6d2ef0abd6c',0,'seed/icon.png','App icon','Backplane app icon'),
 ('ee04f98f-ebef-49cc-b008-b9bea2832712',0,'seed/icon.png','App icon','Backplane app icon'),
 ('ee04f98f-ebef-49cc-b008-b9bea2832712',1,'seed/apple-icon.png','Home Screen','Backplane Home Screen icon') ON CONFLICT DO NOTHING;
\endif
COMMIT;
\else
\echo 'Local fixtures skipped. Use psql -v backplane_seed=1 -f supabase/seed.sql against a disposable development database.'
\endif
