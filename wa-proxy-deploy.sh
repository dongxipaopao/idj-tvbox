#!/bin/bash
# WhatsApp official proxy on this EC2 -> tg1.beipao.dpdns.org:5222
# Official image: facebook/whatsapp_proxy (WhatsApp/proxy repo)
# Ports 80/443 taken by Caddy, 8443 by MTProto, 8080 by sub-web; map the rest.
set -e
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo docker rm -f wa-proxy 2>/dev/null || true
sudo docker pull facebook/whatsapp_proxy:latest
sudo docker run -d --name wa-proxy --restart unless-stopped \
  -p 5222:5222 -p 8222:8222 -p 587:587 -p 7777:7777 \
  facebook/whatsapp_proxy:latest
sleep 3
sudo docker ps --filter name=wa-proxy
echo "DONE. WhatsApp 设置 -> 存储空间和数据 -> 代理 -> 使用代理，填："
echo "代理主机: tg1.beipao.dpdns.org"
echo "代理端口: 5222"
echo "或点链接添加: https://wa.me/proxy?host=tg1.beipao.dpdns.org&port=5222"
echo "注意: 安全组需放行 TCP 5222/8222/587/7777 (0.0.0.0/0)"
