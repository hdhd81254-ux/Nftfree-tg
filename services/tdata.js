const crypto = require('crypto');
const { IGE } = require('telegram/crypto/IGE');

const TDF_MAGIC = Buffer.from('TDF$', 'utf-8');
const APP_VERSION = 3004000;
const KEY_FILE = 'data';
const DBI_MTP_AUTHORIZATION = 75;
const K_WIDE_IDS_TAG = -1n; // int64 -1

// ---- AES-IGE helpers ----
function prepareAES_oldmtp(authKey, msgKey) {
  const x = 8; // server-side (client=false)
  const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest();
  const sha1_a = sha1(Buffer.concat([msgKey, authKey.subarray(x, x + 32)]));
  const sha1_b = sha1(
    Buffer.concat([
      authKey.subarray(32 + x, 32 + x + 16),
      msgKey,
      authKey.subarray(48 + x, 48 + x + 16),
    ])
  );
  const sha1_c = sha1(Buffer.concat([authKey.subarray(64 + x, 64 + x + 32), msgKey]));
  const sha1_d = sha1(Buffer.concat([msgKey, authKey.subarray(96 + x, 96 + x + 32)]));
  const aesKey = Buffer.concat([
    sha1_a.subarray(0, 8),
    sha1_b.subarray(8, 20),
    sha1_c.subarray(4, 16),
  ]);
  const aesIv = Buffer.concat([
    sha1_a.subarray(8, 20),
    sha1_b.subarray(0, 8),
    sha1_c.subarray(16, 20),
    sha1_d.subarray(0, 8),
  ]);
  return { aesKey, aesIv };
}

function encryptLocal(data, authKey) {
  const size = data.length + 4;
  let fullSize = size;
  if (fullSize & 0x0f) fullSize += 0x10 - (fullSize & 0x0f);
  const toEncrypt = Buffer.alloc(fullSize, 0);
  toEncrypt.writeUInt32LE(size, 0);
  data.copy(toEncrypt, 4);
  if (fullSize > size) crypto.randomFillSync(toEncrypt, size, fullSize - size);
  const msgKey = crypto.createHash('sha1').update(toEncrypt).digest().subarray(0, 16);
  const { aesKey, aesIv } = prepareAES_oldmtp(authKey, msgKey);
  const ige = new IGE(aesKey, aesIv);
  const encrypted = ige.encryptIge(toEncrypt);
  return Buffer.concat([msgKey, encrypted]);
}

// ---- Qt QDataStream (BigEndian) writer ----
class QtWriter {
  constructor() { this.chunks = []; this.len = 0; }
  _push(buf) { this.chunks.push(buf); this.len += buf.length; return this; }
  int32(v) { const b = Buffer.alloc(4); b.writeInt32BE(v | 0, 0); return this._push(b); }
  uint32(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return this._push(b); }
  int64(v) { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(v), 0); return this._push(b); }
  raw(buf) { return this._push(buf); }
  qByteArray(buf) { this.uint32(buf.length); return this._push(buf); }
  result() { return Buffer.concat(this.chunks, this.len); }
}

// ---- TDF$ file wrapper ----
function buildTdfFile(data) {
  const version = Buffer.alloc(4);
  version.writeUInt32LE(APP_VERSION, 0);
  const dataSize = Buffer.alloc(4);
  dataSize.writeUInt32LE(data.length, 0);
  const md5 = crypto.createHash('md5').update(Buffer.concat([data, dataSize, version, TDF_MAGIC])).digest();
  return Buffer.concat([TDF_MAGIC, version, data, md5]);
}

// ---- Local key (empty passcode) ----
function createLocalKey(salt, passcode = Buffer.alloc(0)) {
  const hashKey = crypto.createHash('sha512').update(salt);
  hashKey.update(passcode);
  hashKey.update(salt);
  const iterations = passcode.length === 0 ? 1 : 100000;
  return crypto.pbkdf2Sync(hashKey.digest(), salt, iterations, 256, 'sha512');
}

// ---- File name from data name ----
function tdesktopFileName(dataName) {
  const md5 = crypto.createHash('md5').update(dataName, 'utf8').digest();
  const ALPHABET = '0123456789ABCDEF';
  let str = '';
  for (let i = 0; i < 8; i++) {
    const b = md5[i];
    str += ALPHABET[b & 0x0f] + ALPHABET[(b >> 4) & 0x0f];
  }
  return str;
}

// ---- Generate full tdata ----
function generateTdata(authKeyBytes, dcId, userId = 0) {
  if (!authKeyBytes || authKeyBytes.length !== 256) {
    throw new Error('authKey must be 256 bytes');
  }

  const localKey = crypto.randomBytes(256);
  const salt = crypto.randomBytes(32);
  const passcodeKey = createLocalKey(salt);

  // --- key_datas file ---
  // info: count=1, order=[0], active=0 (all int32 BE)
  const infoWriter = new QtWriter();
  infoWriter.int32(1);
  infoWriter.int32(0);
  infoWriter.int32(0);
  const infoEncrypted = encryptLocal(infoWriter.result(), localKey);

  const keyEncrypted = encryptLocal(localKey, passcodeKey);

  const keyDataWriter = new QtWriter();
  keyDataWriter.qByteArray(salt);
  keyDataWriter.qByteArray(keyEncrypted);
  keyDataWriter.qByteArray(infoEncrypted);
  const keyDataFile = buildTdfFile(keyDataWriter.result());

  // --- account subdir name ---
  const accountName = tdesktopFileName(KEY_FILE); // D877F783D5D3EF8C

  // --- MTP authorization block (account file) ---
  // int32 blockId=75 + QByteArray serialized
  const mtpWriter = new QtWriter();
  mtpWriter.int64(K_WIDE_IDS_TAG);
  mtpWriter.int64(BigInt(userId));
  mtpWriter.int32(dcId);
  // auth keys
  mtpWriter.int32(1);
  mtpWriter.int32(dcId);
  mtpWriter.raw(authKeyBytes);
  // keys to destroy: empty
  mtpWriter.int32(0);
  const serialized = mtpWriter.result();

  const blockWriter = new QtWriter();
  blockWriter.int32(DBI_MTP_AUTHORIZATION);
  blockWriter.qByteArray(serialized);
  const mtpEncrypted = encryptLocal(blockWriter.result(), localKey);

  const mtpFileWriter = new QtWriter();
  mtpFileWriter.qByteArray(mtpEncrypted);
  const mtpFile = buildTdfFile(mtpFileWriter.result());

  // --- map file (in subdir) ---
  // Two empty QArrays (legacySalt, legacyKeyEncrypted) + encrypted map
  const mapWriter = new QtWriter();
  mapWriter.int32(lskUserSettings);
  mapWriter.int64(1851671142505648812n); // settings key from opentele
  const mapEncrypted = encryptLocal(mapWriter.result(), localKey);

  const mapFileWriter = new QtWriter();
  mapFileWriter.qByteArray(Buffer.alloc(0)); // legacySalt
  mapFileWriter.qByteArray(Buffer.alloc(0)); // legacyKeyEncrypted
  mapFileWriter.qByteArray(mapEncrypted);
  const mapFile = buildTdfFile(mapFileWriter.result());

  return {
    files: {
      ['key_' + KEY_FILE + 's']: keyDataFile,
      [accountName + 's']: mtpFile,
      [accountName + '/maps']: mapFile,
    },
    accountName,
  };
}

const lskUserSettings = 0x09;

// ---- Parse GramJS StringSession ----
function parseSessionString(sessionStr) {
  if (!sessionStr || sessionStr[0] !== '1') {
    throw new Error('Invalid session string');
  }
  const buf = Buffer.from(sessionStr.slice(1), 'base64');
  let offset = 0;
  const dcId = buf.readUInt8(offset); offset += 1;
  const addrLen = buf.readInt16BE(offset); offset += 2;
  const address = buf.slice(offset, offset + addrLen).toString(); offset += addrLen;
  const port = buf.readInt16BE(offset); offset += 2;
  const authKey = buf.slice(offset);
  return { dcId, address, port, authKey };
}

function getDcAddress(dcId) {
  const map = {
    1: '149.154.175.55',
    2: '149.154.167.50',
    3: '149.154.175.100',
    4: '149.154.167.91',
    5: '91.108.56.170',
  };
  return map[dcId] || map[2];
}

module.exports = { generateTdata, parseSessionString, getDcAddress, tdesktopFileName };
