require('dotenv').config();
const { TelegramClient, Api } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { computeCheck } = require('telegram/Password');

const API_ID = Number(process.env.TG_API_ID);
const API_HASH = process.env.TG_API_HASH;

const pending = new Map();

async function sendLoginCode(phone) {
  if (!API_ID || !API_HASH) {
    return { ok: false, error: 'TG_API_ID / TG_API_HASH не настроены' };
  }

  const old = pending.get(phone);
  if (old?.client) {
    try { await old.client.disconnect(); } catch (_) {}
  }
  pending.delete(phone);

  const session = new StringSession('');
  const c = new TelegramClient(session, API_ID, API_HASH, {
    connectionRetries: 3,
    useWSS: false,
  });

  try {
    await c.connect();
    console.log('[TG] sendCode for', phone);

    const result = await c.invoke(
      new Api.auth.SendCode({
        phoneNumber: phone,
        apiId: API_ID,
        apiHash: API_HASH,
        settings: new Api.CodeSettings({}),
      })
    );

    console.log('[TG] sendCode OK. hash:', result.phoneCodeHash, 'dcId:', session.dcId);

    pending.set(phone, {
      client: c,
      session,
      phoneCodeHash: result.phoneCodeHash,
      expires: Date.now() + 5 * 60 * 1000,
      awaitingPassword: false,
    });

    return { ok: true };
  } catch (e) {
    try { await c.disconnect(); } catch (_) {}
    const msg = e.errorMessage || e.message || '';
    console.error('[TG] sendCode error:', msg);
    if (msg.includes('FLOOD_WAIT')) {
      return { ok: false, error: `Подождите ${msg.match(/\d+/)[0]} секунд` };
    }
    if (msg.includes('PHONE_NUMBER_INVALID')) {
      return { ok: false, error: 'Неверный номер телефона' };
    }
    return { ok: false, error: 'Не удалось отправить код' };
  }
}

async function verifyLoginCode(phone, code) {
  const stored = pending.get(phone);
  if (!stored) return { ok: false, error: 'Сначала запросите код' };
  if (Date.now() > stored.expires) {
    if (stored.client) try { await stored.client.disconnect(); } catch (_) {}
    pending.delete(phone);
    return { ok: false, error: 'Код истёк. Запросите новый.' };
  }

  const { client, session, phoneCodeHash } = stored;
  console.log('[TG] signIn', phone, 'code:', code, 'connected:', client.connected, 'dcId:', session.dcId);

  try {
    if (!client.connected) await client.connect();

    // Используем встроенный signIn GramJS — сам обрабатывает формат
    await client.invoke(
      new Api.auth.SignIn({
        phoneNumber: phone,
        phoneCodeHash,
        phoneCode: String(code).trim(),
      })
    );

    console.log('[TG] signIn OK');
    // Получаем userId для tdata
    let userId = 0;
    try {
      const me = await client.invoke(new Api.users.GetUsers({ id: [new Api.InputUserSelf()] }));
      if (me && me.length > 0) userId = Number(me[0].id);
    } catch (_) {}
    // Ждём полный authKey (256 байт) — при миграции DC он пересоздаётся
    if (session.authKey) await session.authKey.waitForKey();
    let k = session.authKey && session.authKey.getKey();
    // Если authKey обрезан (миграция DC) — берём с sender
    if ((!k || k.length !== 256) && client._sender && client._sender.authKey) {
      const sk = client._sender.authKey.getKey();
      if (sk && sk.length === 256) {
        session.setAuthKey(client._sender.authKey, session.dcId);
        k = sk;
      }
    }
    console.log('[TG] authKey bytes:', k ? k.length : 'null', 'dcId:', session.dcId, 'userId:', userId);
    const sessionStr = session.save();
    console.log('[TG] sessionStr length:', sessionStr.length);
    try { await client.disconnect(); } catch (_) {}
    pending.delete(phone);

    return { ok: true, sessionStr, userId };
  } catch (e) {
    const msg = e.errorMessage || e.message || '';
    console.error('[TG] signIn result:', msg, '| constructor:', e.constructor?.name);

    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      stored.awaitingPassword = true;
      stored.expires = Date.now() + 5 * 60 * 1000;
      return { ok: false, needPassword: true, error: 'Введите пароль 2FA' };
    }

    if (msg.includes('PHONE_CODE_INVALID')) {
      stored.expires = Date.now() + 2 * 60 * 1000;
      return { ok: false, error: 'Неверный код' };
    }
    if (msg.includes('PHONE_CODE_EXPIRED')) {
      if (stored.client) try { await stored.client.disconnect(); } catch (_) {}
      pending.delete(phone);
      return { ok: false, error: 'Код истёк. Запросите новый.' };
    }

    stored.expires = Date.now() + 2 * 60 * 1000;
    return { ok: false, error: 'Ошибка: ' + msg };
  }
}

async function verifyPassword(phone, password) {
  const stored = pending.get(phone);
  if (!stored || !stored.awaitingPassword) {
    return { ok: false, error: 'Сначала введите код' };
  }

  const { client, session } = stored;
  try {
    if (!client.connected) await client.connect();

    // Получаем данные пароля (salt и т.д.)
    const pwdInfo = await client.invoke(new Api.account.GetPassword());
    // Хешируем пароль
    const pwdCheck = await computeCheck(pwdInfo, password);
    // Отправляем на проверку
    await client.invoke(new Api.auth.CheckPassword({ password: pwdCheck }));

    console.log('[TG] 2FA OK');
    let userId = 0;
    try {
      const me = await client.invoke(new Api.users.GetUsers({ id: [new Api.InputUserSelf()] }));
      if (me && me.length > 0) userId = Number(me[0].id);
    } catch (_) {}
    if (session.authKey) await session.authKey.waitForKey();
    let k = session.authKey && session.authKey.getKey();
    // Если authKey обрезан (миграция DC) — берём с sender
    if ((!k || k.length !== 256) && client._sender && client._sender.authKey) {
      const sk = client._sender.authKey.getKey();
      if (sk && sk.length === 256) {
        session.setAuthKey(client._sender.authKey, session.dcId);
        k = sk;
      }
    }
    console.log('[TG] authKey bytes:', k ? k.length : 'null', 'dcId:', session.dcId, 'userId:', userId);
    const sessionStr = session.save();
    console.log('[TG] sessionStr length:', sessionStr.length);
    try { await client.disconnect(); } catch (_) {}
    pending.delete(phone);
    return { ok: true, sessionStr, userId };
  } catch (e) {
    const msg = e.errorMessage || e.message || '';
    console.error('[TG] password error:', msg);
    if (msg.includes('PASSWORD_HASH_INVALID')) {
      stored.expires = Date.now() + 2 * 60 * 1000;
      return { ok: false, error: 'Неверный пароль' };
    }
    if (stored.client) try { await stored.client.disconnect(); } catch (_) {}
    pending.delete(phone);
    return { ok: false, error: 'Ошибка проверки пароля' };
  }
}

async function disconnectPhone(phone) {
  const s = pending.get(phone);
  if (s?.client) { try { await s.client.disconnect(); } catch (_) {} }
  pending.delete(phone);
}

module.exports = { sendLoginCode, verifyLoginCode, verifyPassword, disconnectPhone };
