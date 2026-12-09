#!/bin/bash
# Деплой на Ubuntu VPS
set -e

echo "=== Обновление системы ==="
sudo apt update && sudo apt upgrade -y

echo "=== Установка Node.js 22 ==="
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

echo "=== Установка Nginx ==="
sudo apt install -y nginx

echo "=== Клонирование проекта ==="
APP_DIR="/var/www/nft-gifts"
sudo mkdir -p $APP_DIR
sudo cp -r . $APP_DIR/
cd $APP_DIR

echo "=== Установка зависимостей ==="
sudo npm install --production

echo "=== Настройка .env ==="
if [ ! -f .env ]; then
  sudo cp .env.example .env
  # Генерация JWT_SECRET
  SECRET=$(openssl rand -hex 32)
  sudo sed -i "s/change-this-to-long-random-string/$SECRET/" .env
  echo "Отредактируйте .env: ADMIN_PASS, TELEGRAM_*"
fi

echo "=== Создание systemd-сервиса ==="
sudo tee /etc/systemd/system/nft-gifts.service > /dev/null <<EOF
[Unit]
Description=NFT Gifts App
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=$APP_DIR
ExecStart=/usr/bin/node server.js
Restart=on-failure
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable nft-gifts
sudo systemctl start nft-gifts

echo "=== Настройка Nginx ==="
sudo cp nginx.conf /etc/nginx/sites-available/nft-gifts
# Замените your-domain.com на ваш домен
read -p "Введите домен (например example.com): " DOMAIN
sudo sed -i "s/your-domain.com/$DOMAIN/g" /etc/nginx/sites-available/nft-gifts
sudo ln -sf /etc/nginx/sites-available/nft-gifts /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

echo "=== SSL (Let's Encrypt) ==="
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d $DOMAIN --non-interactive --agree-tos -m admin@$DOMAIN

echo "=== Готово ==="
echo "Лендинг: https://$DOMAIN"
echo "Админка: https://$DOMAIN/admin"
echo "Не забудьте сменить пароль в .env и перезапустить: sudo systemctl restart nft-gifts"
