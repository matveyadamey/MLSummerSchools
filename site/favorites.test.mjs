import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const scripts = ['favorites.gs', 'api.gs'].map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n');
const minute = 60000;
const day = 1440 * minute;

function fixture() {
  let time = Date.UTC(2026, 0, 1);
  let serial = 0;
  const messages = [];
  const cache = new Map();
  const rows = [];
  const sheet = {
    getLastRow: () => rows.length + 1,
    getRange(row, col, height = 1, width = 1) {
      const target = rows[row - 2];
      return {
        getValues: () => rows.slice(row - 2, row - 2 + height).map(r => r.slice(col - 1, col - 1 + width)),
        setValue: value => { target[col - 1] = value; },
        setValues: ([values]) => target.splice(col - 1, width, ...values),
      };
    },
  };
  const context = vm.createContext({
    Utilities: {
      getUuid: () => String(++serial), DigestAlgorithm: {}, Charset: {},
      computeDigest: (_, text) => [...createHash('sha256').update(text).digest()],
    },
    CacheService: { getScriptCache: () => ({ get: key => cache.get(key), put: (key, value) => cache.set(key, value), remove: key => cache.delete(key) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { flush() {} },
    tg: (_, payload) => messages.push(payload),
  });
  vm.runInContext(scripts, context);
  context.favoriteNow_ = () => new Date(time);
  context.favoriteSheet_ = () => sheet;
  context.apiJson_ = value => value;
  const iso = delta => new Date(time + delta).toISOString();
  for (const token of ['first', 'second']) {
    rows.push(['session', token + '-login', '', context.favoriteHash_(token), '42', 'active', '', iso(day), iso(-29 * day), iso(-29 * day)]);
  }
  const post = (action, session = 'first', code) => context.apiPost_({
    parameter: { action: 'favorite_' + action }, postData: { contents: JSON.stringify({ session, code, chat_id: '99' }) },
  });
  const code = () => messages.at(-1).text.match(/[0-9]{8}/)[0];
  return { post, messages, code, iso, advance: ms => { time += ms; }, context };
}

test('only the linked chat gets the code; confirmation replaces just this session for 30 days', () => {
  const { post, messages, code, iso, advance } = fixture();
  assert.equal(post('session_refresh').ok, false);
  assert.equal(post('renew_confirm', 'first', '12345678').ok, false);
  const start = post('renew_start');
  assert.equal(start.ok, true);
  assert.equal(start.expires_at, iso(10 * minute));
  assert.equal(messages[0].chat_id, '42');
  assert.equal(JSON.stringify(start).includes(code()), false);
  assert.equal(messages[0].text.includes('first'), false);
  assert.equal(post('renew_confirm', 'second', code()).ok, false);
  assert.equal(post('session_status').expires_at, iso(day));
  advance(minute);
  const result = post('renew_confirm', 'first', code());
  assert.ok(result.session && result.session !== 'first');
  assert.equal(post('session_status', result.session).expires_at, iso(30 * day));
  assert.equal(post('session_status', 'second').expires_at, iso(day - minute));
  assert.equal(post('session_status').status, 'expired');
  assert.equal(post('renew_confirm', 'first', code()).ok, false);
  assert.equal(post('renew_confirm', result.session, code()).ok, false);
  assert.equal(post('logout').ok, false);
  assert.equal(post('session_status', result.session).status, 'active');
});

test('retrying within a minute cannot reset five guesses; resending invalidates the first code', () => {
  const { post, messages, code, advance } = fixture();
  post('renew_start');
  const old = code();
  for (let i = 0; i < 5; i++) {
    post('renew_start');
    assert.equal(post('renew_confirm', 'first', '00000000').ok, false);
  }
  assert.equal(messages.length, 1);
  assert.equal(post('renew_confirm', 'first', old).ok, false);
  advance(minute);
  post('renew_start');
  assert.equal(messages.length, 2);
  assert.equal(post('renew_confirm', 'first', old).ok, false);
  assert.equal(post('renew_confirm', 'first', code()).ok, true);
});

test('neither a stale code nor an expired or revoked session can be renewed', () => {
  const { post, advance, code, messages, iso } = fixture();
  post('renew_start');
  advance(10 * minute);
  assert.equal(post('renew_confirm', 'first', code()).ok, false);
  post('renew_start');
  post('logout');
  assert.equal(post('renew_confirm', 'first', code()).ok, false);
  advance(day - 11 * minute);
  assert.equal(post('renew_start', 'second').expires_at, iso(minute));
  advance(minute);
  assert.equal(post('renew_confirm', 'second', code()).ok, false);
  assert.equal(post('renew_start', 'second').ok, false);
  assert.equal(messages.length, 3);
});

test('a Telegram failure leaves the old session usable and no valid challenge', () => {
  const { post, context, code, advance, iso } = fixture();
  const send = context.tg;
  context.tg = (...args) => { send(...args); throw new Error('delivery failed'); };
  assert.equal(post('renew_start').ok, false);
  assert.equal(post('renew_confirm', 'first', code()).ok, false);
  assert.equal(post('session_status').expires_at, iso(day));
  advance(minute);
  context.tg = send;
  assert.equal(post('renew_start').ok, true);
  assert.equal(post('renew_confirm', 'first', code()).ok, true);
});
