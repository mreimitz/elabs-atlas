"""Tests of the convert service's HTTP layer and request rules, with a fake engine.

Run with Python 3.12 and no Docling: ``python -I services/convert/test_service.py``.
`pnpm smoke:convert` also runs them inside the image, and checks the real engine.
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import importlib.util
import json
import os
import sys
import threading
import time
import unittest
from http.server import ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("convert_service", os.path.join(HERE, "service.py"))
service = importlib.util.module_from_spec(_spec)
sys.modules["convert_service"] = service
_spec.loader.exec_module(service)

TOKEN = "t" * 40
PDF = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def request_body(data: bytes = PDF, **overrides) -> dict:
    body = {
        "contractVersion": 1,
        "jobId": "5d1f0c3e-8a2b-4c6d-9e7f-0a1b2c3d4e5f",
        "fileName": "report.pdf",
        "mediaType": "application/pdf",
        "sha256": hashlib.sha256(data).hexdigest(),
        "contentBase64": base64.b64encode(data).decode("ascii"),
        "deadlineMs": 60_000,
    }
    body.update(overrides)
    return body


class FakeEngine:
    def __init__(self, answer=None, delay=0.0, error=None):
        self.answer = answer
        self.delay = delay
        self.error = error
        self.calls = []

    def convert(self, request):
        self.calls.append(request)
        if self.delay:
            time.sleep(self.delay)
        if self.error:
            raise self.error
        return self.answer or {
            "markdown": "# Report\n\n![Chart](picture:p-1)\n",
            "pictures": [
                {
                    "id": "p-1",
                    "mediaType": "image/png",
                    "contentBase64": "iVBORw0KGgo=",
                    "width": 1,
                    "height": 1,
                }
            ],
            "report": {"pages": 1, "tables": 0, "figures": 1, "uncertainPages": []},
        }


class CheckedRequestTest(unittest.TestCase):
    def refused(self, body, status, code):
        with self.assertRaises(service.Refusal) as caught:
            service.checked_request(body)
        self.assertEqual((caught.exception.status, caught.exception.code), (status, code))

    def test_a_valid_request_is_read(self):
        checked = service.checked_request(request_body())
        self.assertEqual(checked["bytes"], PDF)
        self.assertEqual(checked["kind"], "pdf")
        self.assertEqual(checked["deadlineMs"], 60_000)
        body = request_body()
        del body["deadlineMs"]
        self.assertEqual(service.checked_request(body)["deadlineMs"], 120_000)

    def test_the_protocol_fixture_request_is_valid(self):
        path = os.path.join(
            HERE, "..", "..", "scripts", "tests", "fixtures", "convert-protocol-v1", "request.json"
        )
        if not os.path.exists(path):
            self.skipTest("the repository's fixtures are not mounted")
        with open(path, encoding="utf-8") as file:
            checked = service.checked_request(json.load(file))
        self.assertEqual(checked["kind"], "pdf")

    def test_requests_outside_the_protocol_are_refused(self):
        self.refused([], 400, "invalid-request")
        self.refused(request_body(extra=1), 400, "invalid-request")
        self.refused(request_body(contractVersion=2), 400, "invalid-request")
        self.refused(request_body(contractVersion=True), 400, "invalid-request")
        self.refused(request_body(jobId="job-1"), 400, "invalid-request")
        for name in ("", "a/b.pdf", "a\\b.pdf", " report.pdf", "re\nport.pdf", "x" * 256):
            self.refused(request_body(fileName=name), 400, "invalid-request")
        self.refused(request_body(mediaType="text/html"), 415, "unsupported")
        self.refused(request_body(sha256="A" * 64), 400, "invalid-request")
        self.refused(request_body(sha256="0" * 64), 400, "invalid-request")
        for deadline in (999, 300_001, 1.5, True, "60000"):
            self.refused(request_body(deadlineMs=deadline), 400, "invalid-request")
        self.refused(request_body(contentBase64="not base64!"), 400, "invalid-request")
        self.refused(request_body(contentBase64=""), 400, "invalid-request")

    def test_the_files_first_bytes_match_its_type(self):
        self.refused(request_body(b"PK\x03\x04rest"), 415, "unsupported")
        self.refused(request_body(PDF, mediaType=DOCX), 415, "unsupported")
        ole = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1rest"
        self.refused(request_body(ole, mediaType=DOCX), 422, "encrypted")
        self.assertEqual(
            service.checked_request(request_body(b"PK\x03\x04rest", mediaType=DOCX))["kind"],
            "docx",
        )

    def test_a_file_over_32_mib_is_413(self):
        big = b"%PDF-" + b"0" * (32 * 1024 * 1024)
        body = request_body(big)
        self.refused(body, 413, "too-large")


class AssembleMarkdownTest(unittest.TestCase):
    P = service.PLACEHOLDER

    def test_placeholders_become_references_in_order(self):
        text, kept = service.assemble_markdown(
            f"a\n\n{self.P}\n\nb\n\n{self.P}\n",
            [
                {"id": "p-1", "alt": "First", "contentBase64": "x"},
                {"id": "p-2", "alt": "", "contentBase64": "y"},
            ],
        )
        self.assertEqual(text, "a\n\n![First](picture:p-1)\n\nb\n\n![](picture:p-2)\n")
        self.assertEqual([p["id"] for p in kept], ["p-1", "p-2"])
        self.assertNotIn("alt", kept[0])

    def test_a_picture_without_an_image_drops_its_placeholder(self):
        text, kept = service.assemble_markdown(
            f"{self.P}\n{self.P}", [{"id": "p-1", "alt": "a"}, {"id": "p-2", "contentBase64": "y"}]
        )
        self.assertEqual(text, "\n![](picture:p-2)")
        self.assertEqual([p["id"] for p in kept], ["p-2"])

    def test_counts_that_differ_send_no_picture(self):
        text, kept = service.assemble_markdown(
            f"a {self.P} b", [{"id": "p-1", "contentBase64": "x"}, {"id": "p-2", "contentBase64": "y"}]
        )
        self.assertEqual((text, kept), ("a  b", []))

    def test_the_files_own_text_never_reads_as_a_reference(self):
        text, _ = service.assemble_markdown("see ![x](picture:p-1) here", [])
        self.assertNotIn("](picture:", text)

    def test_alt_text_is_one_line_without_brackets(self):
        self.assertEqual(service._alt_text(" Figure [1]:\n a\\b "), "Figure (1): a/b")
        self.assertEqual(len(service._alt_text("x" * 500)), 200)


class HttpTest(unittest.TestCase):
    def start(self, engines, jobs=None, ready=True):
        self.log = []
        queue_of = list(engines)
        self.service = service.ConvertService(
            token=TOKEN,
            engine_factory=lambda: queue_of.pop(0),
            jobs=jobs or len(engines),
            version="9.9.9",
            log=self.log.append,
        )
        if ready:
            self.service.load()
        self.server = ThreadingHTTPServer(
            ("127.0.0.1", 0), service.make_handler(self.service, self.log.append)
        )
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def call(self, method, path, body=None, token=TOKEN, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=30)
        data = json.dumps(body).encode() if isinstance(body, dict) else body
        sent = {"Content-Type": "application/json"}
        if token:
            sent["Authorization"] = f"Bearer {token}"
        sent.update(headers or {})
        logged = len(self.log)
        connection.request(method, path, body=data, headers=sent)
        answer = connection.getresponse()
        payload = answer.read()
        connection.close()
        if method == "POST":
            # The server thread logs a POST after it has answered, so the line can arrive a moment later.
            deadline = time.monotonic() + 5
            while len(self.log) == logged and time.monotonic() < deadline:
                time.sleep(0.005)
        return answer.status, json.loads(payload) if payload else None

    def test_health_is_503_until_the_engine_has_loaded(self):
        self.start([FakeEngine()], ready=False)
        status, body = self.call("GET", "/healthz", token=None)
        self.assertEqual(status, 503)
        self.assertEqual(body, {"ok": False, "ready": False, "engine": {"name": "docling", "version": "9.9.9"}})
        self.assertEqual(self.call("POST", "/v1/conversions", request_body())[0], 503)
        self.service.load()
        self.assertEqual(self.call("GET", "/healthz", token=None), (200, {"ok": True, "ready": True, "engine": {"name": "docling", "version": "9.9.9"}}))

    def test_a_conversion_answers_protocol_v1(self):
        engine = FakeEngine()
        self.start([engine])
        status, body = self.call("POST", "/v1/conversions", request_body())
        self.assertEqual(status, 200, body)
        self.assertEqual(body["contractVersion"], 1)
        self.assertEqual(body["jobId"], "5d1f0c3e-8a2b-4c6d-9e7f-0a1b2c3d4e5f")
        self.assertEqual(body["sourceSha256"], hashlib.sha256(PDF).hexdigest())
        self.assertEqual(body["engine"], {"name": "docling", "version": "9.9.9"})
        self.assertEqual(body["pictures"][0]["id"], "p-1")
        self.assertIsInstance(body["timings"]["convertMs"], int)
        self.assertEqual(engine.calls[0]["bytes"], PDF)
        entry = self.log[-1]
        self.assertEqual((entry["status"], entry["outcome"]), (200, "converted"))
        logged = json.dumps(self.log)
        self.assertNotIn("report.pdf", logged)
        self.assertNotIn(TOKEN, logged)
        self.assertNotIn(request_body()["contentBase64"], logged)

    def test_a_forwarded_request_id_is_logged_only_when_it_matches(self):
        # DG-81 step 1: one request is followed from the app into the convert service by its ID.
        self.start([FakeEngine()])
        status, _ = self.call("POST", "/v1/conversions", request_body(), headers={"X-Request-Id": "req-7.a_b"})
        self.assertEqual(status, 200)
        self.assertEqual(self.log[-1]["requestId"], "req-7.a_b")
        for bad in ["-dash-first", "x" * 65, "a b", "a/b", "ok\n"]:
            if "\n" in bad:
                # http.client refuses a header with a newline; the rule itself is checked directly.
                self.assertIsNone(service.forwarded_request_id(bad))
                continue
            self.call("POST", "/v1/conversions", request_body(), token="wrong", headers={"X-Request-Id": bad})
            self.assertEqual(self.log[-1]["status"], 401)
            self.assertNotIn("requestId", self.log[-1], bad)
            self.assertNotIn(bad, json.dumps(self.log))
        self.call("POST", "/v1/conversions", request_body(), token="wrong")
        self.assertNotIn("requestId", self.log[-1])
        self.assertEqual(service.forwarded_request_id("a" * 64), "a" * 64)
        self.assertIsNone(service.forwarded_request_id(None))

    def test_the_bearer_token_is_required(self):
        engine = FakeEngine()
        self.start([engine])
        for token in (None, "u" * 40, TOKEN + "x"):
            status, body = self.call("POST", "/v1/conversions", request_body(), token=token)
            self.assertEqual((status, body["code"]), (401, "unauthorized"))
        self.assertEqual(engine.calls, [])

    def test_other_paths_and_methods(self):
        self.start([FakeEngine()])
        self.assertEqual(self.call("GET", "/v1/jobs")[0], 404)
        self.assertEqual(self.call("POST", "/v1/jobs", request_body())[0], 404)
        self.assertEqual(self.call("GET", "/v1/conversions")[0], 405)
        self.assertEqual(self.call("PUT", "/v1/conversions", request_body())[0], 405)
        self.assertEqual(self.call("POST", "/healthz", request_body())[0], 405)

    def test_body_rules(self):
        self.start([FakeEngine()])
        status, body = self.call("POST", "/v1/conversions", b"{not json")
        self.assertEqual((status, body["code"]), (400, "invalid-request"))
        status, body = self.call(
            "POST", "/v1/conversions", b"x", headers={"Content-Type": "text/plain"}
        )
        self.assertEqual((status, body["code"]), (415, "unsupported"))
        # Refused by its announced length, before any of it is read.
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=30)
        connection.putrequest("POST", "/v1/conversions")
        connection.putheader("Authorization", f"Bearer {TOKEN}")
        connection.putheader("Content-Type", "application/json")
        connection.putheader("Content-Length", str(service.MAX_BODY_BYTES + 1))
        connection.endheaders()
        answer = connection.getresponse()
        self.assertEqual((answer.status, json.loads(answer.read())["code"]), (413, "too-large"))
        connection.close()

    def test_every_slot_taken_is_429(self):
        engine = FakeEngine(delay=1.0)
        self.start([engine])
        first = {}
        thread = threading.Thread(
            target=lambda: first.update(answer=self.call("POST", "/v1/conversions", request_body()))
        )
        thread.start()
        deadline = time.monotonic() + 5
        while not engine.calls and time.monotonic() < deadline:
            time.sleep(0.01)
        status, body = self.call("POST", "/v1/conversions", request_body())
        self.assertEqual((status, body["code"], body["retryable"]), (429, "busy", True))
        thread.join()
        self.assertEqual(first["answer"][0], 200)

    def test_a_conversion_past_its_deadline_is_504_and_keeps_its_slot(self):
        engine = FakeEngine(delay=1.6)
        self.start([engine])
        started = time.monotonic()
        status, body = self.call("POST", "/v1/conversions", request_body(deadlineMs=1000))
        self.assertEqual((status, body["code"], body["retryable"]), (504, "timeout", True))
        self.assertLess(time.monotonic() - started, 1.5)
        self.assertEqual(self.call("POST", "/v1/conversions", request_body())[0], 429)
        time.sleep(0.8)
        self.assertEqual(self.call("POST", "/v1/conversions", request_body())[0], 200)

    def test_engine_refusals_and_failures(self):
        self.start(
            [
                FakeEngine(
                    answer={
                        "markdown": " \n",
                        "pictures": [],
                        "report": {"pages": 1, "tables": 0, "figures": 0, "uncertainPages": []},
                    }
                )
            ]
        )
        status, body = self.call("POST", "/v1/conversions", request_body())
        self.assertEqual((status, body["code"]), (422, "no-content"))

    def test_an_engine_error_is_500_without_its_text(self):
        self.start([FakeEngine(error=RuntimeError("secret detail of /tmp/report.pdf"))])
        status, body = self.call("POST", "/v1/conversions", request_body())
        self.assertEqual((status, body["code"]), (500, "engine-error"))
        self.assertNotIn("secret", json.dumps(body))
        self.assertNotIn("secret", json.dumps(self.log))
        self.assertEqual(self.log[-1]["error"], "RuntimeError")

    def test_an_engine_refusal_passes_through(self):
        self.start([FakeEngine(error=service.Refusal(422, "encrypted", "Protected."))])
        status, body = self.call("POST", "/v1/conversions", request_body())
        self.assertEqual(body, {"error": "Protected.", "code": "encrypted", "retryable": False})
        self.assertEqual(status, 422)


if __name__ == "__main__":
    unittest.main(verbosity=1)
