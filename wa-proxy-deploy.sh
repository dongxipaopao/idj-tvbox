#!/bin/bash
# WhatsApp official proxy + tg1 web proxy sharing port 443 on this EC2.
# Why: WhatsApp client expects TLS on proxy port 443 (official FAQ: 443 cannot
# be remapped; basic messages+media need 443+587). Caddy (tg1 web mirror)
# held 443, so wa-proxy without 443 could not connect.
# Fix: nginx stream ssl_preread fronts 443 and splits by ALPN:
#   h2 / http/1.1 / acme-tls/1  -> Caddy on 127.0.0.1:9443 (tg1 web mirror)
#   anything else (WhatsApp TLS, no web ALPN) -> wa-proxy on 127.0.0.1:10443
# All public addresses stay the same: https://tg1.beipao.dpdns.org and
# WhatsApp proxy host tg1.beipao.dpdns.org port 443.
set -e

# --- 1. Move Caddy HTTPS to loopback 9443 (keep port 80 for redirect/ACME) ---
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-wa 2>/dev/null || true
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
sudo caddy fmt --overwrite /etc/caddy/Caddyfile || true
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl restart caddy

# --- 2. WhatsApp proxy container: 443 only on loopback (nginx fronts it) ---
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo docker rm -f wa-proxy 2>/dev/null || true
sudo docker pull facebook/whatsapp_proxy:latest
sudo docker run -d --name wa-proxy --restart unless-stopped \
  -p 127.0.0.1:10443:443 -p 5222:5222 -p 587:587 -p 7777:7777 \
  -p 127.0.0.1:8199:8199 \
  facebook/whatsapp_proxy:latest

# --- 3. nginx stream ALPN splitter on public 443 ---
if ! command -v nginx >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y nginx libnginx-mod-stream
fi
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
# stream{} must be top-level in nginx.conf, outside http{}
if ! grep -q "stream.d" /etc/nginx/nginx.conf; then
  sudo sed -i 's|^http {|include /etc/nginx/stream.d/*.conf;\n\nhttp {|' /etc/nginx/nginx.conf
fi
# Ubuntu's default site listens on 80 and would fight Caddy; disable it.
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl enable nginx
sudo systemctl restart nginx

# --- 4. Verify both sides ---
sleep 3
echo "--- tg1 web via 443 (expect: tg mirror ok) ---"
curl -sk --max-time 10 https://tg1.beipao.dpdns.org/ ; echo
echo "--- wa-proxy TLS via 443, no web ALPN (expect random *.net cert) ---"
echo | openssl s_client -connect 127.0.0.1:443 -servername tg1.beipao.dpdns.org 2>/dev/null | grep -E "subject=|issuer=" || true
sudo docker ps --filter name=wa-proxy
echo "DONE. WhatsApp 点链接添加代理: https://wa.me/proxy?host=tg1.beipao.dpdns.org&port=443"
echo "或手动填 主机 tg1.beipao.dpdns.org 端口 443。tg1 网页代理地址不变。"
echo "安全组需放行 TCP 443/587/5222/7777 (0.0.0.0/0)，应该都已开。"
