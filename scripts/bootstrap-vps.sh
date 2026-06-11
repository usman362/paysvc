#!/usr/bin/env bash
set -euo pipefail

apt update && apt upgrade -y
apt install -y curl git ufw fail2ban

ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp 80/tcp 443/tcp
ufw --force enable

curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs postgresql redis-server

apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy

useradd -m -s /bin/bash paysvc || true
sudo -u postgres psql -c "CREATE USER paysvc WITH PASSWORD '$(openssl rand -hex 16)';" || true
sudo -u postgres psql -c "CREATE DATABASE paysvc OWNER paysvc;" || true

npm i -g pm2
echo "Bootstrap done."
