"""Read a Google Web client as JSON on stdin and enable the dedicated staging Auth service."""
import json
import re
import subprocess
import sys
from pathlib import Path

values = json.load(sys.stdin)
client = values["client_id"].strip()
secret = values["client_secret"].strip()
if not re.fullmatch(r"[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com", client) or not re.fullmatch(r"[A-Za-z0-9_-]{12,}", secret):
    raise SystemExit("Invalid Google Web application credential format")
check = subprocess.check_output(["docker","exec","supabase-db","psql","-U","supabase_admin","-d","backplane","-Atc","select count(*) from pg_trigger where tgname='backplane_owner_only' and tgenabled='O'"])
if check.strip() != b"1":
    raise SystemExit("Install the owner allowlist before enabling Google")
def update(name, changes):
    path = Path("/etc/backplane") / name
    env = dict(line.split("=",1) for line in path.read_text().splitlines() if line)
    env.update(changes)
    path.write_text("".join(f"{k}={v}\n" for k,v in env.items()))
update("auth.env", {"GOTRUE_EXTERNAL_GOOGLE_ENABLED":"true","GOTRUE_DISABLE_SIGNUP":"false","GOTRUE_EXTERNAL_GOOGLE_CLIENT_ID":client,"GOTRUE_EXTERNAL_GOOGLE_SECRET":secret})
update("app.env", {"OWNER_GOOGLE_ENABLED":"true"})
