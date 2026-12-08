import contextlib
import io
import json
from pathlib import Path
import runpy
import unittest
from unittest.mock import MagicMock, patch


class ReplyCheckTest(unittest.TestCase):
    def test_only_unanswered_comments_wake_hermes(self):
        check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "deploy/hermes-reply-check.py"))["main"]
        for pending in ([], [{"comment_id": "example"}]):
            with self.subTest(pending=pending), patch.object(Path, "read_text", return_value='{"origin":"https://example.org","key":"test"}'), patch.dict(check.__globals__) as env:
                opener = MagicMock()
                env["build_opener"] = opener
                opener.return_value.open.return_value.__enter__.return_value = io.StringIO(json.dumps({"data": {"unanswered_replies": pending}}))
                output = io.StringIO()
                with contextlib.redirect_stdout(output):
                    check()
                self.assertEqual(json.loads(output.getvalue()), {"wakeAgent": bool(pending)})
