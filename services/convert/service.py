"""Atlas convert service (DG-388): convert protocol v1 (docs/convert-protocol.md) over Docling.

One private container, no public ingress, reached only by the Atlas web server with a bearer
token. It turns one PDF or Office file into Markdown, pictures and an import report.

- ``GET /healthz`` (no credential): ``{ ok, ready, engine }``, 200 once every engine slot has
  loaded its models, 503 before.
- ``POST /v1/conversions`` with ``Authorization: Bearer <token>``: the request of the protocol;
  the answer of the protocol, or ``{ error, code, retryable }``.

Each slot is its own Docling converter, used by one request at a time; a request that finds
no free slot is 429 at once (the web server does not retry: it reports the
failure to its caller as retryable). A conversion that runs past its
``deadlineMs`` is answered 504, and its slot stays taken until the engine stops (Docling's
own document timeout ends a PDF at the same deadline).

Environment:

- ``ATLAS_CONVERT_SERVICE_TOKEN`` (required, 32 to 512 visible ASCII characters, the web
  server's rule): the bearer the web server presents.
- ``ATLAS_CONVERT_MAX_JOBS`` (default 2): conversions at a time, one converter each.
- ``ATLAS_CONVERT_THREADS`` (default: the CPUs divided by the jobs, at least 1): threads per
  conversion.
- ``ATLAS_CONVERT_ARTIFACTS`` (the image sets it): the directory of the models, fetched when
  the image is built; the service never downloads.
- ``ATLAS_HOST`` (default 127.0.0.1; the image sets 0.0.0.0) and ``PORT`` (default 8091).

The log is JSON lines; it never contains the token, a file name or a file's content. A conversion's
line carries the caller's ``X-Request-Id`` as ``requestId`` when it matches ``REQUEST_ID_PATTERN``
(DG-81); an ID that does not match is dropped, never logged.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import os
import queue
import re
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CONTRACT_VERSION = 1
MAX_FILE_BYTES = 32 * 1024 * 1024
# The base64 of the largest file plus the request's other fields.
MAX_BODY_BYTES = (MAX_FILE_BYTES + 2) // 3 * 4 + 64 * 1024
MAX_MARKDOWN_BYTES = 8 * 1024 * 1024
MAX_PICTURES = 500
MAX_PICTURE_SIDE = 16384
# Base64 of every picture together, well inside the protocol's 128 MiB answer.
MAX_PICTURE_BASE64_BYTES = 96 * 1024 * 1024
DEFAULT_DEADLINE_MS = 120_000
MEDIA_TYPES = {
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
}
REQUEST_FIELDS = {
    "contractVersion",
    "jobId",
    "fileName",
    "mediaType",
    "sha256",
    "contentBase64",
    "deadlineMs",
}
TOKEN_RULE = re.compile(r"^[\x21-\x7e]{32,512}$")
# The request ID the Atlas web server forwards as X-Request-Id (DG-81): its REQUEST_ID_PATTERN
# (server/managed/request-id.mjs), copied; scripts/tests/convert-service-image.test.mjs pins the
# two equal.
REQUEST_ID_PATTERN = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")
UUID_RULE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE
)
SHA256_RULE = re.compile(r"^[0-9a-f]{64}$")
FILE_NAME_FORBIDDEN = re.compile(r"[/\\\x00-\x1f\x7f]")
# An Office file encrypted with a password is an OLE compound file, not a zip.
OLE_SIGNATURE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
ZIP_SIGNATURE = b"PK\x03\x04"


class Refusal(Exception):
    """An error answer of the protocol: ``{ error, code, retryable }`` with an HTTP status."""

    def __init__(self, status: int, code: str, message: str, retryable: bool = False):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.retryable = retryable

    def body(self) -> dict:
        return {"error": self.message, "code": self.code, "retryable": self.retryable}


def checked_request(data: object) -> dict:
    """The protocol's request rules (the web server checks the same before it calls)."""
    if not isinstance(data, dict):
        raise Refusal(400, "invalid-request", "The request is not a JSON object.")
    unknown = set(data) - REQUEST_FIELDS
    if unknown:
        raise Refusal(400, "invalid-request", "The request has fields protocol v1 does not know.")
    if data.get("contractVersion") != CONTRACT_VERSION or isinstance(
        data.get("contractVersion"), bool
    ):
        raise Refusal(400, "invalid-request", "contractVersion must be 1.")
    job_id = data.get("jobId")
    if not isinstance(job_id, str) or not UUID_RULE.match(job_id):
        raise Refusal(400, "invalid-request", "jobId must be a UUID.")
    file_name = data.get("fileName")
    if (
        not isinstance(file_name, str)
        or not 1 <= len(file_name) <= 255
        or FILE_NAME_FORBIDDEN.search(file_name)
        or file_name != file_name.strip()
    ):
        raise Refusal(400, "invalid-request", "fileName must be a file's name, not a path.")
    media_type = data.get("mediaType")
    if media_type not in MEDIA_TYPES:
        raise Refusal(
            415, "unsupported", "The service converts PDF, Word, PowerPoint and Excel files."
        )
    sha256 = data.get("sha256")
    if not isinstance(sha256, str) or not SHA256_RULE.match(sha256):
        raise Refusal(400, "invalid-request", "sha256 must be lowercase hex.")
    deadline_ms = data.get("deadlineMs", DEFAULT_DEADLINE_MS)
    if (
        not isinstance(deadline_ms, int)
        or isinstance(deadline_ms, bool)
        or not 1000 <= deadline_ms <= 300_000
    ):
        raise Refusal(400, "invalid-request", "deadlineMs must be 1000 to 300000.")
    content = data.get("contentBase64")
    if not isinstance(content, str) or not content:
        raise Refusal(400, "invalid-request", "contentBase64 must be the file, base64.")
    if len(content) > (MAX_FILE_BYTES + 2) // 3 * 4:
        raise Refusal(413, "too-large", "The service converts files of at most 32 MiB.")
    try:
        file_bytes = base64.b64decode(content, validate=True)
    except (binascii.Error, ValueError):
        raise Refusal(400, "invalid-request", "contentBase64 is not base64.") from None
    if not file_bytes:
        raise Refusal(400, "invalid-request", "The file is empty.")
    if len(file_bytes) > MAX_FILE_BYTES:
        raise Refusal(413, "too-large", "The service converts files of at most 32 MiB.")
    if hashlib.sha256(file_bytes).hexdigest() != sha256:
        raise Refusal(400, "invalid-request", "sha256 does not match the file.")
    kind = MEDIA_TYPES[media_type]
    if kind == "pdf":
        if not file_bytes.startswith(b"%PDF-"):
            raise Refusal(415, "unsupported", "The file is not a PDF.")
    elif file_bytes.startswith(OLE_SIGNATURE):
        raise Refusal(422, "encrypted", "The file is protected with a password.")
    elif not file_bytes.startswith(ZIP_SIGNATURE):
        raise Refusal(415, "unsupported", "The file is not an Office Open XML file.")
    return {
        "jobId": job_id,
        "fileName": file_name,
        "mediaType": media_type,
        "kind": kind,
        "sha256": sha256,
        "bytes": file_bytes,
        "deadlineMs": deadline_ms,
    }


# ---------------------------------------------------------------------------
# The engine: Docling, imported only here so the HTTP layer is testable without it.

PLACEHOLDER = "⟦atlas-picture⟧"


def _picture_id(index: int) -> str:
    return f"p-{index + 1}"


def _alt_text(text: str) -> str:
    """A picture's caption as Markdown alt text: one line, no brackets, at most 200 characters."""
    flat = re.sub(r"\s+", " ", text or "").strip()
    flat = flat.replace("[", "(").replace("]", ")").replace("\\", "/")
    return flat[:200].rstrip()


def assemble_markdown(markdown: str, pictures: list[dict]) -> tuple[str, list[dict]]:
    """Each placeholder in reading order becomes its picture's reference.

    ``pictures`` are in the same order as the placeholders; an entry without ``contentBase64``
    (no image, or past a budget) drops its placeholder. When the counts differ the text and
    the pictures cannot be matched safely, so every placeholder goes and no picture is sent.
    """
    # The file's own text never reads as a picture reference: "](picture:" gets an escaped
    # parenthesis, which Markdown draws as the same text.
    parts = markdown.replace("](picture:", "]\\(picture:").split(PLACEHOLDER)
    if len(parts) - 1 != len(pictures):
        return "".join(parts), []
    out = [parts[0]]
    kept = []
    for picture, rest in zip(pictures, parts[1:]):
        if picture.get("contentBase64"):
            out.append(f"![{picture.pop('alt', '')}](picture:{picture['id']})")
            kept.append(picture)
        out.append(rest)
    return "".join(out), kept


class DoclingEngine:
    """One Docling converter: models loaded once, one conversion at a time."""

    def __init__(self, artifacts_path: str | None, threads: int):
        from docling.datamodel.accelerator_options import AcceleratorDevice, AcceleratorOptions
        from docling.datamodel.base_models import InputFormat
        from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
        from docling.document_converter import DocumentConverter, PdfFormatOption

        self._formats = InputFormat
        self._threads = threads
        options = PdfPipelineOptions(
            artifacts_path=artifacts_path,
            do_ocr=True,
            # RapidOCR on torch, the OCR engine of the bake-off; the image has no onnxruntime.
            ocr_options=RapidOcrOptions(backend="torch"),
            do_table_structure=True,
            generate_picture_images=True,
            images_scale=2.0,
            accelerator_options=AcceleratorOptions(
                num_threads=threads, device=AcceleratorDevice.CPU
            ),
        )
        self._pdf_options = options
        self._converter = DocumentConverter(
            allowed_formats=[
                InputFormat.PDF,
                InputFormat.DOCX,
                InputFormat.PPTX,
                InputFormat.XLSX,
            ],
            format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)},
        )
        # Load the PDF pipeline's models now, so the first request does not.
        self._converter.initialize_pipeline(InputFormat.PDF)

    @staticmethod
    def version() -> str:
        from importlib.metadata import version

        return version("docling")

    def _check_pdf(self, data: bytes) -> None:
        import pypdfium2 as pdfium

        try:
            document = pdfium.PdfDocument(data)
        except pdfium.PdfiumError as error:
            if "password" in str(error).lower():
                raise Refusal(422, "encrypted", "The PDF is protected with a password.") from None
            raise Refusal(422, "unreadable", "The PDF cannot be read.") from None
        document.close()

    def convert(self, request: dict) -> dict:
        from io import BytesIO

        from docling.datamodel.base_models import ConversionStatus, DocumentStream
        from docling_core.types.doc import ImageRefMode, PictureItem

        if request["kind"] == "pdf":
            self._check_pdf(request["bytes"])
        # Docling stops a PDF at its document timeout and answers what it has so far; the
        # web server's deadline is the request's.
        self._pdf_options.document_timeout = request["deadlineMs"] / 1000
        stream = DocumentStream(name=f"upload.{request['kind']}", stream=BytesIO(request["bytes"]))
        result = self._converter.convert(stream, raises_on_error=False)
        if result.status not in (ConversionStatus.SUCCESS, ConversionStatus.PARTIAL_SUCCESS):
            raise Refusal(422, "convert-failed", "Docling could not convert the file.")
        document = result.document
        markdown = document.export_to_markdown(
            image_mode=ImageRefMode.PLACEHOLDER, image_placeholder=PLACEHOLDER
        )
        pictures = []
        budget = MAX_PICTURE_BASE64_BYTES
        figures = 0
        for item, _level in document.iterate_items():
            if not isinstance(item, PictureItem):
                continue
            figures += 1
            entry = {"id": _picture_id(len(pictures)), "alt": _alt_text(item.caption_text(document))}
            image = item.get_image(document)
            if (
                image is not None
                and len(pictures) < MAX_PICTURES
                and 1 <= image.width <= MAX_PICTURE_SIDE
                and 1 <= image.height <= MAX_PICTURE_SIDE
            ):
                buffer = BytesIO()
                image.convert("RGBA" if image.mode in ("RGBA", "LA", "P") else "RGB").save(
                    buffer, format="PNG", optimize=True
                )
                encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
                if len(encoded) <= budget:
                    budget -= len(encoded)
                    entry.update(
                        mediaType="image/png",
                        contentBase64=encoded,
                        width=image.width,
                        height=image.height,
                    )
            pictures.append(entry)
        markdown, pictures = assemble_markdown(markdown, pictures)
        uncertain = []
        pages = 0
        if request["kind"] == "pdf":
            pages = document.num_pages()
            confidence = getattr(result, "confidence", None)
            for number, scores in sorted((getattr(confidence, "pages", None) or {}).items()):
                grade = getattr(getattr(scores, "mean_grade", None), "value", "")
                if grade in ("poor", "fair") and 1 <= number <= pages:
                    uncertain.append(number)
        return {
            "markdown": markdown,
            "pictures": pictures,
            "report": {
                "pages": pages,
                "tables": len(document.tables),
                "figures": figures,
                "uncertainPages": uncertain,
            },
        }


# ---------------------------------------------------------------------------
# The service


class ConvertService:
    """The slots, the health answer and one conversion. ``engines`` are loaded in the
    background by ``load``; until every one is ready the health answer is 503 and a
    conversion is 503 ``engine-unavailable``."""

    def __init__(self, *, token: str, engine_factory, jobs: int, version: str, log=None):
        self._token = f"Bearer {token}".encode("ascii")
        self._factory = engine_factory
        self._jobs = jobs
        self._slots: queue.Queue = queue.Queue()
        self._ready = threading.Event()
        self._failed = False
        self.engine = {"name": "docling", "version": version}
        self._log = log or (lambda event: None)

    def load(self) -> None:
        try:
            for _ in range(self._jobs):
                self._slots.put(self._factory())
        except Exception as error:  # noqa: BLE001 - logged and reported by health
            self._failed = True
            self._log({"event": "engine-failed", "error": type(error).__name__})
            return
        self._ready.set()
        self._log({"event": "engine-ready", "slots": self._jobs})

    @property
    def ready(self) -> bool:
        return self._ready.is_set()

    @property
    def failed(self) -> bool:
        return self._failed

    def health(self) -> tuple[int, dict]:
        ready = self.ready
        return (200 if ready else 503), {"ok": ready, "ready": ready, "engine": self.engine}

    def authorized(self, header: str | None) -> bool:
        return hmac.compare_digest((header or "").encode("utf-8", "replace"), self._token)

    def convert(self, request: dict) -> dict:
        if not self.ready:
            raise Refusal(503, "engine-unavailable", "The engine is still loading.", True)
        try:
            engine = self._slots.get_nowait()
        except queue.Empty:
            raise Refusal(429, "busy", "Every conversion slot is taken.", True) from None
        started = time.monotonic()
        outcome: dict = {}
        done = threading.Event()

        def work():
            try:
                outcome["value"] = engine.convert(request)
            except BaseException as error:  # noqa: BLE001 - handed to the request thread
                outcome["error"] = error
            finally:
                # The slot comes back only when the engine has stopped, even after a 504.
                self._slots.put(engine)
                done.set()

        threading.Thread(target=work, name=f"convert-{request['jobId']}", daemon=True).start()
        if not done.wait(request["deadlineMs"] / 1000):
            raise Refusal(504, "timeout", "The conversion ran past its deadline.", True)
        if "error" in outcome:
            raise outcome["error"]
        value = outcome["value"]
        if not value["markdown"].strip() and not value["pictures"]:
            raise Refusal(422, "no-content", "The file has no text or pictures Docling can read.")
        if len(value["markdown"].encode("utf-8")) > MAX_MARKDOWN_BYTES:
            raise Refusal(422, "too-much-text", "The file's text is longer than 8 MiB.")
        return {
            "contractVersion": CONTRACT_VERSION,
            "jobId": request["jobId"],
            "sourceSha256": request["sha256"],
            "engine": self.engine,
            "markdown": value["markdown"],
            "pictures": value["pictures"],
            "report": value["report"],
            "timings": {"convertMs": round((time.monotonic() - started) * 1000)},
        }


def forwarded_request_id(value) -> str | None:
    """The forwarded request ID when the whole value matches the pattern, otherwise None."""
    if isinstance(value, str) and REQUEST_ID_PATTERN.fullmatch(value):
        return value
    return None


def make_handler(service: ConvertService, log):
    class Handler(BaseHTTPRequestHandler):
        server_version = "atlas-convert"
        sys_version = ""
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):  # noqa: A002 - the base class's name
            pass

        def _send(self, status: int, body: dict) -> None:
            data = json.dumps(body, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if self.close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(data)

        def _refuse(self, refusal: Refusal) -> None:
            self._send(refusal.status, refusal.body())

        def do_GET(self):  # noqa: N802 - the base class's name
            if self.path == "/healthz":
                self._send(*service.health())
            elif self.path == "/v1/conversions":
                self.close_connection = True
                self._refuse(Refusal(405, "method-not-allowed", "Use POST."))
            else:
                self._refuse(Refusal(404, "not-found", "No such endpoint."))

        def do_POST(self):  # noqa: N802 - the base class's name
            started = time.monotonic()
            # Nothing of a refused request's body is read: the connection closes instead.
            self.close_connection = True
            entry = {"event": "conversion"}
            request_id = forwarded_request_id(self.headers.get("X-Request-Id"))
            if request_id:
                entry["requestId"] = request_id
            status = 500
            try:
                if self.path != "/v1/conversions":
                    raise Refusal(404 if self.path != "/healthz" else 405, "not-found", "No such endpoint.")
                if not service.authorized(self.headers.get("Authorization")):
                    raise Refusal(401, "unauthorized", "The bearer token was not accepted.")
                if (self.headers.get("Content-Type") or "").split(";")[0].strip() != "application/json":
                    raise Refusal(415, "unsupported", "The request must be JSON.")
                try:
                    length = int(self.headers.get("Content-Length") or "")
                except ValueError:
                    raise Refusal(411, "length-required", "Content-Length is required.") from None
                if length < 0:
                    raise Refusal(400, "invalid-request", "Content-Length is not valid.")
                if length > MAX_BODY_BYTES:
                    raise Refusal(413, "too-large", "The service converts files of at most 32 MiB.")
                raw = self.rfile.read(length)
                if len(raw) != length:
                    raise Refusal(400, "invalid-request", "The request body ended early.")
                try:
                    data = json.loads(raw)
                except (UnicodeDecodeError, json.JSONDecodeError):
                    raise Refusal(400, "invalid-request", "The request is not JSON.") from None
                del raw
                request = checked_request(data)
                del data
                entry.update(
                    jobId=request["jobId"], mediaType=request["mediaType"], bytes=len(request["bytes"])
                )
                answer = service.convert(request)
                entry.update(
                    pictures=len(answer["pictures"]),
                    pages=answer["report"]["pages"],
                )
                status = 200
                self._send(200, answer)
                entry["outcome"] = "converted"
            except Refusal as refusal:
                status = refusal.status
                entry["outcome"] = refusal.code
                self._refuse(refusal)
            except Exception as error:  # noqa: BLE001 - answered 500 without its text
                entry.update(outcome="engine-error", error=type(error).__name__)
                self._refuse(Refusal(500, "engine-error", "The engine failed on this file."))
            finally:
                entry.update(status=status, ms=round((time.monotonic() - started) * 1000))
                log(entry)

        def _not_allowed(self):
            self.close_connection = True
            self._refuse(Refusal(405, "method-not-allowed", "Method not allowed."))

        do_PUT = do_DELETE = do_PATCH = _not_allowed  # noqa: N815 - the base class's names

    return Handler


def json_log(entry: dict) -> None:
    sys.stdout.write(json.dumps({"service": "atlas-convert", **entry}) + "\n")
    sys.stdout.flush()


def fatal(message: str) -> None:
    sys.stderr.write(message + "\n")
    sys.exit(2)


def main() -> None:
    token = os.environ.get("ATLAS_CONVERT_SERVICE_TOKEN", "")
    if not TOKEN_RULE.match(token):
        fatal("ATLAS_CONVERT_SERVICE_TOKEN must be set (32 to 512 visible ASCII characters).")
    try:
        port = int(os.environ.get("PORT", "8091"))
        jobs = int(os.environ.get("ATLAS_CONVERT_MAX_JOBS", "2"))
        threads = int(
            os.environ.get("ATLAS_CONVERT_THREADS") or max(1, (os.cpu_count() or 1) // max(jobs, 1))
        )
    except ValueError:
        fatal("PORT, ATLAS_CONVERT_MAX_JOBS and ATLAS_CONVERT_THREADS must be whole numbers.")
    if not 1 <= port <= 65535:
        fatal("PORT must be a TCP port number.")
    if not 1 <= jobs <= 16 or not 1 <= threads <= 64:
        fatal("ATLAS_CONVERT_MAX_JOBS must be 1 to 16 and ATLAS_CONVERT_THREADS 1 to 64.")
    artifacts = os.environ.get("ATLAS_CONVERT_ARTIFACTS") or None
    service = ConvertService(
        token=token,
        engine_factory=lambda: DoclingEngine(artifacts, threads),
        jobs=jobs,
        version=DoclingEngine.version(),
        log=json_log,
    )
    server = ThreadingHTTPServer((os.environ.get("ATLAS_HOST", "127.0.0.1"), port), make_handler(service, json_log))
    server.daemon_threads = True
    threading.Thread(target=service.load, name="engine-load", daemon=True).start()
    json_log({"event": "listening", "port": port, "jobs": jobs, "threads": threads})

    def stop(_signum, _frame):
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    server.serve_forever()
    server.server_close()


if __name__ == "__main__":
    main()
