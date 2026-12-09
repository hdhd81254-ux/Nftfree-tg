require('dotenv').config();
const { TelegramClient, Api } = require('telegram');
const { StringSession } = require('telegram/sessions');
const util = require('util');

const API_ID = Number(process.env.TG_API_ID);
const API_HASH = process.env.TG_API_HASH;
const phone = process.argv[2] || '12267420665';

(async () => {
  const c = new TelegramClient(new StringSession(''), API_ID, API_HASH, { connectionRetries: 3, useWSS: false });
  await c.connect();
  const res = await c.invoke(new Api.auth.SendCode({
    phoneNumber: phone,
    apiId: API_ID,
    apiHash: API_HASH,
    settings: new Api.CodeSettings({ allowFallbackSms: true, allowAppHash: false }),
  }));
  console.log('phone:', phone);
  console.log('type:', res.type ? res.type.constructor?.name || res.type.className : 'null');
  console.log('typeDetails:', util.inspect(res.type, { depth: 3 }));
  console.log('nextType:', res.nextType ? res.nextType.constructor?.name || res.nextType.className : 'null');
  console.log('timeout:', res.timeout);
  console.log('dcId:', c.session.dcId);
  await c.disconnect();
  process.exit(0);
})().catch(e => {
  console.error('ERROR:', e.errorMessage || e.message);
  process.exit(1);
});
