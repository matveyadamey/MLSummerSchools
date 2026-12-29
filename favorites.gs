/* Telegram-backed favorites. Keep this file independent from the public/admin API. */

var FAVORITE_ID_RE_ = /^[0-9a-f]{16}$/;
var FAVORITE_LOGIN_TTL_MS_ = 10 * 60 * 1000;
var FAVORITE_SESSION_TTL_MS_ = 30 * 24 * 60 * 60 * 1000;
var FAVORITE_HEADERS_ = ['ChatId', 'ProgramId', 'AddedAt', 'Alert7', 'Alert3', 'Alert1'];
var FAVORITE_SESSION_HEADERS_ = [
  'Type', 'LoginId', 'CodeHash', 'SessionHash', 'ChatId', 'Status',
  'LoginExpiresAt', 'SessionExpiresAt', 'CreatedAt', 'UpdatedAt'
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

function favoriteCleanIds_(ids, allowed, strict) {
  if (!Array.isArray(ids)) throw new Error('ids должен быть массивом.');
  if (ids.length > 200) throw new Error('Слишком много программ в избранном.');
  var seen = {};
  ids.forEach(function (id) {
    if (!favoriteValidId_(id)) throw new Error('Некорректный ID программы.');
    if (allowed && !allowed[id]) {
      if (strict) throw new Error('Программа больше не найдена в каталоге.');
      return;
    }
    seen[id] = true;
  });
  return Object.keys(seen).sort();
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
      created_at: row[8]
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
    return { ok: true, status: 'linked', session: token, expires_at: favoriteIso_(sessionExpires), renewal: true };
  } finally {
    lock.releaseLock();
  }
}

function favoriteCleanupSessions_(sheet, now) {
  var last = sheet.getLastRow();
  if (last < 2) return;
  var rows = sheet.getRange(2, 1, last - 1, FAVORITE_SESSION_HEADERS_.length).getValues();
  for (var i = rows.length - 1; i >= 0; i--) {
    var row = rows[i];
    var sessionExpires = new Date(String(row[7] || ''));
    var status = String(row[5] || '');
    var staleSession = (status == 'revoked' || status == 'active') &&
      isFinite(sessionExpires.getTime()) && sessionExpires.getTime() <= now.getTime();
    if (staleSession) sheet.deleteRow(i + 2);
  }
  if (sheet.getLastRow() > 1001) {
    var excess = sheet.getLastRow() - 1001;
    sheet.deleteRows(2, excess);
  }
}

function favoriteIdsForSession_(chatId) {
  var sheet = favoriteSheet_('Favorites');
  var rows = favoriteRows_(sheet, FAVORITE_HEADERS_.length);
  var seen = {};
  rows.forEach(function (row) {
    if (String(row[0]) == String(chatId) && favoriteValidId_(String(row[1]))) seen[String(row[1])] = true;
  });
  return Object.keys(seen).sort();
}

function favoriteUpdateIds_(session, ids, mode) {
  var clean = favoriteCleanIds_(ids, favoriteCatalogIds_(), mode == 'add');
  var sheet = favoriteSheet_('Favorites');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var rows = favoriteRows_(sheet, FAVORITE_HEADERS_.length);
    var existing = {};
    var rowById = {};
    rows.forEach(function (row, index) {
      if (String(row[0]) != session.chat_id || !favoriteValidId_(String(row[1]))) return;
      var id = String(row[1]);
      existing[id] = true;
      rowById[id] = index + 2;
    });
    if (mode == 'sync') {
      var total = Object.keys(existing).length;
      clean.forEach(function (id) {
        if (!existing[id] && total < 200) {
          sheet.appendRow([session.chat_id, id, favoriteIso_(favoriteNow_()), '', '', '']);
          total++;
        }
      });
    } else if (mode == 'add') {
      if (!existing[clean[0]]) {
        if (Object.keys(existing).length >= 200) throw new Error('В избранном не больше 200 программ.');
        sheet.appendRow([session.chat_id, clean[0], favoriteIso_(favoriteNow_()), '', '', '']);
      }
    } else if (mode == 'remove') {
      if (rowById[clean[0]]) sheet.deleteRow(rowById[clean[0]]);
    }
    SpreadsheetApp.flush();
    return { ok: true, ids: favoriteIdsForSession_(session.chat_id) };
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
  var session = favoriteSession_(token);
  if (action == 'favorite_session_status') {
    return session ? { ok: true, status: 'active', expires_at: session.expires_at, renewal: true }
      : { ok: true, status: 'expired', renewal: false };
  }
  if (!session) return favoriteInvalidSession_();
  if (action == 'favorite_sync') return favoriteUpdateIds_(session, body.ids, 'sync');
  if (action == 'favorite_add' || action == 'favorite_remove') {
    return favoriteUpdateIds_(session, [body.program_id], action == 'favorite_add' ? 'add' : 'remove');
  }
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

function favoriteBotDeadline_(entry, now) {
  var date = entry.date;
  if (!date) return 'Срок не указан';
  var day = date.getUTCDate() + ' ' + MONTHS[date.getUTCMonth()];
  if (date.getUTCFullYear() != now.getUTCFullYear()) day += ' ' + date.getUTCFullYear();
  var left = entry.left;
  if (left < 0) return 'Срок прошёл · ' + day;
  if (left == 0) return 'Сегодня · ' + day;
  if (left == 1) return 'Завтра · ' + day;
  if (left <= 7) return 'Через ' + left + ' ' + daysWord(left) + ' · ' + day;
  return day;
}

function favoriteBotList_(entries, now, alerts) {
  var text = alerts ? '<b>Дедлайны избранных школ</b>' : '<b>Избранное</b> · ' + entries.length;
  if (!entries.length) return text + '\n\nПока здесь ничего нет.';
  entries.sort(function (a, b) {
    if ((a.left < 0) != (b.left < 0)) return a.left < 0 ? 1 : -1;
    return a.left - b.left;
  });
  var previous;
  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i];
    var program = entry.program;
    var url = alerts ? String(program.url || '').trim() : '';
    if (!/^https?:\/\/[^\s]+$/i.test(url)) url = favoriteBotProgramUrl_(program);
    var section = entry.left == previous ? '' : '\n\n<b>' + favoriteBotDeadline_(entry, now) + '</b>';
    var line = '\n• ' + favoriteBotLink_(program.title || 'Без названия', url);
    if (!alerts && text.length + section.length + line.length > 3800) {
      return text + '\n\n<i>Список сокращён: откройте сайт для полного списка.</i>';
    }
    text += section + line;
    previous = entry.left;
  }
  return text;
}

function favoriteBotFavoritesResult_(chatId) {
  var ids = favoriteIdsForSession_(chatId);
  var catalog = favoriteCatalog_();
  var byId = {};
  catalog.forEach(function (program) { byId[String(program.id)] = program; });
  var now = favoriteNow_();
  var entries = [];
  ids.forEach(function (id) {
    var program = byId[id];
    if (!program) return;
    var date = favoriteDateOnly_(program.deadline);
    entries.push({ program: program, date: date, left: date ? favoriteDaysLeft_(date, now) : Infinity });
  });
  return {
    ok: true,
    handled: true,
    reply: favoriteBotList_(entries, now, false),
    parse_mode: 'HTML'
  };
}

function favoriteCatalog_() {
  if (typeof apiCatalog_ != 'function') throw new Error('Не найден apiCatalog_ для напоминаний.');
  var catalog = apiCatalog_();
  if (!Array.isArray(catalog)) throw new Error('Каталог программ имеет неверный формат.');
  return catalog;
}

function favoriteDateOnly_(value) {
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  var date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return isFinite(date.getTime()) ? date : null;
}

function favoriteDaysLeft_(date, now) {
  var today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return Math.round((date.getTime() - today.getTime()) / 86400000);
}

function favoriteAlertColumn_(threshold) {
  return threshold == 7 ? 4 : threshold == 3 ? 5 : 6;
}

function sendFavoriteAlerts() {
  favoriteRequireEnabled_();
  var catalog = favoriteCatalog_();
  var byId = {};
  catalog.forEach(function (program) {
    if (program && favoriteValidId_(String(program.id))) byId[String(program.id)] = program;
  });
  var favoritesSheet = favoriteSheet_('Favorites');
  var sessionsSheet = favoriteSheet_('Sessions');
  var favoriteRows = favoriteRows_(favoritesSheet, FAVORITE_HEADERS_.length);
  var sessionRows = favoriteRows_(sessionsSheet, FAVORITE_SESSION_HEADERS_.length);
  var sessions = {};
  var now = favoriteNow_();
  sessionRows.forEach(function (row, index) {
    var expires = new Date(String(row[7] || ''));
    if (String(row[5]) == 'active' && String(row[4]) &&
        isFinite(expires.getTime()) && expires.getTime() > now.getTime()) {
      sessions[String(row[4])] = { chat_id: String(row[4]), row: index + 2 };
    }
  });
  var pending = {};
  favoriteRows.forEach(function (row, index) {
    var session = sessions[String(row[0])];
    var program = byId[String(row[1])];
    if (!session || !program) return;
    var deadline = favoriteDateOnly_(program.deadline);
    if (!deadline) return;
    var left = favoriteDaysLeft_(deadline, now);
    [7, 3, 1].forEach(function (threshold) {
      var column = favoriteAlertColumn_(threshold);
      if (left < 0 || left > threshold || row[column - 1]) return;
      if (!pending[session.chat_id]) pending[session.chat_id] = [];
      pending[session.chat_id].push({ row: index + 2, column: column, program: program, date: deadline, left: left });
    });
  });
  var chatIds = Object.keys(pending);
  if (!chatIds.length) return { ok: true, sent: 0 };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sent = 0;
    chatIds.forEach(function (chatId) {
      var notices = pending[chatId];
      var displayed = {};
      var entries = notices.filter(function (notice) {
        var id = notice.program.id;
        if (displayed[id]) return false;
        displayed[id] = true;
        return true;
      });
      var text = favoriteBotList_(entries, now, true);
      if (typeof tg != 'function') throw new Error('Не найден Telegram helper tg().');
      tg('sendMessage', { chat_id: chatId, text: text, parse_mode: 'HTML', disable_web_page_preview: true });
      notices.forEach(function (notice) {
        favoritesSheet.getRange(notice.row, notice.column).setValue(favoriteIso_(now));
      });
      sent += notices.length;
    });
    SpreadsheetApp.flush();
    return { ok: true, sent: sent };
  } finally {
    lock.releaseLock();
  }
}
