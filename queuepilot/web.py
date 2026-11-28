"""Serve the workshop and the bounded, stateless comparison endpoint."""
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import socket

from .simulation import BASELINE, CANDIDATE, compare, generate


ASSETS = Path(__file__).with_name("static")
ROUTES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
}


class Workshop(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def reply(self, result, payload, content_type="application/json; charset=utf-8"):
        self.send_response(result)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'")
        self.end_headers()
        self.wfile.write(payload)

    def json(self, result, value):
        self.reply(result, json.dumps(value, allow_nan=False).encode())

    def do_GET(self):
        if self.path not in ROUTES:
            self.json(HTTPStatus.NOT_FOUND, {"error": "Page not found."})
            return
        name, content_type = ROUTES[self.path]
        self.reply(HTTPStatus.OK, (ASSETS / name).read_bytes(), content_type)

    def do_POST(self):
        if self.path != "/api/compare":
            self.json(HTTPStatus.NOT_FOUND, {"error": "Page not found."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 1 <= length <= 16_384:
                self.json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Send a JSON body under 16 KiB."})
                return
            config = json.loads(self.rfile.read(length))
            if not isinstance(config, dict):
                raise ValueError("Provide a JSON object with the two plans.")
            scenario = config.get("scenario", "semester")
            seed = config.get("seed", 42)
            tickets = generate(scenario, seed)
            report = compare(tickets, config.get("baseline", BASELINE), config.get("candidate", CANDIDATE),
                             config.get("sla_minutes", 15), config.get("hourly_rate", 220))
        except (json.JSONDecodeError, UnicodeDecodeError, RecursionError):
            self.json(HTTPStatus.BAD_REQUEST, {"error": "Send a valid JSON object."})
        except ValueError as exc:
            self.json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        except socket.timeout:
            self.json(HTTPStatus.REQUEST_TIMEOUT, {"error": "Request body took too long."})
        else:
            self.json(HTTPStatus.OK, {"scenario": scenario, "seed": seed, **report})


def run(port=8141):
    if not 1 <= port <= 65_535:
        raise ValueError("Use a port number from 1 to 65535.")
    with ThreadingHTTPServer(("127.0.0.1", port), Workshop) as server:
        print(f"QueuePilot is running at http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
