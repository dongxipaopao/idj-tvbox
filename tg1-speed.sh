#!/bin/bash
# tg1-speed v1 (2026-12-14)
# Problem: tg1 root says "tg mirror ok" but the module channel fill times out.
# Measured from outside: /s/<channel> on tg1 = 151,441 bytes UNCOMPRESSED,
# no cache (Cache-Control: no-store from t.me passed through), fresh t.me
# fetch every load. tg (Cloudflare) sends the same page as ~19.8KB br.
# Fixes, keeping the tg1-fix v3 layout (nginx stream 443 split, Caddy 9443,
# wa-proxy untouched, backend port detected not assumed):
#   1. Caddy: add "encode gzip zstd" to the tg1 site (~151KB -> ~20KB)
#   2. proxy.py: in-memory HTML page cache (120s) so module retries and
#      detail opens don't re-fetch t.me; strip Pragma/Expires no-cache
#      headers; allow+rewrite telegram.org like the tg Worker does.
# Idempotent. Prints a version banner first/last for screenshots.
set -u
echo "=================================================="
echo "===== tg1-speed v1 START $(date '+%F %T') ====="
echo "=================================================="
diag() { echo "DIAG: $*"; }
short() { printf '%s' "$1" | tr '\n' ' ' | cut -c1-160; }
fail() {
  echo "=================================================="
  echo "===== tg1-speed v1 FAIL: $1"
  echo "===== screenshot from 'tg1-speed v1 START' to here ====="
  exit 1
}

command -v caddy >/dev/null || fail "caddy not installed"

CADDYFILE="$(systemctl cat caddy 2>/dev/null | grep -oE -- '--config[= ][^ ]+' | head -1 | sed -E 's/--config[= ]//')"
[ -n "${CADDYFILE:-}" ] || CADDYFILE=/etc/caddy/Caddyfile
[ -f "$CADDYFILE" ] || fail "caddyfile $CADDYFILE missing; run tg1-fix first"
BACKEND="$(grep -oE 'reverse_proxy[[:space:]]+127\.0\.0\.1:[0-9]+' "$CADDYFILE" | grep -oE '[0-9]+$' | head -1)"
[ -n "${BACKEND:-}" ] || fail "no reverse_proxy backend found in $CADDYFILE"
PROXY_PY="$(systemctl cat tgproxy 2>/dev/null | grep -oE '/[^ ]*proxy\.py' | head -1)"
[ -n "${PROXY_PY:-}" ] || PROXY_PY=/opt/tgproxy/proxy.py
[ -f "$PROXY_PY" ] || fail "$PROXY_PY missing; tg1-deploy.sh must run first"
diag "caddyfile=$CADDYFILE backend=$BACKEND proxy=$PROXY_PY"
diag "before: $(curl -sk --max-time 15 -H 'Accept-Encoding: gzip' -o /dev/null -w 'channel code=%{http_code} time=%{time_total}s wire=%{size_download}B' https://tg1.beipao.dpdns.org/s/ucquark || echo unreachable)"

# ---------- 1. proxy.py with page cache (same port, same media streaming) ----------
sudo cp "$PROXY_PY" "$PROXY_PY.bak-speed-$(date +%s)"
TMP_PY="$(mktemp)"
cat > "$TMP_PY" <<'PY'
import re, ssl, http.client, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
UA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
HOP={"host","connection","keep-alive","transfer-encoding","upgrade","referer","accept-encoding"}
# HTML page cache: module channel fill retries/reopens hit this instead of
# re-fetching t.me every time (2026-12-14 timeouts). Media never cached here.
CACHE={}; CACHE_LOCK=threading.Lock(); CACHE_TTL=120
def upstream(path):
    m=re.match(r"^/(https?):/+(.+)$",path,re.I)
    if m:
        rest=m.group(2)
        if re.match(r"^((www\.)?t\.me|telegram\.me|telegram\.dog)(/|$)",rest,re.I): return "https://"+rest
        if re.match(r"^(cdn\d*\.)?telesco\.pe(/|$)",rest,re.I): return "https://"+rest
        if re.match(r"^telegram\.org(/|$)",rest,re.I): return "https://"+rest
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
        cacheable = self.command=="GET" and not self.headers.get("Range")
        if cacheable:
            with CACHE_LOCK:
                hit=CACHE.get(self.path)
            if hit and time.time()-hit[0]<CACHE_TTL:
                return self.send_html(hit[1],hit[2])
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
        if "text/html" in ctype:
            html=resp.read().decode("utf-8","replace"); conn.close()
            html=re.sub(r"https://cdn(\d*)\.telesco\.pe/",origin+r"/https://cdn\1.telesco.pe/",html,flags=re.I)
            html=re.sub(r"https://telesco\.pe/",origin+"/https://telesco.pe/",html,flags=re.I)
            html=re.sub(r"https://(?:www\.)?t\.me/",origin+"/https://t.me/",html,flags=re.I)
            html=re.sub(r"https://telegram\.(?:me|dog)/",origin+"/https://t.me/",html,flags=re.I)
            html=re.sub(r"(?<!:)//cdn(\d*)\.telesco\.pe/",origin+r"/https://cdn\1.telesco.pe/",html,flags=re.I)
            html=re.sub(r"(?<!:)//telegram\.org/",origin+"/https://telegram.org/",html,flags=re.I)
            html=re.sub(r"(?<!:)//(?:www\.)?t\.me/",origin+"/https://t.me/",html,flags=re.I)
            body=html.encode()
            if cacheable and resp.status==200:
                with CACHE_LOCK:
                    if len(CACHE)>200: CACHE.clear()
                    CACHE[self.path]=(time.time(),resp.status,body)
            return self.send_html(resp.status,body)
        self.send_response(resp.status)
        for k,v in resp.getheaders():
            lk=k.lower()
            if lk in HOP or lk in ("content-length","content-encoding","x-frame-options","content-security-policy","strict-transport-security","set-cookie","pragma","expires"): continue
            self.send_header(k,v)
        self.send_header("Access-Control-Allow-Origin","*")
        self.send_header("Access-Control-Expose-Headers","Content-Range, Content-Length")
        length=resp.getheader("Content-Length")
        if length: self.send_header("Content-Length",length)
        self.end_headers()
        if self.command!="HEAD":
            while True:
                chunk=resp.read(65536)
                if not chunk: break
                self.wfile.write(chunk)
        conn.close()
    def send_html(self,status,body):
        self.send_response(status)
        self.send_header("Content-Type","text/html; charset=utf-8")
        self.send_header("Cache-Control","public, max-age=60")
        self.send_header("Access-Control-Allow-Origin","*")
        self.send_header("Access-Control-Expose-Headers","Content-Range, Content-Length")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        if self.command!="HEAD": self.wfile.write(body)
    def send_text(self,code,text):
        body=text.encode()
        self.send_response(code)
        self.send_header("Content-Type","text/plain; charset=utf-8")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers(); self.wfile.write(body)
ThreadingHTTPServer(("127.0.0.1",__PORT__),H).serve_forever()
PY
sed -i "s/__PORT__/$BACKEND/" "$TMP_PY"
python3 -m py_compile "$TMP_PY" || fail "new proxy.py does not compile"
sudo cp "$TMP_PY" "$PROXY_PY"; rm -f "$TMP_PY"
sudo systemctl restart tgproxy || true
backend=""
for i in $(seq 1 10); do
  backend="$(curl -s --max-time 5 "http://127.0.0.1:$BACKEND/" || true)"
  case "$backend" in *"tg mirror ok"*) break ;; esac
  sleep 1
done
diag "backend $BACKEND -> $(short "$backend")"
case "$backend" in *"tg mirror ok"*) ;; *) fail "tgproxy backend not ok after restart" ;; esac

# ---------- 2. Caddy encode (gzip/zstd) in the tg1 site block ----------
sudo cp "$CADDYFILE" "$CADDYFILE.bak-speed-$(date +%s)"
if grep -qE '^[[:space:]]*encode[[:space:]]' "$CADDYFILE"; then
  diag "caddy encode already present"
else
  sudo python3 - "$CADDYFILE" <<'PYEOF'
import re, sys
path = sys.argv[1]
s = open(path).read()
# insert encode as first directive of the tg1 https site block
s2, n = re.subn(r"(tg1\.beipao\.dpdns\.org[^\n{]*\{\n)", r"\1\tencode gzip zstd\n", s, count=1)
if n == 0:
    print("NO-SITE-MATCH"); sys.exit(1)
open(path, "w").write(s2)
print("encode inserted")
PYEOF
  [ $? -eq 0 ] || fail "could not insert encode into $CADDYFILE"
fi
sudo caddy fmt --overwrite "$CADDYFILE" >/dev/null 2>&1 || true
sudo caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1 || fail "caddy validate $CADDYFILE"
for d in /var/lib/caddy/.config/caddy /root/.config/caddy "$HOME/.config/caddy"; do
  [ -f "$d/autosave.json" ] && sudo rm -f "$d/autosave.json"
done
sudo systemctl restart caddy || { sudo journalctl -u caddy -n 15 --no-pager | sed 's/^/DIAG: /'; fail "caddy restart"; }
sleep 2

# ---------- 3. verify ----------
root="$(curl -sk --max-time 15 https://tg1.beipao.dpdns.org/ || true)"
diag "public root -> $(short "$root")"
for i in 1 2; do
  diag "channel try$i: $(curl -sk --max-time 30 -H 'Accept-Encoding: gzip' -D /tmp/tg1-speed-h.txt -o /dev/null -w 'code=%{http_code} time=%{time_total}s wire=%{size_download}B' https://tg1.beipao.dpdns.org/s/ucquark || echo FAIL) $(grep -i '^content-encoding:' /tmp/tg1-speed-h.txt | tr -d '\r')"
done
diag "wa-proxy: $(sudo docker ps --filter name=wa-proxy --format '{{.Names}} {{.Status}}' 2>/dev/null || echo 'docker check unavailable')"
case "$root" in
  *"tg mirror ok"*)
    echo "=================================================="
    echo "===== tg1-speed v1 SUCCESS: gzip + page cache on ====="
    echo "===== channel wire size above should be ~20KB, not 151KB ====="
    echo "==================================================" ;;
  *) fail "public root not 'tg mirror ok'" ;;
esac
