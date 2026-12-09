require('dotenv').config();
const path = require('path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { initDB, db } = require('./db');
const apiRoutes = require('./routes/api');
const adminRoutes = require('./routes/admin');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10kb' }));

// Статика: лендинг из корня + admin из public
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Лимиты на публичный API (жёстче — на отправку кода внутри роутера)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов. Попробуйте позже.' }
});

// Админка: свой лимит, чтобы не сжигать квоту публичного API
const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов. Попробуйте позже.' }
});

// Вход в админку — отдельный жёсткий лимит против брутфорса
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток входа. Подождите несколько минут.' }
});

app.use('/api/admin/login', loginLimiter);
app.use('/api/admin', adminLimiter, adminRoutes);
app.use('/api', apiLimiter, apiRoutes);

// SPA fallback для админки
app.get('/admin*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Короткие ссылки: /HoJsjK → /?link_code=...&utm_source=...
const RESERVED = ['admin', 'api', 'favicon.ico', 'index.html', 'admin.html'];
app.get('/:code', (req, res, next) => {
  const code = req.params.code;
  if (RESERVED.includes(code)) return next();
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(code)) return next();

  const link = db.prepare('SELECT * FROM utm_links WHERE code = ?').get(code);
  if (!link) return next();

  db.prepare('UPDATE utm_links SET clicks = clicks + 1 WHERE id = ?').run(link.id);

  const p = new URLSearchParams({ link_code: code });
  if (link.utm_source) p.set('utm_source', link.utm_source);
  if (link.utm_medium) p.set('utm_medium', link.utm_medium);
  if (link.utm_campaign) p.set('utm_campaign', link.utm_campaign);
  if (link.utm_content) p.set('utm_content', link.utm_content);
  if (link.utm_term) p.set('utm_term', link.utm_term);

  res.redirect(302, '/?' + p.toString());
});

const PORT = process.env.PORT || 3000;
initDB();
app.listen(PORT, () => console.log(`Server running on :${PORT}`));
