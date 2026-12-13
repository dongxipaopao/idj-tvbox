#!/bin/bash
# MTProto Proxy for Telegram app on this EC2 -> tg1.beipao.dpdns.org:8443
set -e
DOMAIN="tg1.beipao.dpdns.org"
PORT=8443
sudo mkdir -p /opt/mtproto
# Reuse secret on re-run so the proxy link stays valid
if [ -s /opt/mtproto/secret ]; then
  SECRET=$(cat /opt/mtproto/secret)
else
  SECRET=$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')
  echo "$SECRET" | sudo tee /opt/mtproto/secret >/dev/null
  sudo chmod 600 /opt/mtproto/secret
fi
# FakeTLS secret: ee + secret + hex(domain), looks like normal TLS traffic
DOMAIN_HEX=$(printf '%s' "$DOMAIN" | od -An -tx1 | tr -d ' \n')
EE_SECRET="ee${SECRET}${DOMAIN_HEX}"
if ! command -v docker >/dev/null; then
  sudo apt-get update -y
  sudo apt-get install -y docker.io
  sudo systemctl enable --now docker
fi
sudo docker rm -f mtproto-proxy 2>/dev/null || true
sudo docker pull telegrammessenger/proxy:latest
sudo docker run -d --name mtproto-proxy --restart=always \
  -p ${PORT}:443 \
  -v mtproto-config:/data \
  -e WORKERS=2 \
  -e SECRET="$SECRET" \
  telegrammessenger/proxy:latest
sleep 5
sudo docker ps --filter name=mtproto-proxy
sudo ss -tlnp | grep ":${PORT} " || true
echo ""
echo "DONE. Telegram proxy link (tap in Telegram to add):"
echo "tg://proxy?server=${DOMAIN}&port=${PORT}&secret=${EE_SECRET}"
echo "https://t.me/proxy?server=${DOMAIN}&port=${PORT}&secret=${EE_SECRET}"
echo ""
echo "IMPORTANT: AWS security group must allow inbound TCP ${PORT} from 0.0.0.0/0"
