"""HTTP health entry point for the Vercel worker project."""

import json
from importlib import import_module


def health_app(environ, start_response):
    path = environ["PATH_INFO"]
    method = environ["REQUEST_METHOD"]
    headers = [("Content-Type", "application/json"), ("Cache-Control", "no-store")]

    if path not in {"/", "/healthz"}:
        status = "404 Not Found"
        payload = {"error": "not_found"}
    elif method not in {"GET", "HEAD"}:
        status = "405 Method Not Allowed"
        headers.append(("Allow", "GET, HEAD"))
        payload = {"error": "method_not_allowed"}
    else:
        try:
            for name in ("pymupdf", "PIL", "docx", "pyzipper"):
                import_module(name)
        except (ImportError, OSError):
            status = "503 Service Unavailable"
            payload = {"service": "catbot-workers", "status": "missing_dependencies"}
        else:
            status = "200 OK"
            payload = {"service": "catbot-workers", "status": "ok"}

    body = json.dumps(payload).encode("utf-8")
    headers.append(("Content-Length", str(len(body))))
    start_response(status, headers)
    return [] if method == "HEAD" else [body]


app = health_app
