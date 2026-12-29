import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { favoriteStore } from '../docs/favorites.mjs';

const scripts = ['favorites.gs', 'api.gs'].map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n');
const minute = 60000;
const day = 1440 * minute;

function fixture() {
  let time = Date.UTC(2026, 0, 1);
  let serial = 0;
  const messages = [];
  const cache = new Map();
  const rows = [];
  const bookmarks = [];
  function table(data) {
    let capacity = 1;
    return {
      getLastRow: () => data.length + 1,
      getMaxRows: () => capacity,
      insertRowsAfter: (_, count) => { capacity += count; },
      deleteRow: row => data.splice(row - 2, 1),
      deleteRows: (row, count) => data.splice(row - 2, count),
      getRange(row, col, height = 1, width = 1) {
        const setValues = values => values.forEach((cells, i) => {
          const target = data[row - 2 + i] ??= [];
          cells.forEach((value, j) => { target[col - 1 + j] = value; });
        });
        return {
          getValues: () => data.slice(row - 2, row - 2 + height).map(r => r.slice(col - 1, col - 1 + width)),
          setValue: value => setValues([[value]]), setValues,
        };
      },
    };
  }
  const sheet = table(rows), favorites = table(bookmarks);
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
  context.favoriteSheet_ = name => name === 'Sessions' ? sheet : favorites;
  context.favoriteProperty_ = () => 'private-book';
  context.apiCatalog_ = () => [{ id: program }, { id: other }];
  context.apiJson_ = value => value;
  const iso = delta => new Date(time + delta).toISOString();
  for (const token of ['first', 'second']) {
    rows.push(['session', token + '-login', '', context.favoriteHash_(token), '42', 'active', '', iso(day), iso(-29 * day), iso(-29 * day)]);
  }
  const post = (action, session = 'first', code, fields = {}) => context.apiPost_({
    parameter: { action: 'favorite_' + action }, postData: { contents: JSON.stringify({ session, code, chat_id: '99', ...fields }) },
  });
  const code = () => messages.at(-1).text.match(/[0-9]{8}/)[0];
  return { post, messages, code, iso, advance: ms => { time += ms; }, context, rows, sheet };
}

const program = 'a123456789012345', other = 'b123456789012345';

function device(initial = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  return { storage, client: favoriteStore(storage) };
}

test('two devices see adds and deletes; neither stale login nor a lost response restores a removal', () => {
  const { post } = fixture();
  const first = post('sync'), second = post('sync', 'second');
  assert.equal(first.account, second.account);
  const { client, storage } = device({'ml.session': 'first', 'ml.saved': JSON.stringify([other])});
  client.accept(first);
  assert.deepEqual([...client.saved], []);
  assert.deepEqual(client.guests(), []);
  client.queue([program], true);
  const pending = client.next;
  const fields = { account: first.account, ids: pending.ids, operation: pending.operation };
  assert.equal(post('add', 'first', null, fields).ok, true);
  assert.deepEqual([...post('sync', 'second').ids], [program]);
  assert.equal(post('remove', 'second', null, {program_id: program}).ok, true);
  const reopened = favoriteStore(storage);
  assert.deepEqual([...reopened.saved], [program]);
  const replay = post('add', 'first', null, fields);
  reopened.accept(replay, reopened.next);
  assert.deepEqual([...reopened.saved], []);
  assert.equal(reopened.next, undefined);
  assert.deepEqual([...post('sync', 'first', null, {ids: [program]}).ids], []);
  assert.deepEqual([...post('sync', 'second').ids], []);
});

test('two accounts do not share snapshots or pending changes, and importing guest items is explicit', () => {
  const { rows, post } = fixture();
  rows[1][4] = '43';
  const a = post('sync'), b = post('sync', 'second');
  assert.notEqual(a.account, b.account);
  const { client } = device({'ml.saved': JSON.stringify([other])});
  client.connect(true, a.account);
  client.accept(a);
  assert.deepEqual([...client.saved], []);
  client.queue([program], true);
  client.connect(false);
  assert.deepEqual([...client.saved], [other]);
  client.connect(true, b.account);
  client.accept(b);
  assert.equal(client.next, undefined);
  assert.deepEqual([...client.saved], []);
  assert.equal(post('add', 'second', null, {account: a.account, ids: [program]}).ok, false);
  client.queue(client.guests(), true, true);
  const change = client.next;
  client.accept(post('add', 'second', null, change), change);
  assert.deepEqual(client.guests(), []);
  assert.deepEqual([...client.saved], [other]);
  client.connect(true, a.account);
  assert.deepEqual([...client.saved], [program]);
  assert.deepEqual(client.next.ids, [program]);
  assert.deepEqual([...post('sync').ids], []);
  assert.deepEqual([...post('sync', 'second').ids], [other]);
});

test('outstanding local edits survive a delayed pull and the preceding write acknowledgment', () => {
  const { client } = device();
  client.connect(true, 'account');
  client.queue([program], true);
  const first = client.next;
  client.queue([program], false);
  client.accept({account: 'account', ids: [program, other]});
  assert.deepEqual([...client.saved], [other]);
  client.accept({account: 'account', ids: [program, other]}, first);
  assert.deepEqual([...client.saved], [other]);
  assert.equal(client.next.add, false);
  client.accept({account: 'account', ids: [other]}, client.next);
  assert.equal(client.next, undefined);
});

test('more than 1000 sessions: remove expired and revoked runs, never the oldest active user', () => {
  const { context, sheet, rows, post, iso } = fixture();
  const oldest = rows[0], newest = rows[1];
  for (let i = 0; i < 1002; i++) rows.push(['session', '', '', String(i), 'chat', 'active', '', iso(day)]);
  rows.splice(500, 0, ['session', '', '', '', '', 'revoked', '', iso(day)], ['session', '', '', '', '', 'active', '', iso(0)]);
  rows.unshift(['session', '', '', '', '', 'active', '', iso(-day)]);
  rows.push(['session', '', '', '', '', 'revoked', '', iso(day)]);
  context.favoriteCleanupSessions_(sheet, context.favoriteNow_());
  assert.equal(rows[0], oldest);
  assert.equal(rows[1], newest);
  assert.equal(rows.length, 1004);
  assert.equal(post('session_status').status, 'active');
  assert.ok(rows.every(row => row[5] === 'active' && row[7] === iso(day)));
});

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
