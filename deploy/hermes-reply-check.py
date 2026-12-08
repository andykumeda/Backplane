"""Hermes cron pre-check. Print only whether a Backplane reply needs attention."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def main():
    path = Path(os.environ.get("BACKPLANE_MONITOR_CONFIG", "~/.config/backplane/hermes-feedback.json")).expanduser()
    config = json.loads(path.read_text())
    origin = urlsplit(config["origin"])
    if origin.scheme != "https" or not origin.hostname or origin.username or origin.password or origin.path not in ("", "/") or origin.query or origin.fragment:
        raise ValueError("Expected an HTTPS Backplane origin")
    request = Request(f"https://{origin.netloc}/api/v1/feedback", headers={"Authorization": "Bearer " + config["key"]})
    with build_opener(NoRedirect).open(request, timeout=15) as response:
        pending = json.load(response)["data"]["unanswered_replies"]
    if not isinstance(pending, list):
        raise ValueError("Invalid Backplane feedback response")
    print(json.dumps({"wakeAgent": bool(pending)}))


if __name__ == "__main__":
    main()
