# NFT Gifts — Лендинг + Админ-панель

Лендинг с рулеткой подарков и админка для сбора лидов (телефоны) с SMS-подтверждением, Telegram-уведомлениями, UTM-ссылками и экспортом CSV.

## Стек

- **Frontend**: HTML/CSS/JS (без фреймворков), космическая тема, анимации
- **Backend**: Node.js 22+ / Express
- **БД**: SQLite (node:sqlite, встроен в Node 22+)
- **Auth**: JWT + bcrypt
- **Уведомления**: Telegram Bot API

## Структура

```
├── index.html          # Лендинг (рулетка, модалка, форма телефона)
├── server.js           # Express-сервер
├── db.js               # SQLite схема + инициализация
├── routes/
│   ├── api.js          # Публичный API (коды, верификация)
│   └── admin.js        # Админ API (JWT)
├── services/
│   └── telegram.js     # Telegram Bot API
├── public/
│   └── admin.html      # Админ-панель (SPA)
├── .env.example
├── nginx.conf
└── deploy.sh
```

## Быстрый старт (локально)

```bash
# Требуется Node.js 22+
cp .env.example .env
# Отредактируйте .env: ADMIN_PASS, JWT_SECRET

npm install
npm start
# Лендинг: http://localhost:3000
# Админка: http://localhost:3000/admin
# Логин: admin / (ADMIN_PASS из .env)
```

## API

| Метод | Путь | Описание |
|-------|------|----------|
| POST | `/api/request-code` | Отправка SMS-кода (в dev возвращает `devCode`) |
| POST | `/api/verify-code` | Проверка кода, верификация лида |
| POST | `/api/admin/login` | Вход, возвращает JWT |
| GET | `/api/admin/stats` | Статистика (всего, сегодня, конверсия) |
| GET | `/api/admin/leads` | Список лидов (фильтры, пагинация) |
| GET | `/api/admin/leads/export` | Экспорт CSV |
| PATCH | `/api/admin/leads/:id/status` | Смена статуса |
| GET/POST | `/api/admin/links` | UTM-ссылки |
| POST | `/api/admin/broadcast` | Рассылка (заглушка) |

## SMS-провайдер

Сейчас код генерируется и в dev-режиме возвращается в ответе (`devCode`). Для продакшена подключите провайдера (SMS Aero, UniGateway и т.д.) в `routes/api.js` — замените заглушку на реальный API-вызов, уберите возврат `devCode`.

## Telegram-уведомления

1. Создайте бота через `@BotFather`, получите `TELEGRAM_BOT_TOKEN`
2. Узнайте `TELEGRAM_CHAT_ID` (напишите боту, затем откройте `https://api.telegram.org/bot<TOKEN>/getUpdates`)
3. Пропишите в `.env`

## Деплой на VPS (Ubuntu)

```bash
# На сервере:
chmod +x deploy.sh
./deploy.sh
```

Скрипт установит Node.js, Nginx, настроит systemd-сервис и SSL (Let's Encrypt). Введите домен при запросе.

### Ручная настройка Nginx + SSL

```bash
sudo apt install nginx certbot python3-certbot-nginx
sudo cp nginx.conf /etc/nginx/sites-available/nft-gifts
sudo sed -i "s/your-domain.com/ваш-домен.ru/g" /etc/nginx/sites-available/nft-gifts
sudo ln -s /etc/nginx/sites-available/nft-gifts /etc/nginx/sites-enabled/
sudo certbot --nginx -d ваш-домен.ru
```

## Безопасность

- JWT-токен (12h) для админки
- bcrypt-хеши паролей
- Rate limiting (express-rate-limit)
- Валидация телефона регуляркой `^7\d{10}$`
- Лимит попыток ввода SMS-кода (5)
- Helmet-заголовки (добавьте `npm i helmet` при желании)
- HTTPS через Let's Encrypt
- Смените `JWT_SECRET` и `ADMIN_PASS` в `.env`!
