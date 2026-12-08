"""Run once as root on staging after checking role, database and bucket ownership."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import subprocess
import time
from pathlib import Path
from urllib.parse import quote

def sql(database, statement):
    subprocess.run(["docker","exec","-i","supabase-db","psql","-Xq","-v","ON_ERROR_STOP=1","-U","supabase_admin","-d",database],input=statement,text=True,check=True,stdout=subprocess.DEVNULL)

def container_env(name):
    info = json.loads(subprocess.check_output(["docker","inspect",name]))[0]
    return dict(item.split("=",1) for item in info["Config"]["Env"])

def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")

def write_env(path, values):
    path.write_text("".join(f"{k}={v}\n" for k,v in values.items()))

os.umask(0o077)
root = Path("/etc/backplane")
origin = os.environ["APP_ORIGIN"]
owner = os.environ["OWNER_EMAIL"].lower()
if not owner or any(c in owner for c in "\n\r'") or not origin.startswith("https://"):
    raise SystemExit("Invalid owner or staging origin")
if any((root/f).exists() for f in ["app.env","auth.env"]):
    raise SystemExit("Configuration already exists; preserve credentials")
root.mkdir(mode=0o700, exist_ok=True)
dbpw, authpw = (secrets.token_urlsafe(42) for _ in range(2))
sql("postgres", f"""
CREATE ROLE backplane_login LOGIN PASSWORD '{dbpw}';
CREATE ROLE backplane_auth LOGIN PASSWORD '{authpw}';
CREATE ROLE backplane_storage NOLOGIN;
CREATE DATABASE backplane;
REVOKE ALL ON DATABASE backplane FROM PUBLIC;
GRANT CONNECT ON DATABASE backplane TO backplane_login,backplane_auth;
""")
sql("backplane", """
CREATE SCHEMA auth AUTHORIZATION backplane_auth;
ALTER ROLE backplane_auth IN DATABASE backplane SET search_path=auth,public;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
""")
sql("postgres", """
GRANT backplane_storage TO authenticator;
GRANT USAGE ON SCHEMA storage TO backplane_storage;
GRANT SELECT ON storage.buckets TO backplane_storage;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO backplane_storage;
INSERT INTO storage.buckets(id,name,public) VALUES('backplane-media','backplane-media',false);
CREATE POLICY backplane_bucket ON storage.buckets FOR SELECT TO backplane_storage USING(id='backplane-media');
CREATE POLICY backplane_objects ON storage.objects TO backplane_storage USING(bucket_id='backplane-media') WITH CHECK(bucket_id='backplane-media');
""")
db_port = subprocess.check_output(["docker","exec","supabase-db","psql","-U","postgres","-Atc","show port"],text=True).strip()
storage = container_env("supabase-storage")
jwt_body = b64(json.dumps({"role":"backplane_storage","iss":"supabase","iat":int(time.time()),"exp":int(time.time())+365*86400}).encode())
message = b64(b'{"alg":"HS256","typ":"JWT"}')+b"."+jwt_body
jwt = (message+b"."+b64(hmac.digest(storage["AUTH_JWT_SECRET"].encode(),message,hashlib.sha256))).decode()
write_env(root/"app.env", {
    "APP_ORIGIN":origin,"OWNER_EMAIL":owner,"OWNER_GOOGLE_ENABLED":"false",
    "OWNER_SESSION_SECONDS":"604800","SESSION_SECRET":secrets.token_urlsafe(48),
    "AUTH_PUBLIC_URL":origin+"/auth/v1","AUTH_INTERNAL_URL":"http://backplane-owner-auth:9999",
    "DATABASE_URL":f"postgres://backplane_login:{quote(dbpw)}@supabase-db:{db_port}/backplane",
    "SUPABASE_STORAGE_URL":"http://supabase-storage:5000","SUPABASE_API_KEY":storage["ANON_KEY"],
    "SUPABASE_STORAGE_TOKEN":jwt,
})
write_env(root/"auth.env", {
    "GOTRUE_API_HOST":"0.0.0.0","GOTRUE_API_PORT":"9999","API_EXTERNAL_URL":origin+"/auth/v1",
    "GOTRUE_SITE_URL":origin,"GOTRUE_URI_ALLOW_LIST":origin+"/auth/callback",
    "GOTRUE_DB_DRIVER":"postgres","GOTRUE_DB_DATABASE_URL":f"postgres://backplane_auth:{quote(authpw)}@supabase-db:{db_port}/backplane?search_path=auth",
    "GOTRUE_DB_NAMESPACE":"auth","GOTRUE_JWT_SECRET":secrets.token_urlsafe(48),"GOTRUE_JWT_EXP":"3600",
    "GOTRUE_EXTERNAL_EMAIL_ENABLED":"false","GOTRUE_EXTERNAL_PHONE_ENABLED":"false",
    "GOTRUE_EXTERNAL_GOOGLE_ENABLED":"false","GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED":"false",
    "GOTRUE_EXTERNAL_GOOGLE_REDIRECT_URI":origin+"/auth/v1/callback",
    "GOTRUE_LOG_LEVEL":"warn","GOTRUE_DISABLE_SIGNUP":"true",
})
