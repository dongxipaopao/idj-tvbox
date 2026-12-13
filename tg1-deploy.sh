#!/bin/bash
# TG web proxy relay on this EC2 -> https://tg1.beipao.dpdns.org
set -e
# Kill old proxy versions holding 80/443/8080/8080
sudo systemctl stop tgproxy 2>/dev/null || true
sudo pkill -f "/opt/tgproxy/proxy.py" 2>/dev/null || true
for port in 80 443; do sudo fuser -k ${port}/tcp 2>/dev/null || sudo ss -tlnp "sport = :${port}" 2>/dev/null | grep -o "pid=[0-9]*" | cut -d= -f2 | xargs -r sudo kill -9 2>/dev/null || true; done
sleep 1
sudo mkdir -p /opt/tgproxy
sudo tee /opt/tgproxy/proxy.py >/dev/null <<'PY'
import re, ssl, http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
UA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
HOP={"host","connection","keep-alive","transfer-encoding","upgrade","referer","accept-encoding"}
def upstream(path):
    m=re.match(r"^/(https?):/+(.+)$",path,re.I)
    if m:
        rest=m.group(2)
        if re.match(r"^((www\.)?t\.me|telegram\.me|telegram\.dog)(/|$)",rest,re.I): return "https://"+rest
        if re.match(r"^(cdn\d*\.)?telesco\.pe(/|$)",rest,re.I): return "https://"+rest
        return None
    if path in ("/",""): return "ROOT"
    return "https://t.me"+path
class H(BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def log_message(self,*a): pass
    def do_GET(self): self.handle_req()
    def do_HEAD(self): self.handle_req()
    def handle_req(self):
        u=urlsplit(self.path); up=upstream(u.path)
        if up is None: return self.send_text(400,"unsupported host\n")
        if up=="ROOT": return self.send_text(200,"tg mirror ok\n")
        target=up+("?"+u.query if u.query else "")
        for _ in range(5):
            t=urlsplit(target)
            conn=http.client.HTTPSConnection(t.hostname,443,timeout=30,context=ssl.create_default_context())
            headers={k:v for k,v in self.headers.items() if k.lower() not in HOP}
            headers.update({"User-Agent":UA,"Referer":"https://t.me/","Accept-Language":"zh-CN,zh;q=0.9,en;q=0.8","Accept-Encoding":"identity"})
            try:
                conn.request(self.command,t.path+("?"+t.query if t.query else ""),headers=headers)
                resp=conn.getresponse()
            except Exception:
                return self.send_text(502,"upstream error\n")
            if resp.status in (301,302,303,307,308) and resp.getheader("Location"):
                loc=resp.getheader("Location"); resp.read(); conn.close()
                target=loc if loc.startswith("http") else "https://"+t.hostname+loc
                continue
            break
        ctype=(resp.getheader("Content-Type") or "").lower()
        origin="https://tg1.beipao.dpdns.org"
        self.send_response(resp.status)
        for k,v in resp.getheaders():
            lk=k.lower()
            if lk in HOP or lk in ("content-length","content-encoding","x-frame-options","content-security-policy","strict-transport-security","set-cookie"): continue
            self.send_header(k,v)
        self.send_header("Access-Control-Allow-Origin","*")
        self.send_header("Access-Control-Expose-Headers","Content-Range, Content-Length")
        if "text/html" in ctype:
            html=resp.read().decode("utf-8","replace")
            html=re.sub(r"https://cdn(\d*)\.telesco\.pe/",origin+r"/https://cdn\1.telesco.pe/",html,flags=re.I)
            html=re.sub(r"https://telesco\.pe/",origin+"/https://telesco.pe/",html,flags=re.I)
            html=re.sub(r"https://(?:www\.)?t\.me/",origin+"/https://t.me/",html,flags=re.I)
            html=re.sub(r"https://telegram\.(?:me|dog)/",origin+"/https://t.me/",html,flags=re.I)
            body=html.encode()
            self.send_header("Content-Type","text/html; charset=utf-8")
            self.send_header("Content-Length",str(len(body)))
            self.end_headers()
            if self.command!="HEAD": self.wfile.write(body)
        else:
            length=resp.getheader("Content-Length")
            if length: self.send_header("Content-Length",length)
            self.end_headers()
            if self.command!="HEAD":
                while True:
                    chunk=resp.read(65536)
                    if not chunk: break
                    self.wfile.write(chunk)
        conn.close()
    def send_text(self,code,text):
        body=text.encode()
        self.send_response(code)
        self.send_header("Content-Type","text/plain; charset=utf-8")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers(); self.wfile.write(body)
ThreadingHTTPServer(("127.0.0.1",8080),H).serve_forever()
PY
sudo tee /etc/systemd/system/tgproxy.service >/dev/null <<'EOF'
[Unit]
Description=TG web proxy
After=network.target
[Service]
ExecStart=/usr/bin/python3 /opt/tgproxy/proxy.py
Restart=always
[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable tgproxy
sudo systemctl restart tgproxy
if ! command -v caddy >/dev/null; then
  sudo apt-get update -y
  sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
  sudo apt-get update -y
  sudo apt-get install -y caddy
fi
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
{
	email dongxipaopao@gmail.com
}
tg1.beipao.dpdns.org {
	reverse_proxy 127.0.0.1:8080
}
EOF
sudo caddy fmt --overwrite /etc/caddy/Caddyfile || true
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
# Free 80/443 if a default web server grabbed them
for svc in apache2 nginx; do
  if systemctl is-active --quiet $svc 2>/dev/null; then
    echo "stopping $svc (holding 80/443)"
    sudo systemctl disable --now $svc || true
  fi
done
sudo ss -tlnp | grep -E ':(80|443) ' || true
sudo systemctl reset-failed caddy || true
sudo systemctl enable caddy || true
sudo systemctl restart caddy || { sudo journalctl -u caddy -n 40 --no-pager; exit 1; }
sleep 3
curl -s http://127.0.0.1:8080/ ; echo
curl -sk https://tg1.beipao.dpdns.org/ ; echo
echo "DONE: https://tg1.beipao.dpdns.org"
