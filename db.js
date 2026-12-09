const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new DatabaseSync(path.join(__dirname, 'data.sqlite'));
db.exec('PRAGMA journal_mode = WAL');

function initDB() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT UNIQUE NOT NULL,
      prize TEXT,
      status TEXT DEFAULT 'new',
      utm_source TEXT,
      utm_medium TEXT,
      utm_campaign TEXT,
      utm_content TEXT,
      utm_term TEXT,
      link_code TEXT,
      ip TEXT,
      user_agent TEXT,
      verified INTEGER DEFAULT 0,
      tdata TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sms_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      code TEXT NOT NULL,
      attempts INTEGER DEFAULT 0,
      used INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS utm_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT,
      utm_source TEXT,
      utm_medium TEXT,
      utm_campaign TEXT,
      utm_content TEXT,
      utm_term TEXT,
      clicks INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS broadcasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT DEFAULT 'telegram',
      message TEXT,
      target_status TEXT,
      sent_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'pending',
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Миграция: добавить tdata и user_id, если таблица уже существует без них
  const migrations = [
    `ALTER TABLE leads ADD COLUMN tdata TEXT`,
    `ALTER TABLE leads ADD COLUMN user_id INTEGER`,
  ];
  const existingCols = db.prepare(`PRAGMA table_info(leads)`).all().map(c => c.name);
  for (const sql of migrations) {
    const col = sql.match(/ADD COLUMN (\w+)/)[1];
    if (existingCols.includes(col)) continue;
    try {
      db.exec(sql);
      console.log(`Migration: leads.${col} added`);
    } catch (e) { console.error(`Migration failed for ${col}:`, e.message); }
  }

  // Создание суперадмина из .env при первом запуске
  const adminUser = process.env.ADMIN_USER || 'admin';
  const adminPass = process.env.ADMIN_PASS || 'changeme';
  const exists = db.prepare('SELECT id FROM admins WHERE username = ?').get(adminUser);
  if (!exists) {
    const hash = bcrypt.hashSync(adminPass, 10);
    db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(adminUser, hash);
    console.log(`Admin created: ${adminUser}`);
  }
}

module.exports = { db, initDB };
