#!/usr/bin/env python3
"""Servidor HTTP con soporte real de Range (206 Partial Content) y prueba DLNA para Riviera TV."""
import http.server
import json
import mimetypes
import os
import re
import socketserver
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = 8000
TV_IP = "192.168.18.250"
DLNA_CONTROL = f"http://{TV_IP}:38400/upnp/control/mingusavtr"


def dlna_play(media_url, title="Dev TV Test"):
    """Envia una URL de video al MediaRenderer DLNA del televisor (puerto 38400)."""
    def soap_call(action, body_inner):
        envelope = (
            '<?xml version="1.0" encoding="utf-8"?>'
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
            's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'
            '<s:Body>' + body_inner + '</s:Body></s:Envelope>'
        ).encode("utf-8")
        req = urllib.request.Request(
            DLNA_CONTROL,
            data=envelope,
            headers={
                "Content-Type": 'text/xml; charset="utf-8"',
                "SOAPACTION": f'"urn:schemas-upnp-org:service:AVTransport:1#{action}"',
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=4) as r:
            return r.status, r.read().decode("utf-8", "replace")

    # 1. Stop previo (ignora error si ya estaba detenido)
    try:
        soap_call("Stop", '<u:Stop xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID></u:Stop>')
    except Exception:
        pass

    # 2. SetAVTransportURI
    didl = (
        '&lt;DIDL-Lite xmlns=&quot;urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/&quot; '
        'xmlns:dc=&quot;http://purl.org/dc/elements/1.1/&quot; '
        'xmlns:upnp=&quot;urn:schemas-upnp-org:metadata-1-0/upnp/&quot;&gt;'
        '&lt;item id=&quot;1&quot; parentID=&quot;0&quot; restricted=&quot;1&quot;&gt;'
        f'&lt;dc:title&gt;{title}&lt;/dc:title&gt;'
        '&lt;upnp:class&gt;object.item.videoItem&lt;/upnp:class&gt;'
        f'&lt;res protocolInfo=&quot;http-get:*:video/mp4:*&quot;&gt;{media_url}&lt;/res&gt;'
        '&lt;/item&gt;&lt;/DIDL-Lite&gt;'
    )
    st1, _ = soap_call(
        "SetAVTransportURI",
        '<u:SetAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">'
        '<InstanceID>0</InstanceID>'
        f'<CurrentURI>{media_url}</CurrentURI>'
        f'<CurrentURIMetaData>{didl}</CurrentURIMetaData>'
        '</u:SetAVTransportURI>',
    )
    # 3. Play
    st2, _ = soap_call(
        "Play",
        '<u:Play xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">'
        '<InstanceID>0</InstanceID><Speed>1</Speed></u:Play>',
    )
    return {"ok": True, "set_uri_status": st1, "play_status": st2, "url": media_url}


class RangeRequestHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send_json(self, obj, status=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def _resolve_file(self, url_path):
        clean = url_path.split("?", 1)[0]
        if clean == "/":
            clean = "/index.html"
        rel = os.path.normpath(clean.lstrip("/"))
        if rel.startswith(".."):
            return None
        full = os.path.join(ROOT, rel)
        if os.path.isfile(full):
            return full
        return None

    def _serve_file(self, send_body=True):
        if self.path.startswith("/api/dlna-test"):
            try:
                res = dlna_play("http://192.168.18.95:8000/test.mp4", "Dev TV Prueba Local")
                return self._send_json(res, 200)
            except Exception as e:
                return self._send_json({"ok": False, "error": str(e)}, 500)

        full = self._resolve_file(self.path)
        if not full:
            self.send_error(404, "File not found")
            return

        size = os.path.getsize(full)
        ctype, _ = mimetypes.guess_type(full)
        if full.endswith(".mp4"):
            ctype = "video/mp4"
        ctype = ctype or "application/octet-stream"

        range_hdr = self.headers.get("Range")
        start = 0
        end = size - 1
        status = 200

        if range_hdr:
            m = re.match(r"bytes=(\d*)-(\d*)", range_hdr.strip())
            if m:
                if m.group(1):
                    start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
                if start >= size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                status = 206

        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        self.send_header("Access-Control-Allow-Origin", "*")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()

        if not send_body:
            return

        with open(full, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(65536, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break
                remaining -= len(chunk)

    def do_HEAD(self):
        self._serve_file(send_body=False)

    def do_GET(self):
        self._serve_file(send_body=True)


class ThreadingTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    print(f"Dev TV server escuchando en http://0.0.0.0:{PORT}/ (con soporte HTTP 206 Range + DLNA)")
    with ThreadingTCPServer(("0.0.0.0", PORT), RangeRequestHandler) as httpd:
        httpd.serve_forever()
