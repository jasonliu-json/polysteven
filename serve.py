"""Run the standalone PolySteven website on loopback."""

import argparse
from http import HTTPStatus
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

from build import render


PROJECT = Path(__file__).resolve().parent
COOKIE = "polysteven_session"
SESSION = re.compile(r"fcs_[a-f0-9]{64}")
INVITE = re.compile(r"fc_[a-f0-9]{32}")
ACTIONS = {"state", "signIn", "signOut", "inviteMember", "postChat", "chatHistory", "setSubscription", "bet", "removeBet", "previewResolution", "resolve", "settle", "setBettorVisibility", "setBetLimits"}
MAX_AGE = 90 * 86400


class Site(BaseHTTPRequestHandler):
    def send_body(self, status, body, content_type, cookie=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        if cookie is not None:
            age = MAX_AGE if cookie else 0
            self.send_header("Set-Cookie", f"{COOKIE}={cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, body, status=HTTPStatus.OK, cookie=None):
        self.send_body(status, json.dumps(body).encode(), "application/json; charset=utf-8", cookie)

    def valid_host(self):
        return self.headers.get("Host") == self.server.host

    def do_GET(self):
        if not self.valid_host():
            return self.send_json({"error": "Invalid host."}, HTTPStatus.FORBIDDEN)
        if self.path != "/":
            return self.send_json({"error": "Not found."}, HTTPStatus.NOT_FOUND)
        self.send_body(HTTPStatus.OK, self.server.index, "text/html; charset=utf-8")

    def session(self):
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie", ""))
        except CookieError:
            return ""
        token = cookies[COOKIE].value if COOKIE in cookies else ""
        return token if SESSION.fullmatch(token) else ""

    def call_sheet(self, action, credential="", inputs=None):
        payload = json.dumps({
            "action": action, "credential": credential, "key": self.server.key, "input": inputs or {},
        }).encode()
        request = Request(self.server.upstream, data=payload, headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=20) as response:
            if response.headers.get_content_type() != "application/json":
                raise ValueError("Expected a JSON response from Apps Script")
            result = json.load(response)
        if not isinstance(result, dict) or not ("result" in result or "error" in result):
            raise ValueError("Invalid Apps Script response")
        return result

    def do_POST(self):
        if not self.valid_host() or self.headers.get("Origin") != f"http://{self.server.host}":
            return self.send_json({"error": "Invalid origin."}, HTTPStatus.FORBIDDEN)
        if self.path != "/api/markets":
            return self.send_json({"error": "Not found."}, HTTPStatus.NOT_FOUND)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 4096 or self.headers.get_content_type() != "application/json":
                raise ValueError("Invalid request size or content type")
            body = json.loads(self.rfile.read(size))
            action = body["action"]
            inputs = body.get("input", {})
            if action not in ACTIONS or not isinstance(inputs, dict):
                raise ValueError("Invalid action or input")
        except (AttributeError, KeyError, TypeError, ValueError):
            return self.send_json({"error": "Invalid request."}, HTTPStatus.BAD_REQUEST)

        token = self.session()
        try:
            if action == "signIn":
                invite = body.get("invite")
                if not isinstance(invite, str) or not INVITE.fullmatch(invite):
                    return self.send_json({"error": "Enter a valid invite code."}, HTTPStatus.BAD_REQUEST)
                result = self.call_sheet(action, invite, inputs)
                if "error" in result:
                    return self.send_json(result, HTTPStatus.UNAUTHORIZED)
                joined = result["result"]
                if not SESSION.fullmatch(joined["token"]):
                    raise ValueError("Invalid session returned from Apps Script")
                return self.send_json({"result": {"snapshot": joined["snapshot"]}}, cookie=joined["token"])
            if action == "signOut":
                if token:
                    self.call_sheet(action, token)
                return self.send_json({"result": True}, cookie="")
            if not token and action not in ("state", "chatHistory", "setSubscription"):
                return self.send_json({"error": "Join with your invite code first."}, HTTPStatus.UNAUTHORIZED)

            result = self.call_sheet("browse" if not token and action == "state" else action, token, inputs)
            error = result.get("error", "")
            if token and error.startswith("Your sign-in expired."):
                if action == "state":
                    return self.send_json(self.call_sheet("browse", inputs=inputs), cookie="")
                return self.send_json(result, HTTPStatus.UNAUTHORIZED, cookie="")
            return self.send_json(result)
        except (KeyError, OSError, TypeError, ValueError):
            if action == "signOut":
                return self.send_json({"result": True}, cookie="")
            return self.send_json({"error": "Couldn’t connect to the markets. Try again."}, HTTPStatus.BAD_GATEWAY)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8205)
    args = parser.parse_args()
    try:
        config = json.loads((PROJECT / ".polysteven-local.json").read_text())
        upstream = config["url"]
        key = config["key"]
        if not re.fullmatch(r"https://script\.google\.com/macros/s/[\w-]+/exec", upstream):
            raise ValueError("Set url to an Apps Script /exec URL.")
        if not re.fullmatch(r"[a-f0-9]{64}", key):
            raise ValueError("Set key to a 64-character hexadecimal secret.")
    except (OSError, KeyError, TypeError, ValueError) as error:
        parser.error(f"Check .polysteven-local.json. {error}")

    index = render("/api/markets").encode("utf-8")
    with ThreadingHTTPServer(("127.0.0.1", args.port), Site) as server:
        server.upstream = upstream
        server.key = key
        server.host = f"127.0.0.1:{server.server_port}"
        server.index = index
        print(f"PolySteven running at http://{server.host}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
