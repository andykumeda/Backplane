-- Run inside the dedicated Backplane database, after GoTrue initializes auth.users.
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE auth.backplane_owner (singleton boolean PRIMARY KEY CHECK(singleton), email text NOT NULL);
ALTER TABLE auth.backplane_owner ENABLE ROW LEVEL SECURITY;
INSERT INTO auth.backplane_owner VALUES(true, lower(:'owner_email'));
CREATE FUNCTION auth.require_backplane_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.backplane_owner WHERE email=lower(NEW.email)) THEN
    RAISE EXCEPTION 'This Google account is not approved for Backplane';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION auth.require_backplane_owner() FROM PUBLIC;
CREATE TRIGGER backplane_owner_only BEFORE INSERT OR UPDATE OF email ON auth.users
FOR EACH ROW EXECUTE FUNCTION auth.require_backplane_owner();
COMMIT;
