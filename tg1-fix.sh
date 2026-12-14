#!/bin/bash
# tg1-fix v1 (2026-12-14): tg1.beipao.dpdns.org serves the nginx welcome page
# instead of "tg mirror ok". Restore the known-good split without touching
# the WhatsApp proxy container or its certificate:
#   nginx stream on public 443, ALPN h2/http/1.1/acme-tls/1 -> Caddy 127.0.0.1:9443
#   anything else (WhatsApp TLS) -> wa-proxy 127.0.0.1:10443
#   Caddy https://tg1.beipao.dpdns.org:9443 -> tgproxy 127.0.0.1:8080
# Idempotent: safe to rerun. Prints one SUCCESS or FAIL line at the end.
set -u
fail() { echo "FAIL: $1"; exit 1; }

echo "--- before ---"
sudo ss -tlnp 2>/dev/null | grep -E ':(80|443|8080|9443|10443) ' || true
for svc in caddy nginx tgproxy; do
  printf '%s: ' "$svc"; systemctl is-active "$svc" 2>/dev/null || true
done
ls /etc/nginx/sites-enabled/ 2>/dev/null || true
[ -f /opt/tgproxy/proxy.py ] || fail "/opt/tgproxy/proxy.py missing; tg1-deploy.sh must run first"
command -v caddy >/dev/null || fail "caddy not installed"
command -v nginx >/dev/null || fail "nginx not installed"

# --- 1. nginx: drop the default site (welcome page / port 80), restore splitter ---
sudo rm -f /etc/nginx/sites-enabled/default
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

# --- 2. Caddy: tg1 HTTPS on loopback 9443, port 80 redirect/ACME ---
sudo cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-tg1fix-$(date +%s)" 2>/dev/null || true
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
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
	reverse_proxy 127.0.0.1:8080
}
http://tg1.beipao.dpdns.org {
	redir https://{host}{uri} permanent
}
EOF
sudo caddy fmt --overwrite /etc/caddy/Caddyfile >/dev/null 2>&1 || true
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null || fail "caddy validate"
sudo systemctl enable caddy >/dev/null 2>&1 || true
sudo systemctl restart caddy || { sudo journalctl -u caddy -n 30 --no-pager; fail "caddy restart"; }

# --- 3. tgproxy backend ---
sudo systemctl daemon-reload
sudo systemctl enable tgproxy >/dev/null 2>&1 || true
sudo systemctl restart tgproxy || { sudo journalctl -u tgproxy -n 30 --no-pager; fail "tgproxy restart"; }

# --- 4. Client-level verification ---
sleep 3
backend="$(curl -s --max-time 10 http://127.0.0.1:8080/ || true)"
echo "backend 8080: $backend"
web="$(curl -sk --max-time 15 https://tg1.beipao.dpdns.org/ || true)"
echo "https tg1: $web"
echo "--- wa-proxy container (untouched, expect Up) ---"
sudo docker ps --filter name=wa-proxy --format '{{.Names}} {{.Status}}' 2>/dev/null || echo "docker check unavailable"
case "$web" in
  *"tg mirror ok"*) echo "SUCCESS: tg1 restored, https://tg1.beipao.dpdns.org shows tg mirror ok" ;;
  *) fail "tg1 still not returning 'tg mirror ok' (got: ${web:-empty}); screenshot this output" ;;
esac
