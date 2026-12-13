#!/bin/bash
# WhatsApp official proxy on this EC2 -> tg1.beipao.dpdns.org:5222
# Ports 80/443 are taken by Caddy (tg web proxy), 8443 by MTProto; map the rest.
set -e
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo docker rm -f wa-proxy 2>/dev/null || true
sudo docker pull whatsapp/proxy:latest
sudo docker run -d --name wa-proxy --restart unless-stopped \
  -p 5222:5222 -p 5223:5223 -p 5228:5228 -p 5242:5242 -p 5030:5030 -p 853:853 \
  whatsapp/proxy:latest
sleep 3
sudo docker ps --filter name=wa-proxy
echo "DONE. WhatsApp 设置 -> 存储空间和数据 -> 代理 -> 使用代理，填："
echo "代理主机: tg1.beipao.dpdns.org"
echo "代理端口: 5222"
echo "注意: 安全组需放行 TCP 5222/5223/5228/5242/5030/853 (0.0.0.0/0)"
