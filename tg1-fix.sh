#!/bin/bash
# tg1-fix v2 (2026-12-14): v1 restored nginx-stream -> Caddy, but the page was
# still the nginx welcome page (response headers: Via: Caddy + Server: nginx).
# Root cause: something (an nginx http site) already listens on 127.0.0.1:8080,
# so tgproxy (python, hardcoded 8080) crash-loops on bind and Caddy proxies
# the squatter's welcome page. v2:
#   1. disables nginx http sites listening on 80/8080 (backed up, not deleted)
#   2. moves tgproxy to a verified-free loopback port (18080+) regardless of
#      who squats 8080, and points Caddy at that port
#   3. verifies the backend alone BEFORE checking https, with diagnostics
# WhatsApp proxy container/certificate untouched. Idempotent.
set -u
fail() { echo "FAIL: $1"; exit 1; }

echo "--- before (who listens where) ---"
sudo ss -tlnp 2>/dev/null | grep -E ':(80|443|8080|9443|10443|18080) ' || true
for svc in caddy nginx tgproxy; do
  printf '%s: ' "$svc"; systemctl is-active "$svc" 2>/dev/null || true
done
echo "nginx http listen lines:"; sudo nginx -T 2>/dev/null | grep -E '^\s*listen\s' || true
ls /etc/nginx/sites-enabled/ 2>/dev/null || true
[ -f /opt/tgproxy/proxy.py ] || fail "/opt/tgproxy/proxy.py missing; tg1-deploy.sh must run first"
command -v caddy >/dev/null || fail "caddy not installed"
command -v nginx >/dev/null || fail "nginx not installed"

# --- 1. nginx http: disable sites squatting 80 (Caddy) or 8080 (old backend) ---
sudo mkdir -p /etc/nginx/disabled-tg1fix
for f in /etc/nginx/sites-enabled/*; do
  [ -e "$f" ] || continue
  if sudo grep -Eq 'listen[[:space:]]+(\[::\]:)?(80|8080)([[:space:];]|$)' "$f"; then
    echo "disabling nginx site $f (listens on 80/8080)"
    sudo mv "$f" "/etc/nginx/disabled-tg1fix/$(basename "$f").$(date +%s)"
  fi
done
sudo rm -f /etc/nginx/sites-enabled/default

# --- 2. nginx stream ALPN splitter on public 443 (as v1, known good) ---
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
sudo nginx -t || fail "nginx config test"
sudo systemctl enable nginx >/dev/null 2>&1 || true
sudo systemctl restart nginx || { sudo journalctl -u nginx -n 30 --no-pager; fail "nginx restart"; }

# --- 3. tgproxy on a verified-free port (8080 may stay squatted) ---
sudo systemctl stop tgproxy 2>/dev/null || true
sudo pkill -f "/opt/tgproxy/proxy.py" 2>/dev/null || true
sleep 1
BACKEND=""
for p in 18080 18081 18082 28080; do
  if ! sudo ss -tln "sport = :$p" 2>/dev/null | grep -q LISTEN; then BACKEND=$p; break; fi
done
[ -n "$BACKEND" ] || fail "no free backend port in 18080/18081/18082/28080"
echo "tgproxy backend port: $BACKEND (8080 occupant left alone)"
sudo cp /opt/tgproxy/proxy.py "/opt/tgproxy/proxy.py.bak-$(date +%s)"
sudo sed -i -E "s/\(\"127\.0\.0\.1\",[0-9]+\)/(\"127.0.0.1\",$BACKEND)/" /opt/tgproxy/proxy.py
grep -n "ThreadingHTTPServer" /opt/tgproxy/proxy.py || fail "proxy.py listen line not found"
sudo systemctl daemon-reload
sudo systemctl enable tgproxy >/dev/null 2>&1 || true
sudo systemctl restart tgproxy || true
backend=""
for i in 1 2 3 4 5 6 7 8 9 10; do
  backend="$(curl -s --max-time 5 "http://127.0.0.1:$BACKEND/" || true)"
  case "$backend" in *"tg mirror ok"*) break ;; esac
  sleep 1
done
echo "backend $BACKEND: $backend"
case "$backend" in
  *"tg mirror ok"*) ;;
  *)
    sudo ss -tlnp | grep -E ":($BACKEND|8080) " || true
    sudo journalctl -u tgproxy -n 30 --no-pager || true
    fail "tgproxy backend on $BACKEND not answering 'tg mirror ok' (got: ${backend:-empty}); screenshot this output" ;;
esac

# --- 4. Caddy: tg1 HTTPS on loopback 9443 -> new backend port ---
sudo cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-tg1fix-$(date +%s)" 2>/dev/null || true
sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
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
sudo caddy fmt --overwrite /etc/caddy/Caddyfile >/dev/null 2>&1 || true
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null || fail "caddy validate"
sudo systemctl enable caddy >/dev/null 2>&1 || true
sudo systemctl restart caddy || { sudo journalctl -u caddy -n 30 --no-pager; fail "caddy restart"; }

# --- 5. Client-level verification ---
web=""
for i in 1 2 3 4 5 6 7 8 9 10; do
  web="$(curl -sk --max-time 15 https://tg1.beipao.dpdns.org/ || true)"
  case "$web" in *"tg mirror ok"*) break ;; esac
  sleep 2
done
echo "https tg1: $web"
echo "--- wa-proxy container (untouched, expect Up) ---"
sudo docker ps --filter name=wa-proxy --format '{{.Names}} {{.Status}}' 2>/dev/null || echo "docker check unavailable"
case "$web" in
  *"tg mirror ok"*) echo "SUCCESS: tg1 restored, https://tg1.beipao.dpdns.org shows tg mirror ok (backend $BACKEND)" ;;
  *) fail "backend ok on $BACKEND but https still not 'tg mirror ok' (got: ${web:-empty}); screenshot this output" ;;
esac
