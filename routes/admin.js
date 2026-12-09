const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../db');
const { sendTelegram } = require('../services/telegram');
const archiver = require('archiver');
const { generateTdata, parseSessionString, getDcAddress } = require('../services/tdata');

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-secret-in-env';

// Middleware авторизации
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Не авторизован' });
  try {
    req.admin = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Неверный токен' });
  }
}

// POST /api/admin/login
router.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Заполните все поля' });

  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }

  const token = jwt.sign({ id: admin.id, username: admin.username }, JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, username: admin.username });
});

// GET /api/admin/stats
router.get('/stats', auth, (req, res) => {
  const total = db.prepare('SELECT COUNT(*) as c FROM leads').get().c;
  const today = db.prepare("SELECT COUNT(*) as c FROM leads WHERE date(created_at) = date('now')").get().c;
  const verified = db.prepare('SELECT COUNT(*) as c FROM leads WHERE verified = 1').get().c;
  const conversion = total > 0 ? Math.round((verified / total) * 100) : 0;

  // График за 14 дней
  const chart = db.prepare(`
    SELECT date(created_at) as day, COUNT(*) as count
    FROM leads
    WHERE created_at >= datetime('now', '-14 days')
    GROUP BY date(created_at)
    ORDER BY day
  `).all();

  // Топ призов
  const prizes = db.prepare(`
    SELECT prize, COUNT(*) as count FROM leads WHERE prize != '' GROUP BY prize ORDER BY count DESC LIMIT 5
  `).all();

  res.json({ total, today, verified, conversion, chart, prizes });
});

// GET /api/admin/leads/:id/tdata/download — скачать tdata как zip
router.get('/leads/:id/tdata/download', auth, (req, res) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id);
  if (!lead || !lead.tdata) {
    return res.status(404).json({ error: 'tdata не найден' });
  }

  let tdataFiles;
  try {
    const parsed = parseSessionString(lead.tdata);
    const result = generateTdata(parsed.authKey, parsed.dcId, lead.user_id || 0);
    tdataFiles = result.files;
  } catch (e) {
    console.error('[tdata] generation error:', e.message);
    return res.status(500).json({ error: 'Ошибка генерации tdata: ' + e.message });
  }

  const zipName = `tdata-${lead.phone}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);

  const archive = new archiver.ZipArchive({ zlib: { level: 9 } });
  archive.pipe(res);

  for (const [fileName, data] of Object.entries(tdataFiles)) {
    archive.append(data, { name: `tdata/${fileName}` });
  }
  archive.append(JSON.stringify({ phone: lead.phone, id: lead.id, created: lead.created_at }, null, 2), { name: 'tdata/info.json' });

  archive.finalize();
});

// GET /api/admin/leads
router.get('/leads', auth, (req, res) => {
  const { status, from, to, page = 1, limit = 50 } = req.query;
  let where = '1=1';
  const params = [];

  if (status) { where += ' AND status = ?'; params.push(status); }
  if (from) { where += ' AND created_at >= ?'; params.push(from); }
  if (to) { where += ' AND created_at <= ?'; params.push(to + ' 23:59:59'); }

  const offset = (page - 1) * limit;
  const total = db.prepare(`SELECT COUNT(*) as c FROM leads WHERE ${where}`).get(...params).c;
  const leads = db.prepare(`SELECT * FROM leads WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, Number(limit), Number(offset));

  res.json({ leads, total, page: Number(page), pages: Math.ceil(total / limit) });
});

// PATCH /api/admin/leads/:id/status
router.patch('/leads/:id/status', auth, (req, res) => {
  const { status } = req.body;
  const allowed = ['new', 'new_verified', 'contacted', 'won', 'lost'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Неверный статус' });
  db.prepare('UPDATE leads SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ ok: true });
});

// DELETE /api/admin/leads/:id — удалить аккаунт
router.delete('/leads/:id', auth, (req, res) => {
  const lead = db.prepare('SELECT id FROM leads WHERE id = ?').get(req.params.id);
  if (!lead) return res.status(404).json({ error: 'Аккаунт не найден' });
  db.prepare('DELETE FROM leads WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// GET /api/admin/leads/export (CSV)
router.get('/leads/export', auth, (req, res) => {
  const leads = db.prepare('SELECT * FROM leads ORDER BY id DESC').all();
  const header = 'ID,Phone,Prize,Status,tdata,UTM Source,UTM Medium,UTM Campaign,Verified,Created At\n';
  const rows = leads.map(l =>
    [l.id, l.phone, l.prize, l.status, l.tdata || '', l.utm_source, l.utm_medium, l.utm_campaign, l.verified, l.created_at]
      .map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')
  ).join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=leads.csv');
  res.send('﻿' + header + rows); // BOM для Excel
});

// GET /api/admin/links
router.get('/links', auth, (req, res) => {
  const links = db.prepare('SELECT * FROM utm_links ORDER BY id DESC').all();
  res.json({ links });
});

// POST /api/admin/links
router.post('/links', auth, (req, res) => {
  const { name, utm_source, utm_medium, utm_campaign, utm_content, utm_term } = req.body;
  const code = Math.random().toString(36).substring(2, 10);
  db.prepare(`
    INSERT INTO utm_links (code, name, utm_source, utm_medium, utm_campaign, utm_content, utm_term)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(code, name || '', utm_source || '', utm_medium || '', utm_campaign || '', utm_content || '', utm_term || '');
  res.json({ ok: true, code });
});

// POST /api/admin/broadcast
router.post('/broadcast', auth, async (req, res) => {
  const { message, target_status } = req.body;
  if (!message) return res.status(400).json({ error: 'Введите сообщение' });

  // Заглушка: в реальности — рассылка по Telegram ID / email
  // Здесь просто логируем и сохраняем
  let where = 'verified = 1';
  const params = [];
  if (target_status) { where += ' AND status = ?'; params.push(target_status); }
  const count = db.prepare(`SELECT COUNT(*) as c FROM leads WHERE ${where}`).get(...params).c;

  db.prepare("INSERT INTO broadcasts (channel, message, target_status, sent_count, status) VALUES ('telegram', ?, ?, ?, 'sent')")
    .run(message, target_status || '', count);

  res.json({ ok: true, sent: count });
});

module.exports = router;
