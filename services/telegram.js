// Отправка уведомлений в Telegram через Bot API
async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return; // не сконфигурировано — тихо выходим

  const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text })
  });
  return resp.json();
}

// Рассылка сообщений подписчикам (заглушка — нужен Telegram ID лида)
async function broadcastTelegram(users, message) {
  let sent = 0;
  for (const u of users) {
    if (!u.telegram_id) continue;
    try {
      await sendTelegramToUser(u.telegram_id, message);
      sent++;
    } catch (e) { /* skip */ }
  }
  return sent;
}

async function sendTelegramToUser(chatId, text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text })
  });
}

module.exports = { sendTelegram, broadcastTelegram };
