import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const scripts = ['predlozhka.gs', 'favorites.gs'].map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n');
const day = 86400000;
const midnight = Date.parse('2026-12-31T21:00:00Z'); // 1 January in Moscow

function sheet(headers) {
  const rows = [headers];
  let width = headers.length;
  return {
    rows,
    getLastRow: () => rows.length,
    getMaxColumns: () => width,
    insertColumnsAfter: (_, count) => { width += count; },
    getRange(row, column, height = 1, length = 1) {
      const setValues = values => values.forEach((cells, r) => {
        cells.forEach((value, c) => { rows[row - 1 + r][column - 1 + c] = value; });
      });
      return {
        getValues: () => rows.slice(row - 1, row - 1 + height).map(cells =>
          Array.from({ length }, (_, i) => cells[column - 1 + i] ?? '')),
        setValues, setValue: value => setValues([[value]]),
      };
    },
  };
}

function formatDate(date, timeZone, pattern) {
  const options = { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' };
  if (pattern === 'yyyy-MM-dd') return new Intl.DateTimeFormat('sv-SE', options).format(date);
  return new Intl.DateTimeFormat('ru', { ...options, hour: '2-digit', minute: '2-digit' }).format(date);
}

function fixture() {
  const sheets = {
    Sessions: sheet(['Type', 'LoginId', 'CodeHash', 'SessionHash', 'ChatId', 'Status', 'LoginExpiresAt', 'SessionExpiresAt', 'CreatedAt', 'UpdatedAt']),
    Favorites: sheet(['ChatId', 'ProgramId', 'AddedAt', 'Alert7', 'Alert3', 'Alert1']),
  };
  const catalog = [];
  const messages = [];
  const logs = [];
  const clock = { now: midnight };
  const lock = { waitLock() {}, releaseLock() {} };
  const ctx = vm.createContext({
    Utilities: { formatDate }, LockService: { getScriptLock: () => lock },
    SpreadsheetApp: { flush() {} }, Logger: { log: text => logs.push(text) },
  });
  vm.runInContext(scripts, ctx);
  ctx.favoriteNow_ = () => new Date(clock.now);
  ctx.favoriteProperty_ = key => ({ FAVORITES_SHEET_ID: 'book', FAVORITES_SITE_URL: 'https://schools.test/' })[key];
  ctx.favoriteSheet_ = name => sheets[name];
  ctx.apiCatalog_ = () => catalog;
  ctx.tg = (_, payload) => messages.push(payload);
  const sessions = sheets.Sessions.rows;
  const favorites = sheets.Favorites.rows;
  function session(chat, days = 30, status = 'active') {
    const row = ['session', 'private-login', '', 'private-hash', chat, status, '', new Date(clock.now + days * day).toISOString(), '', ''];
    sessions.push(row);
    return row;
  }
  function save(chat, deadline, title = 'Школа') {
    const id = (catalog.length + 1).toString(16).padStart(16, 'a');
    const program = { id, deadline, title, url: 'https://example.org/' + id };
    catalog.push(program);
    const row = [chat, id, '', '', '', ''];
    favorites.push(row);
    return { program, row };
  }
  const list = chat => {
    const result = ctx.favoriteHandleLoginMessage_({ text: '/favorites', chat: { id: chat, type: 'private' } });
    return [result.reply, ...result.moreReplies];
  };
  return { ctx, lock, clock, messages, logs, sessions, favorites, session, save, list, send: ctx.sendFavoriteAlerts };
}

test('bot list and scheduled alerts change days and years together at Moscow midnight', () => {
  const { clock, messages, session, save, list, send } = fixture();
  session('42');
  save('42', '2027-01-01', 'Январь');
  save('42', '2027-01-08', 'Через неделю');
  save('42', '2026-12-31', 'Декабрь');
  save('42', '2027-02-29', 'Неизвестно');
  clock.now--;
  assert.match(list('42')[0], /Завтра · 1 января 2027/);
  send();
  assert.doesNotMatch(messages[0].text, /Через неделю/);
  clock.now++;
  const [text] = list('42');
  assert.match(text, /Сегодня · 1 января<\/b>/);
  assert.match(text, /Срок прошёл · 31 декабря 2026/);
  assert.match(text, /Срок не указан/);
  send();
  assert.match(messages[1].text, /Через 7 дней · 8 января/);
  assert.doesNotMatch(messages[1].text, /Декабрь|Неизвестно/);
});

test('legacy receipts survive migration; postponement beyond a week and an earlier date both rearm reminders', () => {
  const { clock, messages, session, save, send } = fixture();
  session('42');
  const { program, row } = save('42', '2027-01-02');
  row.fill('2026-12-31T21:00:00Z', 3);
  send();
  assert.equal(messages.length, 0);
  program.deadline = '2027-01-20';
  send();
  assert.deepEqual(row.slice(3, 6), ['', '', '']);
  for (const days of [12, 16, 18]) {
    clock.now = midnight + days * day;
    send();
    send();
  }
  assert.equal(messages.length, 3);
  assert.match(messages[0].text, /Через 7 дней/);
  assert.match(messages[1].text, /Через 3 дня/);
  assert.match(messages[2].text, /Завтра/);
  program.deadline = '2027-01-19';
  send();
  send();
  assert.equal(messages.length, 4);
  assert.match(messages[3].text, /Сегодня/);
});

test('a blocked chat does not stop delivery to others and its unacknowledged deadline can retry', () => {
  const { ctx, messages, logs, session, save, send } = fixture();
  session('11');
  session('22');
  session('33', 0);
  session('44', 5, 'revoked');
  const { row } = save('11', '2027-01-02', 'Первая');
  save('22', '2027-01-02', 'Вторая');
  save('33', '2027-01-02');
  save('44', '2027-01-02');
  const deliver = ctx.tg;
  ctx.tg = (method, payload) => {
    if (payload.chat_id === '11') throw Object.assign(new Error('private-error'), { telegramCode: 403 });
    return deliver(method, payload);
  };
  send();
  assert.deepEqual(messages.map(m => m.chat_id), ['22']);
  assert.deepEqual(row.slice(3, 6), ['', '', '']);
  assert.doesNotMatch(logs.join(' '), /private-error/);
  ctx.tg = deliver;
  send();
  send();
  assert.deepEqual(messages.map(m => m.chat_id), ['22', '11']);
  assert.match(messages[1].text, /Первая/);
  assert.doesNotMatch(messages[1].text, /Вторая/);
});

test('expiry warnings work without favorites or catalog, once per chat, threshold and expiry even after renewal', () => {
  const { ctx, clock, messages, session, send } = fixture();
  ctx.apiCatalog_ = () => { throw new Error('offline'); };
  const first = session('987654321', 7);
  session('987654321', 7);
  session('2', 30);
  session('3', 1, 'revoked');
  session('4', -1);
  clock.now--;
  send();
  assert.equal(messages.length, 0);
  clock.now++;
  send();
  send();
  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /7 дней/);
  assert.match(messages[0].text, /08\.01\.2027.*00:00 МСК/);
  assert.match(messages[0].text, /https:\/\/schools\.test\//);
  assert.match(messages[0].text, /Продлить.*введите на сайте код/);
  assert.doesNotMatch(messages[0].text, /private-|987654321/);
  clock.now += 6 * day;
  send();
  send();
  assert.equal(messages.length, 2);
  assert.match(messages[1].text, /суток/);
  first[7] = new Date(clock.now + 30 * day).toISOString();
  clock.now += 23 * day;
  send();
  send();
  clock.now += 6 * day;
  send();
  send();
  assert.deepEqual(messages.filter(m => m.chat_id === '987654321').map(m => /суток/.test(m.text)), [false, true, false, true]);
});

test('a failed last-day warning retries without sending the week warning or repeating another chat’s delivery', () => {
  const { ctx, messages, session, send } = fixture();
  session('1', 0.5);
  session('2', 7);
  const deliver = ctx.tg;
  ctx.tg = () => { ctx.tg = deliver; throw new Error('offline'); };
  send();
  send();
  send();
  assert.deepEqual(messages.map(m => m.chat_id), ['2', '1']);
  assert.match(messages[1].text, /суток/);
});

test('deletion, logout and another run completing before the lock cannot leave stale recipients or row numbers', () => {
  const { lock, messages, favorites, session, save, send } = fixture();
  const old = session('1', 1);
  session('2');
  save('1', '2027-01-08', 'Удалили');
  save('1', '2027-01-08', 'Вышли');
  const delivered = save('2', '2027-01-08', 'Отправили');
  const pending = save('2', '2027-01-08', 'Осталась');
  lock.waitLock = () => {
    favorites.splice(1, 1);
    old[5] = 'revoked';
    delivered.row[3] = '2026-12-31T21:00:00Z';
    lock.waitLock = () => {};
  };
  send();
  send();
  assert.deepEqual(messages.map(m => m.chat_id), ['2']);
  assert.match(messages[0].text, /Осталась/);
  assert.doesNotMatch(messages[0].text, /Отправили/);
  assert.ok(pending.row[3]);
});

test('long lists split on complete HTML lines; only unsent pages retry after a Telegram failure', () => {
  const { ctx, messages, session, save, list, send } = fixture();
  session('42');
  const names = Array.from({ length: 36 }, (_, i) => `School-${String(i).padStart(2, '0')}:`);
  for (const name of names) {
    const { program } = save('42', '2027-01-02', name + '<&>' + 'a'.repeat(230));
    if (name === names[0]) {
      program.title = name.padEnd(511, 'x') + '\u{10400}' + 'y'.repeat(5000);
      program.url += '?' + '&'.repeat(1750);
    }
  }
  function checkPages(pages) {
    assert.ok(pages.length > 1);
    for (const text of pages) {
      assert.ok(text.length <= 4096);
      assert.match(text, /Завтра · 2 января/);
      assert.doesNotMatch(text, /[\uD800-\uDFFF]|<&>/u);
      for (const line of text.split('\n').filter(line => line.startsWith('•'))) {
        assert.match(line, /^• <a href="[^"]+">[^<>]+<\/a>$/);
      }
    }
    assert.deepEqual(pages.join('\n').match(/School-\d\d:/g).sort(), names);
  }
  checkPages(list('42'));
  let attempts = 0;
  const deliver = ctx.tg;
  ctx.tg = (method, payload) => {
    if (++attempts === 2) throw new Error('interrupted');
    return deliver(method, payload);
  };
  send();
  assert.equal(messages.length, 1);
  send();
  send();
  checkPages(messages.map(m => m.text));
});
