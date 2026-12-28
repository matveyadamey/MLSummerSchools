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

function favoriteSession_(token) {
  if (!token || typeof token != 'string') return null;
  var hash = favoriteHash_(token);
  var sheet = favoriteSheet_('Sessions');
  var rows = favoriteRows_(sheet, FAVORITE_SESSION_HEADERS_.length);
  var now = favoriteNow_();
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (String(row[3]) != hash) continue;
    var status = String(row[5] || '');
    var expires = new Date(String(row[7] || ''));
    if (status != 'active' || !isFinite(expires.getTime()) || expires.getTime() <= now.getTime()) {
      return null;
    }
    return {
      row: i + 2,
      hash: hash,
      chat_id: String(row[4] || ''),
      expires_at: String(row[7]),
      login_id: String(row[1] || '')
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
  var updates = ['message'];
  if (favoriteProperty_('FAVORITES_ENABLED') == '1') updates.push('callback_query');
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
  var code = String(10000000 + (parseInt(favoriteHash_(Utilities.getUuid()).slice(0, 8), 16) % 90000000));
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
    return { ok: true, status: 'linked', session: token, expires_at: favoriteIso_(sessionExpires) };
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

function favoriteApiPost_(action, body) {
  action = String(action || '');
  body = body && typeof body == 'object' ? body : {};
  if (action == 'favorite_logout') {
    var logoutSession = favoriteSession_(String(body.session || ''));
    if (!logoutSession) throw new Error('Сессия недействительна или истекла.');
    var logoutSheet = favoriteSheet_('Sessions');
    var logoutLock = LockService.getScriptLock();
    logoutLock.waitLock(30000);
    try {
      logoutSheet.getRange(logoutSession.row, 6).setValue('revoked');
      logoutSheet.getRange(logoutSession.row, 10).setValue(favoriteIso_(favoriteNow_()));
      SpreadsheetApp.flush();
    } finally {
      logoutLock.releaseLock();
    }
    return { ok: true };
  }
  var session = favoriteSession_(String(body.session || ''));
  if (!session) throw new Error('Сессия недействительна или истекла.');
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
  if (command == 'start' && (/^login_[0-9]{8}$/i.test(argument) || /^[0-9]{8}$/.test(argument))) {
    var code = /^login_/i.test(argument) ? argument.slice('login_'.length) : argument;
    var linked = favoriteLinkLoginCode_(code, message.chat.id);
    return {
      ok: true,
      handled: true,
      linked: linked.linked,
      reply: linked.reply,
      keyboard: linked.linked ? favoriteBotMenuKeyboard_() : null
    };
  }

  if (command == 'start' || command == 'help') {
    var session = favoriteBotSession_(message.chat.id);
    if (session) return favoriteBotMenuResult_();
    return {
      ok: true,
      handled: true,
      reply: 'Привет! Подключите Telegram на сайте, чтобы управлять избранным. ' +
        'После подключения доступны команды /favorites и /search.'
    };
  }

  if (command == 'login') {
    if (!/^[0-9]{8}$/.test(argument)) {
      return { ok: true, handled: true, reply: 'Используйте кнопку «Подключить Telegram» на сайте.' };
    }
    var linked = favoriteLinkLoginCode_(argument, message.chat.id);
    return {
      ok: true,
      handled: true,
      linked: linked.linked,
      reply: linked.reply,
      keyboard: linked.linked ? favoriteBotMenuKeyboard_() : null
    };
  }

  var result = favoriteBotCommand_(command, argument, message.chat.id);
  if (result) return result;
  return { ok: true, handled: false };
}

var FAVORITE_BOT_PAGE_SIZE_ = 5;
var FAVORITE_BOT_STATE_TTL_SECONDS_ = 900;
var FAVORITE_BOT_SITE_URL_ = 'https://matveyadamey.github.io/MLSummerSchools/';
var FAVORITE_BOT_FILTERS_ = [
  { key: 'kind', label: 'Тип' },
  { key: 'mode', label: 'Формат' },
  { key: 'countries', label: 'Страна' },
  { key: 'subjects', label: 'Тематика' },
  { key: 'funding', label: 'Финансирование' },
  { key: 'levels', label: 'Образование' }
];

function favoriteBotSiteUrl_() {
  var url = favoriteProperty_('FAVORITES_SITE_URL') ||
    favoriteProperty_('PUBLIC_SITE_URL') || FAVORITE_BOT_SITE_URL_;
  return String(url).replace(/\/+$/, '') + '/';
}

function favoriteBotProgramUrl_(program) {
  return favoriteBotSiteUrl_() + '#program/' + encodeURIComponent(String(program.id));
}

function favoriteBotStateKey_(chatId) {
  return 'favorite_bot_state_' + String(chatId);
}

function favoriteBotDefaultState_() {
  return { mode: 'favorites', query: '', filters: {}, page: 0 };
}

function favoriteBotLoadState_(chatId) {
  var raw = CacheService.getScriptCache().get(favoriteBotStateKey_(chatId));
  if (!raw) return favoriteBotDefaultState_();
  try {
    var state = JSON.parse(raw);
    if (!state || typeof state != 'object') return favoriteBotDefaultState_();
    if (!state.filters || typeof state.filters != 'object') state.filters = {};
    if (!state.mode) state.mode = 'favorites';
    if (!state.query) state.query = '';
    if (!Number.isInteger(state.page) || state.page < 0) state.page = 0;
    return state;
  } catch (err) {
    return favoriteBotDefaultState_();
  }
}

function favoriteBotSaveState_(chatId, state) {
  CacheService.getScriptCache().put(
    favoriteBotStateKey_(chatId), JSON.stringify(state), FAVORITE_BOT_STATE_TTL_SECONDS_
  );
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

function favoriteBotMenuKeyboard_() {
  return [
    [
      { text: '⭐ Избранное', callback_data: 'fav:list:0' },
      { text: '🔎 Найти', callback_data: 'fav:search' }
    ],
    [
      { text: '⚙ Фильтры', callback_data: 'fav:filters' },
      { text: '🌐 Сайт', url: favoriteBotSiteUrl_() }
    ]
  ];
}

function favoriteBotMenuResult_() {
  return {
    ok: true,
    handled: true,
    reply: 'ML Schools\n\nВыберите раздел:',
    keyboard: favoriteBotMenuKeyboard_()
  };
}

function favoriteBotFilter_(key) {
  for (var i = 0; i < FAVORITE_BOT_FILTERS_.length; i++) {
    if (FAVORITE_BOT_FILTERS_[i].key == key) return FAVORITE_BOT_FILTERS_[i];
  }
  return null;
}

function favoriteBotProgramValues_(program, field) {
  var value = program[field];
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map(function (item) { return String(item); }).filter(String);
  return String(value).trim() ? [String(value).trim()] : [];
}

function favoriteBotNormalize_(value) {
  return String(value || '').toLowerCase().replace(/ё/g, 'е');
}

function favoriteBotProgramText_(program) {
  return favoriteBotNormalize_([
    program.title, program.deadline, program.dates_place, program.format,
    program.audience, program.cost, program.mode, program.kind,
    favoriteBotProgramValues_(program, 'countries').join(' '),
    favoriteBotProgramValues_(program, 'subjects').join(' '),
    favoriteBotProgramValues_(program, 'funding').join(' '),
    favoriteBotProgramValues_(program, 'levels').join(' ')
  ].join(' '));
}

function favoriteBotMatches_(program, state) {
  var query = favoriteBotNormalize_(state.query).trim();
  if (query) {
    var text = favoriteBotProgramText_(program);
    var words = query.split(/\s+/);
    for (var i = 0; i < words.length; i++) {
      if (words[i] && text.indexOf(words[i]) == -1) return false;
    }
  }
  var filters = state.filters || {};
  var keys = Object.keys(filters);
  for (var j = 0; j < keys.length; j++) {
    var selected = String(filters[keys[j]] || '');
    if (!selected) continue;
    var values = favoriteBotProgramValues_(program, keys[j]);
    var found = values.some(function (value) {
      return favoriteBotNormalize_(value) == favoriteBotNormalize_(selected);
    });
    if (!found) return false;
  }
  return true;
}

function favoriteBotFilterOptions_(catalog, field) {
  var counts = {};
  catalog.forEach(function (program) {
    favoriteBotProgramValues_(program, field).forEach(function (value) {
      counts[value] = (counts[value] || 0) + 1;
    });
  });
  return Object.keys(counts).sort(function (a, b) {
    return counts[b] - counts[a] || a.localeCompare(b, 'ru');
  }).slice(0, 24);
}

function favoriteBotOptionsKey_(chatId) {
  return 'favorite_bot_options_' + String(chatId);
}

function favoriteBotSaveOptions_(chatId, field, values) {
  CacheService.getScriptCache().put(
    favoriteBotOptionsKey_(chatId),
    JSON.stringify({ field: field, values: values }),
    FAVORITE_BOT_STATE_TTL_SECONDS_
  );
}

function favoriteBotLoadOptions_(chatId) {
  var raw = CacheService.getScriptCache().get(favoriteBotOptionsKey_(chatId));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    return null;
  }
}

function favoriteBotFilterMenuResult_(chatId, state) {
  var catalog = favoriteCatalog_();
  var available = FAVORITE_BOT_FILTERS_.filter(function (filter) {
    return favoriteBotFilterOptions_(catalog, filter.key).length > 0;
  });
  var active = [];
  Object.keys(state.filters || {}).forEach(function (key) {
    var filter = favoriteBotFilter_(key);
    if (filter && state.filters[key]) active.push(filter.label + ': ' + state.filters[key]);
  });
  var text = available.length ? 'Выберите фильтр' : 'Для этого каталога фильтры пока недоступны.';
  if (active.length) text += '\n\nАктивно:\n' + active.join('\n');
  var keyboard = [];
  for (var i = 0; i < available.length; i += 2) {
    var row = [{ text: available[i].label, callback_data: 'fav:filter:' + available[i].key }];
    if (available[i + 1]) {
      row.push({ text: available[i + 1].label, callback_data: 'fav:filter:' + available[i + 1].key });
    }
    keyboard.push(row);
  }
  keyboard.push([{ text: '🧹 Сбросить фильтры', callback_data: 'fav:reset' }]);
  keyboard.push([{ text: '◀ К списку', callback_data: 'fav:render' }]);
  return { ok: true, handled: true, reply: text, keyboard: keyboard };
}

function favoriteBotFilterValuesResult_(chatId, state, field) {
  var catalog = favoriteCatalog_();
  var values = favoriteBotFilterOptions_(catalog, field);
  favoriteBotSaveOptions_(chatId, field, values);
  var filter = favoriteBotFilter_(field);
  var keyboard = [];
  for (var i = 0; i < values.length; i += 2) {
    var row = [{ text: values[i], callback_data: 'fav:value:' + i }];
    if (values[i + 1]) row.push({ text: values[i + 1], callback_data: 'fav:value:' + (i + 1) });
    keyboard.push(row);
  }
  keyboard.push([{ text: '◀ Все фильтры', callback_data: 'fav:filters' }]);
  return {
    ok: true,
    handled: true,
    reply: (filter ? filter.label : 'Фильтр') + ': ' +
      (values.length ? 'выберите значение' : 'данные недоступны'),
    keyboard: keyboard
  };
}

function favoriteBotButtonTitle_(program) {
  var title = String(program.title || 'программа').trim();
  return title.length > 28 ? title.slice(0, 25) + '…' : title;
}

function favoriteBotFormatProgram_(program, number) {
  var text = number + '. ' + String(program.title || 'Без названия');
  if (program.deadline) text += '\nДедлайн: ' + String(program.deadline);
  else if (program.waiting) text += '\nСрок: пока не объявлен';
  if (program.mode) text += '\nФормат: ' + String(program.mode);
  return text;
}

function favoriteBotRenderResults_(chatId, state) {
  var catalog = favoriteCatalog_();
  var ids = {};
  favoriteIdsForSession_(chatId).forEach(function (id) { ids[id] = true; });
  var items = catalog.filter(function (program) {
    return (state.mode != 'favorites' || ids[String(program.id)]) && favoriteBotMatches_(program, state);
  });
  var total = items.length;
  var pages = Math.max(1, Math.ceil(total / FAVORITE_BOT_PAGE_SIZE_));
  state.page = Math.min(state.page, pages - 1);
  favoriteBotSaveState_(chatId, state);
  var start = state.page * FAVORITE_BOT_PAGE_SIZE_;
  var pageItems = items.slice(start, start + FAVORITE_BOT_PAGE_SIZE_);
  var title = state.mode == 'favorites' ? '⭐ Избранное' : '🔎 Результаты поиска';
  var text = title + ': ' + total;
  if (state.query) text += '\nЗапрос: ' + state.query;
  Object.keys(state.filters || {}).forEach(function (key) {
    if (state.filters[key]) {
      var filter = favoriteBotFilter_(key);
      text += '\n' + (filter ? filter.label : key) + ': ' + state.filters[key];
    }
  });
  if (!pageItems.length) {
    text += state.mode == 'favorites'
      ? '\n\nПока пусто. Нажмите «🔎 Поиск», чтобы найти программу.'
      : '\n\nНичего не найдено. Попробуйте другой запрос или фильтр.';
  } else {
    text += '\n\n' + pageItems.map(function (program, index) {
      return favoriteBotFormatProgram_(program, start + index + 1);
    }).join('\n\n');
  }

  var keyboard = [];
  pageItems.forEach(function (program, index) {
    var id = String(program.id);
    var number = start + index + 1;
    keyboard.push([
      {
        text: number + ' · ' + favoriteBotButtonTitle_(program),
        url: favoriteBotProgramUrl_(program)
      },
      {
        text: state.mode == 'favorites' || ids[id] ? '🗑' : '➕',
        callback_data: (state.mode == 'favorites' || ids[id] ? 'fav:del:' : 'fav:add:') + id
      }
    ]);
  });
  var nav = [];
  if (state.page > 0) nav.push({ text: '◀', callback_data: 'fav:page:' + (state.page - 1) });
  if (pages > 1) nav.push({ text: (state.page + 1) + '/' + pages, callback_data: 'fav:noop' });
  if (state.page + 1 < pages) nav.push({ text: '▶', callback_data: 'fav:page:' + (state.page + 1) });
  if (nav.length) keyboard.push(nav);
  keyboard.push([
    { text: '🔎 Поиск', callback_data: 'fav:search' },
    { text: '⚙ Фильтры', callback_data: 'fav:filters' }
  ]);
  if (state.mode == 'favorites') {
    keyboard.push([{ text: '← Меню', callback_data: 'fav:menu' }]);
  } else {
    keyboard.push([
      { text: '⭐ Избранное', callback_data: 'fav:list:0' },
      { text: '← Меню', callback_data: 'fav:menu' }
    ]);
  }
  return { ok: true, handled: true, reply: text, keyboard: keyboard };
}

function favoriteBotSearchPromptResult_() {
  return {
    ok: true,
    handled: true,
    reply: '🔎 Поиск\n\nВведите команду:\n/search слово или несколько слов\n\nНапример: /search онлайн NLP',
    keyboard: [[{ text: '← Меню', callback_data: 'fav:menu' }]]
  };
}

function favoriteBotCommand_(command, argument, chatId) {
  if (['menu', 'favorites', 'list', 'saved', 'search', 'find', 'filter', 'filters', 'add', 'remove', 'delete'].indexOf(command) == -1) {
    return null;
  }
  var session = favoriteBotSession_(chatId);
  if (!session) {
    return {
      ok: true,
      handled: true,
      reply: 'Сначала подключите Telegram на сайте. После этого здесь появится управление избранным.'
    };
  }
  if (command == 'menu') return favoriteBotMenuResult_();
  if (command == 'favorites' || command == 'list' || command == 'saved') {
    var state = favoriteBotDefaultState_();
    state.mode = 'favorites';
    favoriteBotSaveState_(chatId, state);
    return favoriteBotRenderResults_(chatId, state);
  }
  if (command == 'search' || command == 'find') {
    if (!argument) return favoriteBotSearchPromptResult_();
    var searchState = favoriteBotDefaultState_();
    searchState.mode = 'search';
    searchState.query = argument;
    favoriteBotSaveState_(chatId, searchState);
    return favoriteBotRenderResults_(chatId, searchState);
  }
  if (command == 'filter' || command == 'filters') {
    return favoriteBotFilterMenuResult_(chatId, favoriteBotLoadState_(chatId));
  }

  var id = argument.replace(/^#/, '').trim();
  if (!favoriteValidId_(id)) {
    return { ok: true, handled: true, reply: 'Нужен ID программы из 16 символов.' };
  }
  var catalogIds = favoriteCatalogIds_();
  if (command == 'add' && !catalogIds[id]) {
    return { ok: true, handled: true, reply: 'Программа не найдена в каталоге.' };
  }
  favoriteUpdateIds_(session, [id], command == 'add' ? 'add' : 'remove');
  var updatedState = favoriteBotLoadState_(chatId);
  updatedState.mode = 'favorites';
  updatedState.page = 0;
  var rendered = favoriteBotRenderResults_(chatId, updatedState);
  rendered.reply = (command == 'add' ? 'Добавлено в избранное.' : 'Удалено из избранного.') + '\n\n' + rendered.reply;
  return rendered;
}

function favoriteBotAnswerCallback_(callbackId, text) {
  try {
    tg('answerCallbackQuery', { callback_query_id: callbackId, text: text || '' });
  } catch (err) {
    Logger.log('Ответ на кнопку избранного: ' + err.message);
  }
}

function favoriteBotEditMessage_(callback, result) {
  var payload = {
    chat_id: callback.message.chat.id,
    message_id: callback.message.message_id,
    text: result.reply,
    disable_web_page_preview: true
  };
  if (result.keyboard) payload.reply_markup = { inline_keyboard: result.keyboard };
  try {
    tg('editMessageText', payload);
  } catch (err) {
    if (String(err.message).indexOf('message is not modified') == -1) {
      Logger.log('Обновление сообщения избранного: ' + err.message);
      try {
        tg('sendMessage', {
          chat_id: callback.message.chat.id,
          text: result.reply,
          disable_web_page_preview: true,
          reply_markup: result.keyboard ? { inline_keyboard: result.keyboard } : undefined
        });
      } catch (sendErr) {
        Logger.log('Повторная отправка избранного: ' + sendErr.message);
      }
    }
  }
}

function favoriteHandleFavoriteCallback_(callback) {
  if (!callback || !callback.message || !callback.message.chat ||
      callback.message.chat.type != 'private') return false;
  var chatId = String(callback.message.chat.id);
  var data = String(callback.data || '');
  var session = favoriteBotSession_(chatId);
  if (!session) {
    favoriteBotAnswerCallback_(callback.id, 'Сессия истекла.');
    return true;
  }
  favoriteBotAnswerCallback_(callback.id, '');

  var state = favoriteBotLoadState_(chatId);
  var result;
  if (data == 'fav:menu') {
    result = favoriteBotMenuResult_();
  } else if (data == 'fav:search') {
    result = favoriteBotSearchPromptResult_();
  } else if (data == 'fav:filters') {
    result = favoriteBotFilterMenuResult_(chatId, state);
  } else if (data == 'fav:render' || data == 'fav:list:0') {
    if (data == 'fav:list:0') {
      state = favoriteBotDefaultState_();
      state.mode = 'favorites';
    }
    result = favoriteBotRenderResults_(chatId, state);
  } else if (data.indexOf('fav:list:') == 0) {
    state = favoriteBotDefaultState_();
    state.mode = 'favorites';
    state.page = Number(data.slice('fav:list:'.length)) || 0;
    result = favoriteBotRenderResults_(chatId, state);
  } else if (data.indexOf('fav:page:') == 0) {
    state.page = Math.max(0, Number(data.slice('fav:page:'.length)) || 0);
    result = favoriteBotRenderResults_(chatId, state);
  } else if (data.indexOf('fav:filter:') == 0) {
    var field = data.slice('fav:filter:'.length);
    if (!favoriteBotFilter_(field)) throw new Error('Неизвестный фильтр.');
    result = favoriteBotFilterValuesResult_(chatId, state, field);
  } else if (data.indexOf('fav:value:') == 0) {
    var option = favoriteBotLoadOptions_(chatId);
    var optionIndex = Number(data.slice('fav:value:'.length));
    if (!option || !Array.isArray(option.values) || !option.values[optionIndex]) {
      throw new Error('Фильтр устарел. Откройте его заново.');
    }
    state.filters[option.field] = option.values[optionIndex];
    state.page = 0;
    favoriteBotSaveState_(chatId, state);
    result = favoriteBotRenderResults_(chatId, state);
  } else if (data == 'fav:reset') {
    state.filters = {};
    state.page = 0;
    favoriteBotSaveState_(chatId, state);
    result = favoriteBotRenderResults_(chatId, state);
  } else if (/^fav:(add|del):[0-9a-f]{16}$/.test(data)) {
    var parts = data.split(':');
    favoriteUpdateIds_(session, [parts[2]], parts[1] == 'add' ? 'add' : 'remove');
    result = favoriteBotRenderResults_(chatId, state);
  } else if (data == 'fav:noop') {
    return true;
  } else {
    return false;
  }
  favoriteBotEditMessage_(callback, result);
  return true;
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
      pending[session.chat_id].push({ row: index + 2, column: column, threshold: threshold, program: program, left: left });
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
      var text = 'Напоминания о дедлайнах ML Schools:';
      var displayed = {};
      notices.forEach(function (notice) {
        var program = notice.program;
        var displayKey = String(program.id || program.title || notice.row);
        if (displayed[displayKey]) return;
        displayed[displayKey] = true;
        var left = notice.left == 0 ? 'сегодня' : 'через ' + notice.left + ' дн.';
        text += '\n\n' + String(program.title || program.id) + ' — ' + left + ' (' + String(program.deadline) + ')';
        if (program.url) text += '\n' + String(program.url);
      });
      if (typeof tg != 'function') throw new Error('Не найден Telegram helper tg().');
      tg('sendMessage', { chat_id: chatId, text: text, disable_web_page_preview: true });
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
