/* Telegram-backed favorites. Keep this file independent from the public/admin API. */

var FAVORITE_ID_RE_ = /^[0-9a-f]{16}$/;
var FAVORITE_LOGIN_TTL_MS_ = 10 * 60 * 1000;
var FAVORITE_SESSION_TTL_MS_ = 30 * 24 * 60 * 60 * 1000;
var FAVORITE_HEADERS_ = ['ChatId', 'ProgramId', 'AddedAt', 'Alert7', 'Alert3', 'Alert1', 'AlertDeadline'];
var FAVORITE_SESSION_HEADERS_ = [
  'Type', 'LoginId', 'CodeHash', 'SessionHash', 'ChatId', 'Status',
  'LoginExpiresAt', 'SessionExpiresAt', 'CreatedAt', 'UpdatedAt', 'Warn7', 'Warn1', 'LastChange'
];

function favoriteProperty_(key) {
  if (typeof prop == 'function') return prop(key);
  return PropertiesService.getScriptProperties().getProperty(key) || '';
}

function favoriteNeed_(key) {
  if (typeof need == 'function') return need(key);
  var value = favoriteProperty_(key);
  if (!value) throw new Error('Нет свойства скрипта ' + key);
  return value;
}

function favoriteRequireEnabled_() {
  var id = favoriteProperty_('FAVORITES_SHEET_ID');
  if (!id) throw new Error('Избранное не включено: запусти enableFavorites().');
  return id;
}

function favoriteBook_() {
  return SpreadsheetApp.openById(favoriteRequireEnabled_());
}

function favoriteSheet_(name) {
  var sheet = favoriteBook_().getSheetByName(name);
  if (!sheet) throw new Error('В таблице избранного нет листа «' + name + '».');
  return sheet;
}

function favoriteEnsureHeaders_(sheet, headers) {
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  var current = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  var changed = false;
  headers.forEach(function (name, index) {
    if (current[index] != name) {
      current[index] = name;
      changed = true;
    }
  });
  if (changed) sheet.getRange(1, 1, 1, headers.length).setValues([current]);
}

function favoriteHash_(value) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, String(value), Utilities.Charset.UTF_8
  );
  return bytes.map(function (byte) {
    return ('0' + (byte < 0 ? byte + 256 : byte).toString(16)).slice(-2);
  }).join('');
}

function favoriteToken_() {
  return Utilities.getUuid() + '-' + Utilities.getUuid();
}

function favoriteCode_() {
  return String(10000000 + (parseInt(favoriteHash_(Utilities.getUuid()).slice(0, 8), 16) % 90000000));
}

function favoriteValidId_(value) {
  return typeof value == 'string' && FAVORITE_ID_RE_.test(value);
}

function favoriteAccount_(chatId) {
  // Stable across sessions, without putting Telegram IDs in browser storage.
  return favoriteHash_('favorites:' + favoriteNeed_('FAVORITES_SHEET_ID') + ':' + chatId);
}

function favoriteNow_() {
  return new Date();
}
function favoriteCatalogIds_() {
  var cache = CacheService.getScriptCache();
  var cached = cache.get('favorite_catalog_ids');
  if (cached) return JSON.parse(cached);
  var allowed = {};
  favoriteCatalog_().forEach(function (program) {
    if (program && favoriteValidId_(String(program.id))) allowed[String(program.id)] = true;
  });
  cache.put('favorite_catalog_ids', JSON.stringify(allowed), 300);
  return allowed;
}

function favoriteIso_(date) {
  return date.toISOString();
}

function favoriteFindRow_(sheet, column, value) {
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var values = sheet.getRange(2, column, last - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) == String(value)) return i + 2;
  }
  return 0;
}

function favoriteRows_(sheet, width) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, width).getValues();
}

function favoriteSession_(token, now) {
  if (!token || typeof token != 'string') return null;
  var hash = favoriteHash_(token);
  var sheet = favoriteSheet_('Sessions');
  var rows = favoriteRows_(sheet, FAVORITE_SESSION_HEADERS_.length);
  now = now || favoriteNow_();
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (String(row[3]) != hash) continue;
    var status = String(row[5] || '');
    var expires = new Date(String(row[7] || ''));
    if (status != 'active' || !isFinite(expires.getTime()) || expires.getTime() <= now.getTime()) {
      return null;
    }
    return {
      sheet: sheet,
      row: i + 2,
      hash: hash,
      chat_id: String(row[4] || ''),
      expires_at: favoriteIso_(expires),
      created_at: row[8],
      lastChange: String(row[12] || '')
    };
  }
  return null;
}

function favoriteBotUrl_() {
  var username = favoriteProperty_('FAVORITES_BOT_USERNAME');
  if (!username) return '';
  return 'https://t.me/' + username.replace(/^@/, '');
}

function favoriteWebhookUrl_() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('WEBHOOK_SECRET')) props.setProperty('WEBHOOK_SECRET', Utilities.getUuid());
  if (typeof webhookUrl_ == 'function') return webhookUrl_();
  var base = favoriteProperty_('WEB_APP_URL') || ScriptApp.getService().getUrl();
  if (!base || !/\/exec$/.test(base)) {
    throw new Error('Разверни скрипт как веб-приложение и укажи URL с /exec в WEB_APP_URL.');
  }
  return base + '?secret=' + encodeURIComponent(props.getProperty('WEBHOOK_SECRET'));
}

function favoriteConfigureWebhook_() {
  var updates = prop('MODERATION') == '1' ? ['message', 'callback_query'] : ['message'];
  tg('setWebhook', {
    url: favoriteWebhookUrl_(),
    allowed_updates: updates,
    max_connections: 1
  });
}

function enableFavorites() {
  favoriteNeed_('TELEGRAM_BOT_TOKEN');
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FAVORITES_SHEET_ID');
  var book;
  if (id) {
    book = SpreadsheetApp.openById(id);
  } else {
    book = SpreadsheetApp.create('ML Schools — избранное');
    var first = book.getSheets()[0];
    first.setName('Favorites');
    book.insertSheet('Sessions');
    id = book.getId();
    props.setProperty('FAVORITES_SHEET_ID', id);
  }
  var favorites = book.getSheetByName('Favorites') || book.insertSheet('Favorites');
  var sessions = book.getSheetByName('Sessions') || book.insertSheet('Sessions');
  var setupLock = LockService.getScriptLock();
  setupLock.waitLock(30000);
  try {
    favoriteEnsureHeaders_(favorites, FAVORITE_HEADERS_);
    favoriteEnsureHeaders_(sessions, FAVORITE_SESSION_HEADERS_);
    SpreadsheetApp.flush();
  } finally {
    setupLock.releaseLock();
  }

  var me = tg('getMe', {});
  if (!me || !me.username) throw new Error('У Telegram-бота нет username.');
  props.setProperty('FAVORITES_BOT_USERNAME', String(me.username));
  props.setProperty('FAVORITES_ENABLED', '1');
  favoriteConfigureWebhook_();
  var triggers = ScriptApp.getProjectTriggers();
  var installed = triggers.some(function (trigger) {
    return trigger.getHandlerFunction() == 'sendFavoriteAlerts';
  });
  if (!installed) ScriptApp.newTrigger('sendFavoriteAlerts').timeBased().everyHours(1).create();
  Logger.log('Избранное включено. Вебхук принимает сообщения боту.');
  return { ok: true, bot_url: favoriteBotUrl_() };
}

function favoriteAuthStart_() {
  var cache = CacheService.getScriptCache();
  var now = favoriteNow_();
  var loginId = Utilities.getUuid();
  var code = favoriteCode_();
  var codeHash = favoriteHash_(code);
  var expires = new Date(now.getTime() + FAVORITE_LOGIN_TTL_MS_);
  var payload = JSON.stringify({ status: 'pending', code_hash: codeHash, expires_at: favoriteIso_(expires) });
  cache.put('favorite_login_' + loginId, payload, 600);
  cache.put('favorite_code_' + codeHash, loginId, 600);
  return {
    ok: true,
    login_id: loginId,
    code: code,
    expires_at: favoriteIso_(expires),
    bot_url: favoriteBotUrl_()
  };
}

function favoriteAuthStatus_(loginId) {
  if (!loginId || typeof loginId != 'string') throw new Error('Не указан login_id.');
  var cache = CacheService.getScriptCache();
  var key = 'favorite_login_' + loginId;
  var payload = cache.get(key);
  if (!payload) throw new Error('Код входа истёк.');
  var pending = JSON.parse(payload);
  if (pending.status == 'pending') {
    return { ok: true, status: 'pending', expires_at: pending.expires_at };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    payload = cache.get(key);
    if (!payload) throw new Error('Код входа истёк.');
    pending = JSON.parse(payload);
    if (pending.status == 'pending') {
      return { ok: true, status: 'pending', expires_at: pending.expires_at };
    }
    if (pending.status != 'linked' || !pending.chat_id) {
      throw new Error('Запрос входа недействителен.');
    }

    var now = favoriteNow_();
    var sessionExpires = new Date(now.getTime() + FAVORITE_SESSION_TTL_MS_);
    var sheet = favoriteSheet_('Sessions');
    favoriteEnsureHeaders_(sheet, FAVORITE_SESSION_HEADERS_);
    favoriteCleanupSessions_(sheet, now);
    var token = favoriteToken_();
    var row = [
      'session', loginId, '', favoriteHash_(token), pending.chat_id, 'active',
      '', favoriteIso_(sessionExpires), favoriteIso_(now), favoriteIso_(now)
    ];
    sheet.appendRow(row);
    cache.put(key, JSON.stringify({
      status: 'issued', expires_at: favoriteIso_(sessionExpires)
    }), 600);
    SpreadsheetApp.flush();
    return { ok: true, status: 'linked', session: token, account: favoriteAccount_(pending.chat_id),
      expires_at: favoriteIso_(sessionExpires), renewal: true };
  } finally {
    lock.releaseLock();
  }
}

function favoriteCleanupSessions_(sheet, now) {
  var last = sheet.getLastRow();
  if (last < 2) return;
  var rows = sheet.getRange(2, 1, last - 1, FAVORITE_SESSION_HEADERS_.length).getValues();
  var count = 0;
  for (var i = rows.length - 1; i >= 0; i--) {
    var row = rows[i];
    if (row[5] == 'revoked' || new Date(row[7]).getTime() <= now.getTime()) {
      count++;
    } else if (count) {
      sheet.deleteRows(i + 3, count);
      count = 0;
    }
  }
  if (count) sheet.deleteRows(2, count);
}

function favoriteIdsForSession_(chatId) {
  var sheet = favoriteSheet_('Favorites');
  var rows = favoriteRows_(sheet, 2);
  var seen = {};
  rows.forEach(function (row) {
    if (String(row[0]) == String(chatId) && favoriteValidId_(String(row[1]))) seen[String(row[1])] = true;
  });
  return Object.keys(seen).sort();
}

function favoriteSnapshot_(session, ids) {
  return { ok: true, ids: ids, account: favoriteAccount_(session.chat_id),
    expires_at: session.expires_at, renewal: true };
}

function favoriteUpdateIds_(token, body, adding) {
  var ids = body.ids || [body.program_id];
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(favoriteValidId_)) {
    return { ok: false, code: 'invalid_favorite', error: 'Некорректный список закладок.' };
  }
  var op = body.operation || '';
  if (op && (typeof op != 'string' || !/^[0-9a-f-]{36}$/.test(op))) {
    throw new Error('Некорректный идентификатор изменения.');
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var session = favoriteSession_(token);
    if (!session) return favoriteInvalidSession_();
    if (body.account && body.account !== favoriteAccount_(session.chat_id)) {
      throw new Error('Аккаунт изменился. Обновите страницу.');
    }
    var sheet = favoriteSheet_('Favorites');
    var rows = favoriteRows_(sheet, 2);
    var existing = {};
    rows.forEach(function (row, index) {
      if (String(row[0]) == session.chat_id && favoriteValidId_(String(row[1]))) {
        existing[row[1]] = index + 2;
      }
    });
    // The browser serializes writes. A response lost after commit must not
    // replay an addition that another device has already removed.
    if (op && op == session.lastChange) return favoriteSnapshot_(session, Object.keys(existing).sort());
    if (adding) {
      var allowed = favoriteCatalogIds_();
      var count = Object.keys(existing).length;
      var added = [];
      var now = favoriteIso_(favoriteNow_());
      ids.forEach(function (id) {
        if (existing[id]) return;
        if (!allowed[id] || count >= 200) return;
        added.push([session.chat_id, id, now, '', '', '', '']);
        existing[id] = true;
        count++;
      });
      if (added.length) {
        var start = sheet.getLastRow() + 1;
        var capacity = sheet.getMaxRows();
        var missing = start + added.length - 1 - capacity;
        if (missing > 0) sheet.insertRowsAfter(capacity, missing);
        sheet.getRange(start, 1, added.length, FAVORITE_HEADERS_.length).setValues(added);
      }
    } else {
      var remove = [];
      ids.forEach(function (id) {
        if (!existing[id]) return;
        remove.push(existing[id]);
        delete existing[id];
      });
      remove.sort(function (a, b) { return b - a; }).forEach(function (row) { sheet.deleteRow(row); });
    }
    if (op) session.sheet.getRange(session.row, 13).setValue(op);
    SpreadsheetApp.flush();
    return favoriteSnapshot_(session, Object.keys(existing).sort());
  } finally {
    lock.releaseLock();
  }
}

function favoriteApiGet_(action, e) {
  action = String(action || '');
  if (action == 'favorite_auth_start') return favoriteAuthStart_();
  if (action == 'favorite_auth_status') {
    var loginId = e && e.parameter ? e.parameter.login_id : '';
    return favoriteAuthStatus_(String(loginId || ''));
  }
  return { ok: false, error: 'Неизвестный action.' };
}

function favoriteInvalidSession_() {
  return { ok: false, code: 'session_expired', error: 'Сессия недействительна или истекла.' };
}

function favoriteChangeSession_(action, token, code) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // Look up the row under the same lock as rotation, logout and session cleanup.
    var now = favoriteNow_();
    var session = favoriteSession_(token, now);
    if (!session) return favoriteInvalidSession_();
    var cache = CacheService.getScriptCache();
    var key = 'favorite_renew_' + session.hash;
    if (action == 'favorite_logout') {
      session.sheet.getRange(session.row, 6).setValue('revoked');
      session.sheet.getRange(session.row, 10).setValue(favoriteIso_(now));
      SpreadsheetApp.flush();
      cache.remove(key);
      return { ok: true };
    }

    var pending = JSON.parse(cache.get(key) || 'null');
    if (action == 'favorite_renew_start') {
      if (pending && now.getTime() < pending.retryAt) {
        if (!pending.attempts) throw new Error('Запросите новый код через минуту.');
        return { ok: true, expires_at: favoriteIso_(new Date(pending.expires)) };
      }
      var expires = Math.min(now.getTime() + FAVORITE_LOGIN_TTL_MS_, Date.parse(session.expires_at));
      var otp = favoriteCode_();
      pending = {
        hash: favoriteHash_(token + ':' + otp), attempts: 5,
        expires: expires, retryAt: now.getTime() + 60000
      };
      cache.put(key, JSON.stringify(pending), Math.ceil((expires - now.getTime()) / 1000));
    } else {
      if (!pending || now.getTime() >= pending.expires || !pending.attempts) {
        throw new Error('Код недействителен. Запросите новый код.');
      }
      if (typeof code != 'string' || !/^[0-9]{8}$/.test(code) ||
          favoriteHash_(token + ':' + code) != pending.hash) {
        pending.attempts--;
        cache.put(key, JSON.stringify(pending), Math.ceil((pending.expires - now.getTime()) / 1000));
        throw new Error(pending.attempts ? 'Неверный код. Попробуйте ещё раз.' : 'Попытки закончились. Запросите новый код.');
      }

      var next = favoriteToken_();
      var until = favoriteIso_(new Date(now.getTime() + FAVORITE_SESSION_TTL_MS_));
      // Replace the hash and expiry together. A replay can no longer find this row by the old token.
      session.sheet.getRange(session.row, 4, 1, 7).setValues([[
        favoriteHash_(next), session.chat_id, 'active', '', until, session.created_at, favoriteIso_(now)
      ]]);
      SpreadsheetApp.flush();
      cache.remove(key);
      return { ok: true, session: next, expires_at: until };
    }
  } finally {
    lock.releaseLock();
  }

  try {
    tg('sendMessage', {
      chat_id: session.chat_id, parse_mode: 'HTML',
      text: 'Код продления синхронизации ML Schools: <code>' + otp + '</code>\n\n' +
        'Введите его на сайте в течение 10 минут, пока сессия активна. Никому не сообщайте код. ' +
        'Если вы не запрашивали продление, проигнорируйте сообщение.'
    });
  } catch (err) {
    lock.waitLock(30000);
    try {
      var current = JSON.parse(cache.get(key) || 'null');
      if (current && current.hash == pending.hash) {
        cache.put(key, JSON.stringify({ attempts: 0, retryAt: pending.retryAt }), 60);
      }
    } finally {
      lock.releaseLock();
    }
    throw new Error('Не удалось отправить код в Telegram. Проверьте доступ к боту и повторите через минуту.');
  }
  return { ok: true, expires_at: favoriteIso_(new Date(expires)) };
}

function favoriteApiPost_(action, body) {
  action = String(action || '');
  body = body && typeof body == 'object' ? body : {};
  var token = String(body.session || '');
  if (action == 'favorite_logout' || action == 'favorite_renew_start' || action == 'favorite_renew_confirm') {
    return favoriteChangeSession_(action, token, body.code);
  }
  if (action == 'favorite_add' || action == 'favorite_remove') {
    return favoriteUpdateIds_(token, body, action == 'favorite_add');
  }
  var session = favoriteSession_(token);
  if (action == 'favorite_session_status') {
    return session ? { ok: true, status: 'active', expires_at: session.expires_at, renewal: true }
      : { ok: true, status: 'expired', renewal: false };
  }
  if (!session) return favoriteInvalidSession_();
  // Local snapshots (including those posted by old tabs) are never a list of additions.
  if (action == 'favorite_sync') return favoriteSnapshot_(session, favoriteIdsForSession_(session.chat_id));
  return { ok: false, error: 'Неизвестный action.' };
}

function favoriteLinkLoginCode_(code, chatId) {
  var cache = CacheService.getScriptCache();
  var codeHash = favoriteHash_(code);
  var loginId = cache.get('favorite_code_' + codeHash);
  if (!loginId) {
    return { linked: false, reply: 'Код не найден или уже истёк. Получите новый код на сайте.' };
  }
  var key = 'favorite_login_' + loginId;
  var payload = cache.get(key);
  if (!payload) {
    return { linked: false, reply: 'Код не найден или уже истёк. Получите новый код на сайте.' };
  }
  var pending = JSON.parse(payload);
  if (pending.status != 'pending' || pending.code_hash != codeHash) {
    return { linked: false, reply: 'Этот код уже использован. Получите новый код на сайте.' };
  }
  pending.status = 'linked';
  pending.chat_id = String(chatId);
  cache.put(key, JSON.stringify(pending), 600);
  return {
    linked: true,
    reply: 'Готово! Вернитесь на сайт — избранное синхронизируется автоматически.'
  };
}

function favoriteHandleLoginMessage_(message) {
  var text = message && message.text ? String(message.text).trim() : '';
  if (!message || !message.chat || message.chat.type != 'private' ||
      message.chat.id === undefined || message.chat.id === null) {
    return { ok: true, handled: false };
  }

  var match = /^\/([A-Za-z0-9_]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i.exec(text);
  if (!match) return { ok: true, handled: false };

  var command = match[1].toLowerCase();
  var argument = String(match[2] || '').trim();
  var chatId = String(message.chat.id);

  if (command == 'start' && (/^login_[0-9]{8}$/i.test(argument) || /^[0-9]{8}$/.test(argument))) {
    var code = /^login_/i.test(argument) ? argument.slice('login_'.length) : argument;
    var linked = favoriteLinkLoginCode_(code, chatId);
    if (!linked.linked) return { ok: true, handled: true, reply: linked.reply };
    var linkedList = favoriteBotFavoritesResult_(chatId);
    linkedList.reply = linked.reply + '\n\n' + linkedList.reply;
    return linkedList;
  }

  if (command == 'start' || command == 'help') {
    if (favoriteBotSession_(chatId)) return favoriteBotFavoritesResult_(chatId);
    return {
      ok: true,
      handled: true,
      reply: 'Привет! Откройте сайт и подключите Telegram, чтобы увидеть избранное.'
    };
  }

  if (command == 'login') {
    if (!/^[0-9]{8}$/.test(argument)) {
      return { ok: true, handled: true, reply: 'Используйте кнопку «Подключить Telegram» на сайте.' };
    }
    var login = favoriteLinkLoginCode_(argument, chatId);
    if (!login.linked) return { ok: true, handled: true, reply: login.reply };
    var loginList = favoriteBotFavoritesResult_(chatId);
    loginList.reply = login.reply + '\n\n' + loginList.reply;
    return loginList;
  }

  if (command == 'favorites' || command == 'list' || command == 'saved') {
    if (!favoriteBotSession_(chatId)) {
      return { ok: true, handled: true, reply: 'Сначала подключите Telegram на сайте.' };
    }
    return favoriteBotFavoritesResult_(chatId);
  }
  return { ok: true, handled: false };
}

var FAVORITE_BOT_SITE_URL_ = 'https://matveyadamey.github.io/MLSummerSchools/';

function favoriteBotSiteUrl_() {
  var url = favoriteProperty_('FAVORITES_SITE_URL') ||
    favoriteProperty_('PUBLIC_SITE_URL') || FAVORITE_BOT_SITE_URL_;
  return String(url).replace(/\/+$/, '') + '/';
}

function favoriteBotProgramUrl_(program) {
  return favoriteBotSiteUrl_() + '#program/' + encodeURIComponent(String(program.id));
}

function favoriteBotSession_(chatId) {
  var rows = favoriteRows_(favoriteSheet_('Sessions'), FAVORITE_SESSION_HEADERS_.length);
  var now = favoriteNow_().getTime();
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var expires = new Date(String(row[7] || ''));
    if (String(row[4]) == String(chatId) && String(row[5]) == 'active' &&
        isFinite(expires.getTime()) && expires.getTime() > now) {
      return { chat_id: String(chatId), row: i + 2, expires_at: favoriteIso_(expires) };
    }
  }
  return null;
}

function favoriteBotHtml_(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function favoriteBotLink_(title, url) {
  return '<a href="' + favoriteBotHtml_(url) + '">' + favoriteBotHtml_(title) + '</a>';
}

// Both dates are calendar days represented at UTC midnight, as in docs/calendar.mjs.
function favoriteToday_(now) {
  return new Date(Utilities.formatDate(now, 'Europe/Moscow', 'yyyy-MM-dd') + 'T00:00:00Z');
}

function favoriteBotEntry_(program, today) {
  var value = String(program.deadline || '');
  var date = new Date(value + 'T00:00:00Z');
  if (!isFinite(date.getTime()) || date.toISOString().slice(0, 10) != value) date = null;
  return { program: program, date: date, left: date ? (date - today) / 86400000 : Infinity };
}

function favoriteBotDeadline_(entry, today) {
  var date = entry.date;
  if (!date) return 'Срок не указан';
  var day = date.getUTCDate() + ' ' + MONTHS[date.getUTCMonth()];
  if (date.getUTCFullYear() != today.getUTCFullYear()) day += ' ' + date.getUTCFullYear();
  var left = entry.left;
  if (left < 0) return 'Срок прошёл · ' + day;
  if (left == 0) return 'Сегодня · ' + day;
  if (left == 1) return 'Завтра · ' + day;
  if (left <= 7) return 'Через ' + left + ' ' + daysWord(left) + ' · ' + day;
  return day;
}

function favoriteBotPages_(entries, today, alerts) {
  var header = alerts ? '<b>Дедлайны избранных школ</b>' : '<b>Избранное</b> · ' + entries.length;
  var page = { text: header, entries: [] };
  var pages = [page];
  if (!entries.length) page.text += '\n\nПока здесь ничего нет.';
  entries.sort(function (a, b) {
    if ((a.left < 0) != (b.left < 0)) return a.left < 0 ? 1 : -1;
    return a.left - b.left;
  });
  var previous;
  entries.forEach(function (entry) {
    var program = entry.program;
    var url = alerts ? String(program.url || '').trim() : '';
    if (!/^https?:\/\/[^\s]+$/i.test(url) || url.length > 2048) url = favoriteBotProgramUrl_(program);
    // Bound a single line before escaping. Never split an HTML entity, link or surrogate pair.
    var title = String(program.title || 'Без названия');
    if (title.length > 512) title = title.slice(0, 512).replace(/[\uD800-\uDBFF]$/, '') + '…';
    var link = favoriteBotLink_(title, url);
    if (link.length > 3500) link = favoriteBotLink_(title, favoriteBotProgramUrl_(program));
    var line = '\n• ' + link;
    var section = '\n\n<b>' + favoriteBotDeadline_(entry, today) + '</b>';
    // Leave room for the login confirmation prepended to the first reply.
    if (page.text.length + (entry.left == previous ? 0 : section.length) + line.length > 3800) {
      page = { text: header, entries: [] };
      pages.push(page);
    }
    if (!page.entries.length || entry.left != previous) page.text += section;
    page.text += line;
    page.entries.push(entry);
    previous = entry.left;
  });
  return pages;
}

function favoriteBotFavoritesResult_(chatId) {
  var ids = favoriteIdsForSession_(chatId);
  var catalog = favoriteCatalog_();
  var byId = {};
  catalog.forEach(function (program) { byId[String(program.id)] = program; });
  var today = favoriteToday_(favoriteNow_());
  var entries = [];
  ids.forEach(function (id) {
    if (byId[id]) entries.push(favoriteBotEntry_(byId[id], today));
  });
  var pages = favoriteBotPages_(entries, today, false);
  return {
    ok: true,
    handled: true,
    reply: pages[0].text,
    moreReplies: pages.slice(1).map(function (page) { return page.text; }),
    parse_mode: 'HTML'
  };
}

function favoriteCatalog_() {
  if (typeof apiCatalog_ != 'function') throw new Error('Не найден apiCatalog_ для напоминаний.');
  var catalog = apiCatalog_();
  if (!Array.isArray(catalog)) throw new Error('Каталог программ имеет неверный формат.');
  return catalog;
}

function favoriteRecipients_(sheet, now) {
  var recipients = Object.create(null);
  favoriteRows_(sheet, FAVORITE_SESSION_HEADERS_.length).forEach(function (row, index) {
    var chatId = String(row[4] || '');
    if (!chatId || row[5] != 'active') return;
    var expires = new Date(row[7]);
    var remaining = expires - now;
    if (!(remaining > 0)) return;
    if (!recipients[chatId]) recipients[chatId] = { warnings: {}, entries: {} };
    if (remaining > 7 * 86400000) return;

    // Expiry is an instant, not a calendar deadline. A renewed session has a new key.
    var key = favoriteIso_(expires);
    var warnings = recipients[chatId].warnings;
    var column = remaining <= 86400000 ? 12 : 11;
    if (!warnings[key]) warnings[key] = { expires: expires, column: column, rows: [], sent: false };
    if (new Date(row[column - 1]).getTime() == expires.getTime()) warnings[key].sent = true;
    else warnings[key].rows.push(index + 2);
  });
  return recipients;
}

function favoriteQueueDeadlines_(sheet, catalog, recipients, today) {
  var byId = {};
  catalog.forEach(function (program) {
    if (program && favoriteValidId_(String(program.id))) byId[program.id] = favoriteBotEntry_(program, today);
  });
  var rows = favoriteRows_(sheet, FAVORITE_HEADERS_.length);
  var changed = false;
  rows.forEach(function (row, index) {
    var entry = byId[String(row[1])];
    if (!entry || !entry.date) return;
    var previous = row[6];
    if (previous instanceof Date) {
      previous = Utilities.formatDate(previous, sheet.getParent().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
    }
    var deadline = entry.program.deadline;
    var recipient = recipients[String(row[0])];
    [7, 3, 1].forEach(function (threshold, i) {
      // Old sheets have receipts but no deadline. Keep plausible receipts on first migration.
      if (previous != deadline && (previous || entry.left > threshold)) row[3 + i] = '';
      if (!recipient || entry.left < 0 || entry.left > threshold || row[3 + i]) return;
      var id = entry.program.id;
      if (!recipient.entries[id]) {
        recipient.entries[id] = { program: entry.program, date: entry.date, left: entry.left, receipts: [] };
      }
      recipient.entries[id].receipts.push({ row: index + 2, column: 4 + i });
    });
    if (previous != deadline) {
      row[6] = deadline;
      changed = true;
    }
  });
  // Persist postponements even when the new deadline is months away or the chat is inactive.
  if (changed) sheet.getRange(2, 4, rows.length, 4).setValues(rows.map(function (row) { return row.slice(3, 7); }));
}

function favoriteDeliver_(chatId, text) {
  try {
    tg('sendMessage', { chat_id: chatId, text: text, parse_mode: 'HTML', disable_web_page_preview: true });
    return true;
  } catch (err) {
    // Do not log addresses, tokens or Telegram response bodies.
    Logger.log('Не удалось отправить напоминание в Telegram. Код: ' + (err.telegramCode || 'нет'));
    return false;
  }
}

function favoriteNotify_(chatId, recipient, sessions, favorites, today, timestamp, result) {
  var keys = Object.keys(recipient.warnings);
  for (var i = 0; i < keys.length; i++) {
    var expiry = keys[i];
    var warning = recipient.warnings[expiry];
    if (!warning.sent) {
      var text = 'До окончания синхронизации избранного ML Schools осталось не больше ' +
        (warning.column == 12 ? 'суток' : '7 дней') + ' (' +
        Utilities.formatDate(warning.expires, 'Europe/Moscow', 'dd.MM.yyyy HH:mm') + ' МСК).\n\n' +
        'На устройстве, где истекает сессия, откройте ' + favoriteBotLink_('сайт', favoriteBotSiteUrl_()) +
        ', в окне синхронизации нажмите «Продлить на 30 дней через Telegram» и введите на сайте код из чата с ботом.';
      if (!favoriteDeliver_(chatId, text)) return false;
      result.warned++;
    }
    warning.rows.forEach(function (row) { sessions.getRange(row, warning.column).setValue(expiry); });
  }

  var entries = Object.values(recipient.entries);
  if (!entries.length) return true;
  var pages = favoriteBotPages_(entries, today, true);
  for (var p = 0; p < pages.length; p++) {
    var page = pages[p];
    if (!favoriteDeliver_(chatId, page.text)) return false;
    page.entries.forEach(function (entry) {
      entry.receipts.forEach(function (receipt) {
        favorites.getRange(receipt.row, receipt.column).setValue(timestamp);
        result.sent++;
      });
    });
  }
  return true;
}

function sendFavoriteAlerts() {
  favoriteRequireEnabled_();
  if (typeof tg != 'function') throw new Error('Не найден Telegram helper tg().');
  var result = { ok: true, sent: 0, warned: 0, failed: 0 };
  var catalog;
  try {
    catalog = favoriteCatalog_();
  } catch (err) {
    Logger.log('Каталог недоступен. Проверяем только сроки действия сессий.');
    result.ok = false;
  }

  // Read row numbers and receipts under the same lock as deletion, renewal and other runs.
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sessions = favoriteSheet_('Sessions');
    var favorites = favoriteSheet_('Favorites');
    favoriteEnsureHeaders_(sessions, FAVORITE_SESSION_HEADERS_);
    favoriteEnsureHeaders_(favorites, FAVORITE_HEADERS_);
    var now = favoriteNow_();
    var today = favoriteToday_(now);
    var recipients = favoriteRecipients_(sessions, now);
    if (catalog) favoriteQueueDeadlines_(favorites, catalog, recipients, today);
    var timestamp = favoriteIso_(now);
    Object.keys(recipients).forEach(function (chatId) {
      if (!favoriteNotify_(chatId, recipients[chatId], sessions, favorites, today, timestamp, result)) {
        result.failed++;
        result.ok = false;
      }
    });
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}
