#!/bin/bash
# tg1-fix v3 (2026-12-14)
# NOTE: the "FAIL: tg1 still not returning..." screenshot after v2 was v1's
# wording -- v2 never actually ran (old command re-run / cache). v3 prints a
# big version banner first and last so a screenshot proves which version ran,
# never dumps full HTML (that pushed diagnostics off-screen), and covers the
# remaining squatter/config traps v2 missed:
#   1. nginx http sites in conf.d/ too, not only sites-enabled/
#   2. Caddy config path taken from the systemd unit, not assumed;
#      stale Caddy autosave (--resume) removed so the file really applies
#   3. tgproxy file taken from its systemd unit ExecStart
#   4. layered checks: backend -> Caddy 9443 loopback -> stream 443 -> public
# WhatsApp proxy container/certificate untouched. Idempotent.
set -u
echo "=================================================="
echo "===== tg1-fix v3 START $(date '+%F %T') ====="
echo "=================================================="
diag() { echo "DIAG: $*"; }
short() { printf '%s' "$1" | tr '\n' ' ' | cut -c1-160; }
fail() {
  echo "=================================================="
  echo "===== tg1-fix v3 FAIL: $1"
  echo "===== screenshot from 'tg1-fix v3 START' to here ====="
  exit 1
}

command -v caddy >/dev/null || fail "caddy not installed"
command -v nginx >/dev/null || fail "nginx not installed"

# ---------- diagnostics BEFORE ----------
diag "listeners:"
sudo ss -tlnp 2>/dev/null | grep -E ':(80|443|8080|9443|10443|18080|2019) ' || diag "(none of 80/443/8080/9443/10443/18080/2019 listening)"
for svc in caddy nginx tgproxy; do
  diag "$svc active=$(systemctl is-active "$svc" 2>/dev/null)"
done
diag "caddy unit ExecStart: $(systemctl cat caddy 2>/dev/null | grep -E '^ExecStart' | head -1)"
diag "tgproxy unit ExecStart: $(systemctl cat tgproxy 2>/dev/null | grep -E '^ExecStart' | head -1)"
diag "nginx listen lines:"
sudo nginx -T 2>/dev/null | grep -E '^\s*listen\s' | sed 's/^/DIAG:   /' || true
diag "sites-enabled: $(ls /etc/nginx/sites-enabled/ 2>/dev/null | tr '\n' ' ')"
diag "conf.d: $(ls /etc/nginx/conf.d/ 2>/dev/null | tr '\n' ' ')"
diag "curl 127.0.0.1:8080 -> $(short "$(curl -s --max-time 5 http://127.0.0.1:8080/ 2>/dev/null)")"
diag "curl 127.0.0.1:18080 -> $(short "$(curl -s --max-time 5 http://127.0.0.1:18080/ 2>/dev/null)")"

# ---------- locate real config files from units ----------
CADDYFILE="$(systemctl cat caddy 2>/dev/null | grep -oE -- '--config[= ][^ ]+' | head -1 | sed -E 's/--config[= ]//')"
[ -n "${CADDYFILE:-}" ] || CADDYFILE=/etc/caddy/Caddyfile
diag "caddy config file: $CADDYFILE"
PROXY_PY="$(systemctl cat tgproxy 2>/dev/null | grep -oE '/[^ ]*proxy\.py' | head -1)"
[ -n "${PROXY_PY:-}" ] || PROXY_PY=/opt/tgproxy/proxy.py
diag "tgproxy file: $PROXY_PY"
[ -f "$PROXY_PY" ] || fail "$PROXY_PY missing; tg1-deploy.sh must run first"
diag "proxy listen line: $(grep -nE 'ThreadingHTTPServer|HTTPServer|PORT *=' "$PROXY_PY" | head -2 | tr '\n' ' ')"

# ---------- 1. disable nginx http sites squatting 80/8080 (all dirs) ----------
sudo mkdir -p /etc/nginx/disabled-tg1fix
for f in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
  [ -e "$f" ] || continue
  if sudo grep -Eq 'listen[[:space:]]+(\[::\]:)?(80|8080)([[:space:];]|$)' "$f"; then
    diag "disabling nginx site $f (listens on 80/8080)"
    sudo mv "$f" "/etc/nginx/disabled-tg1fix/$(basename "$f").$(date +%s)"
  fi
done
sudo rm -f /etc/nginx/sites-enabled/default

# ---------- 2. nginx stream ALPN splitter on public 443 ----------
sudo mkdir -p /etc/nginx/stream.d
sudo tee /etc/nginx/stream.d/wa-tg-split.conf >/dev/null <<'EOF'
stream {
map $ssl_preread_alpn_protocols $wa_tg_backend {
    ~*h2          127.0.0.1:9443;
    ~*http/1\.1   127.0.0.1:9443;
    ~*acme-tls/1  127.0.0.1:9443;
    default       127.0.0.1:10443;
}
server {
    listen 443;
    listen [::]:443;
    ssl_preread on;
    proxy_pass $wa_tg_backend;
    proxy_connect_timeout 10s;
    proxy_timeout 1h;
}
}
EOF
if ! grep -q "stream.d" /etc/nginx/nginx.conf; then
  sudo sed -i 's|^http {|include /etc/nginx/stream.d/*.conf;\n\nhttp {|' /etc/nginx/nginx.conf
fi
sudo nginx -t 2>&1 | sed 's/^/DIAG: nginx-t: /' || fail "nginx config test"
sudo systemctl enable nginx >/dev/null 2>&1 || true
sudo systemctl restart nginx || { sudo journalctl -u nginx -n 15 --no-pager | sed 's/^/DIAG: /'; fail "nginx restart"; }
diag "nginx restarted, listeners now:"
sudo ss -tlnp 2>/dev/null | grep -E ':(80|443|8080) ' | sed 's/^/DIAG:   /' || diag "  (80/443/8080 none)"

# ---------- 3. tgproxy on a verified-free port ----------
sudo systemctl stop tgproxy 2>/dev/null || true
sudo pkill -f "$PROXY_PY" 2>/dev/null || true
sleep 1
BACKEND=""
for p in 18080 18081 18082 28080; do
  if ! sudo ss -tln "sport = :$p" 2>/dev/null | grep -q LISTEN; then BACKEND=$p; break; fi
done
[ -n "$BACKEND" ] || fail "no free backend port in 18080/18081/18082/28080"
diag "tgproxy backend port: $BACKEND"
sudo cp "$PROXY_PY" "$PROXY_PY.bak-$(date +%s)"
# patch ("127.0.0.1", 8080) / ('127.0.0.1',8080) / PORT = 8080 variants
sudo python3 - "$PROXY_PY" "$BACKEND" <<'PYEOF'
import re, sys
path, port = sys.argv[1], sys.argv[2]
s = open(path).read()
s2 = re.sub(r"""(["']127\.0\.0\.1["']\s*,\s*)\d+""", r"\g<1>" + port, s)
if s2 == s:
    s2 = re.sub(r"(?m)^(\s*PORT\s*=\s*)\d+", r"\g<1>" + port, s)
open(path, "w").write(s2)
print("patched" if s2 != s else "NO-PATCH-MATCH")
PYEOF
diag "proxy listen line now: $(grep -nE 'ThreadingHTTPServer|HTTPServer|PORT *=' "$PROXY_PY" | head -2 | tr '\n' ' ')"
sudo systemctl daemon-reload
sudo systemctl enable tgproxy >/dev/null 2>&1 || true
sudo systemctl restart tgproxy || true
backend=""
for i in $(seq 1 10); do
  backend="$(curl -s --max-time 5 "http://127.0.0.1:$BACKEND/" || true)"
  case "$backend" in *"tg mirror ok"*) break ;; esac
  sleep 1
done
diag "backend $BACKEND -> $(short "$backend")"
case "$backend" in
  *"tg mirror ok"*) ;;
  *)
    sudo ss -tlnp | grep -E ":($BACKEND|8080) " | sed 's/^/DIAG:   /' || true
    sudo journalctl -u tgproxy -n 15 --no-pager | sed 's/^/DIAG: /' || true
    fail "tgproxy backend on $BACKEND not 'tg mirror ok'" ;;
esac

# ---------- 4. Caddy: write the unit's real config, drop stale autosave ----------
sudo cp "$CADDYFILE" "$CADDYFILE.bak-tg1fix-$(date +%s)" 2>/dev/null || true
sudo mkdir -p "$(dirname "$CADDYFILE")"
sudo tee "$CADDYFILE" >/dev/null <<EOF
{
	email dongxipaopao@gmail.com
}
https://tg1.beipao.dpdns.org:9443 {
	bind 127.0.0.1
	tls {
		issuer acme {
			alt_tlsalpn_port 9443
		}
	}
	reverse_proxy 127.0.0.1:$BACKEND
}
http://tg1.beipao.dpdns.org {
	redir https://{host}{uri} permanent
}
EOF
sudo caddy fmt --overwrite "$CADDYFILE" >/dev/null 2>&1 || true
sudo caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1 || fail "caddy validate $CADDYFILE"
sudo systemctl stop caddy 2>/dev/null || true
# --resume would resurrect the old config from autosave; remove it
for d in /var/lib/caddy/.config/caddy /root/.config/caddy "$HOME/.config/caddy"; do
  if [ -f "$d/autosave.json" ]; then diag "removing stale caddy autosave $d/autosave.json"; sudo rm -f "$d/autosave.json"; fi
done
sudo systemctl enable caddy >/dev/null 2>&1 || true
sudo systemctl restart caddy || { sudo journalctl -u caddy -n 15 --no-pager | sed 's/^/DIAG: /'; fail "caddy restart"; }
sleep 2
diag "caddy active=$(systemctl is-active caddy 2>/dev/null)"
diag "caddy running config mentions backend $BACKEND: $(curl -s --max-time 5 http://localhost:2019/config/ 2>/dev/null | grep -c "$BACKEND") time(s)"

# ---------- 5. layered verification ----------
l1="$(curl -sk --max-time 10 --resolve tg1.beipao.dpdns.org:9443:127.0.0.1 https://tg1.beipao.dpdns.org:9443/ || true)"
diag "layer caddy-9443-loopback -> $(short "$l1")"
l2="$(curl -sk --max-time 10 --resolve tg1.beipao.dpdns.org:443:127.0.0.1 https://tg1.beipao.dpdns.org/ || true)"
diag "layer stream-443-loopback -> $(short "$l2")"
web=""
for i in $(seq 1 10); do
  web="$(curl -sk --max-time 15 https://tg1.beipao.dpdns.org/ || true)"
  case "$web" in *"tg mirror ok"*) break ;; esac
  sleep 2
done
diag "layer public-https -> $(short "$web")"
diag "wa-proxy: $(sudo docker ps --filter name=wa-proxy --format '{{.Names}} {{.Status}}' 2>/dev/null || echo 'docker check unavailable')"
case "$web" in
  *"tg mirror ok"*)
    echo "=================================================="
    echo "===== tg1-fix v3 SUCCESS: tg1 restored (backend $BACKEND) ====="
    echo "==================================================" ;;
  *)
    case "$l1" in
      *"tg mirror ok"*) fail "caddy loopback OK but public https not; stream/DNS layer" ;;
      *) fail "backend OK on $BACKEND but caddy 9443 loopback not 'tg mirror ok'" ;;
    esac ;;
esac
