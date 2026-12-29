var API_EDITABLE_FIELDS = [
  'Название школы',
  'Ссылка на официальную страницу',
  'Дедлайн подачи',
  'Даты проведения, место',
  'Формат',
  'Кого берут',
  'Стоимость',
  'Стоимость: подробности',
  'Тематика',
  'Что нужно для заявки, комментарий',
  'Виза',
  'Источник информации о визе (URL)',
  'Теги (через пробел, например #рф #ML #зима)',
  'Рекомендательное письмо',
  'Стипендия и поддержка',
  'Город, страна',
  'Коротко о сути (1-2 предложения)',
  'Черновик поста',
  'Заметки модератора',
  'Обложка: название',
  'Обложка: подпись',
  'Обложка: дедлайн',
  'Обложка: теги'
];

function enableApi() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_TOKEN')) props.setProperty('API_TOKEN', Utilities.getUuid());
  Logger.log('API включён. Токен: ' + props.getProperty('API_TOKEN'));
  Logger.log('Публичный каталог: ' + ScriptApp.getService().getUrl() + '?action=catalog');
  Logger.log('Редактор: ' + ScriptApp.getService().getUrl() + '?page=admin');
}

function disableApi() {
  PropertiesService.getScriptProperties().deleteProperty('API_TOKEN');
  Logger.log('API редактирования выключен. Публичный каталог остаётся доступен.');
}

function apiGet_(e) {
  var action = String((e && e.parameter && e.parameter.action) || 'health');
  if (action == 'health') return apiJson_({ ok: true, service: 'ml-schools-api' });
  if (action == 'catalog') {
    try {
      return apiJson_({ ok: true, generated_at: new Date().toISOString(), programs: apiCatalog_() });
    } catch (err) {
      return apiJson_({ ok: false, error: err.message });
    }
  }
  if (action == 'favorite_auth_start' || action == 'favorite_auth_status') {
    try {
      return apiJson_(favoriteApiGet_(action, e));
    } catch (err) {
      return apiJson_({ ok: false, error: err.message });
    }
  }
  return apiJson_({ ok: false, error: 'Неизвестный action.' });
}

function apiCatalog_() {
  var source = prop('PUBLIC_CATALOG_URL');
  if (source) {
    var response = UrlFetchApp.fetch(source, { muteHttpExceptions: true, followRedirects: true });
    if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
      var payload = JSON.parse(response.getContentText());
      if (payload && Array.isArray(payload.programs)) return payload.programs;
    }
  }

  var sheet = mainSheet();
  var lastRow = sheet.getLastRow();
  var lastColumn = sheet.getLastColumn();
  var map = headerMap(sheet);
  var rows = lastRow < 2 ? [] : sheet.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues();
  var programs = new Map(), byContent = new Map(), known = new Set();
  rows.forEach(function (values, index) {
    var row = dataFromValues_(map, values);
    var url = String(row['Ссылка на официальную страницу'] || '').trim();
    var site = url.replace(/\/+$/, '');
    known.add(site);
    var status = String(row['Статус'] || '').trim();
    var access = String(row[ACCESS_FIELD] || '').trim();
    if (['Новая', 'Опубликована', 'Только сайт'].indexOf(status) == -1 || access == 'Недоступна') return;
    var title = String(row['Название школы'] || '').trim();
    if (!title || !apiPublicUrl_(url)) return;
    var content = site + '\n' + title.toLowerCase().split(/\s+/).join(' ');
    if (!byContent.has(content)) byContent.set(content, apiIdentifier_(row, content, index + 2));
    var id = byContent.get(content);
    var post = String(row['Ссылка на пост'] || '').trim();
    if (status != 'Опубликована' || !/^https:\/\/t\.me\/ml_summer_schools\/\d+\/?$/.test(post)) post = '';
    if (!post && programs.has(id) && programs.get(id).post_url) return;
    var deadline = String(row['Дедлайн подачи'] || '').trim();
    var audience = String(row['Кого берут'] || '').trim();
    programs.set(id, {
      id: id, title: title, url: url, deadline: apiDate_(deadline),
      dates_place: String(row['Даты проведения, место'] || '').trim(), format: String(row['Формат'] || '').trim(),
      audience: audience, cost: String(row['Стоимость'] || '').trim(),
      levels: apiLevels_(audience), mode: apiMode_(row['Формат'], row['Даты проведения, место']),
      unconfirmed: access != 'Доступна', post_url: post || undefined
    });
  });
  var watch = sheet.getParent().getSheetById(1939455404);
  if (watch && watch.getLastRow() > 1) {
    var watchMap = headerMap(watch);
    watch.getRange(2, 1, watch.getLastRow() - 1, watch.getLastColumn()).getDisplayValues().forEach(function (values) {
      var row = dataFromValues_(watchMap, values);
      var title = String(row['Программа / источник'] || '').trim();
      var url = String(row['Сайт'] || '').trim();
      var site = url.replace(/\/+$/, '');
      if (row['Статус'] != 'Ждём анонс' || !title || known.has(site) || !apiPublicUrl_(url) ||
          /^https?:\/\/(?:t\.me|github\.com)(?=[:/?#]|$)/i.test(url)) return;
      known.add(site);
      var id = apiIdentifier_(row, site + '\n' + title.toLowerCase().split(/\s+/).join(' '));
      if (!programs.has(id)) programs.set(id, { id: id, title: title, url: url, waiting: true, announcement: true });
    });
  }
  return Array.from(programs.values());
}

function apiAdminList(token) {
  apiRequireToken_(token);
  var sheet = mainSheet();
  var lastRow = sheet.getLastRow();
  var lastColumn = sheet.getLastColumn();
  if (lastRow < 2 || !lastColumn) return [];
  var map = headerMap(sheet);
  var rows = sheet.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues();
  return rows.map(function (values, index) {
    var row = dataFromValues_(map, values);
    var fields = {};
    API_EDITABLE_FIELDS.forEach(function (name) { fields[name] = String(row[name] || '').trim(); });
    return {
      row: index + 2,
      title: String(row['Название школы'] || '').trim(),
      url: String(row['Ссылка на официальную страницу'] || '').trim(),
      status: String(row['Статус'] || '').trim(),
      deadline: String(row['Дедлайн подачи'] || '').trim(),
      access: String(row[ACCESS_FIELD] || '').trim(),
      fields: fields
    };
  }).filter(function (item) { return item.title; });
}

function apiAdminUpdate(token, rowNumber, values) {
  apiRequireToken_(token);
  var row = Number(rowNumber);
  if (!Number.isInteger(row) || row < 2) throw new Error('Некорректный номер строки.');
  if (!values || typeof values != 'object') throw new Error('Нет данных для изменения.');
  var sheet = mainSheet();
  if (row > sheet.getLastRow()) throw new Error('Строка не найдена.');
  var current = rowData(sheet, row);
  if (!current['Название школы']) throw new Error('Пустая строка.');
  var clean = {};
  Object.keys(values).forEach(function (name) {
    if (API_EDITABLE_FIELDS.indexOf(name) == -1) throw new Error('Поле нельзя менять через сайт: ' + name);
    var value = values[name];
    if (value === null || value === undefined) value = '';
    if (typeof value != 'string') value = String(value);
    if (name == 'Ссылка на официальную страницу' && value && !/^https?:\/\/[^\s]+$/i.test(value)) {
      throw new Error('Ссылка на официальную страницу должна начинаться с http:// или https://.');
    }
    clean[name] = value.trim();
  });
  if (!Object.keys(clean).length) throw new Error('Нет разрешённых полей для изменения.');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    put(sheet, row, clean);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, row: row, updated: Object.keys(clean) };
}

function apiPost_(e) {
  try {
    var body = e && e.postData && e.postData.contents ? JSON.parse(e.postData.contents) : {};
    var action = String((e && e.parameter && e.parameter.action) || body.action || '');
    var token = String((e && e.parameter && e.parameter.token) || body.token || '');
    if (/^favorite_/.test(action)) return apiJson_(favoriteApiPost_(action, body));
    if (action == 'list') return apiJson_({ ok: true, rows: apiAdminList(token) });
    if (action == 'edit') return apiJson_(apiAdminUpdate(token, body.row || e.parameter.row, body.values || {}));
    return apiJson_({ ok: false, error: 'Неизвестный action.' });
  } catch (err) {
    return apiJson_({ ok: false, error: err.message });
  }
}

function apiRequireToken_(token) {
  var expected = prop('API_TOKEN');
  if (!expected || token !== expected) throw new Error('Неверный токен API.');
}

function apiJson_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function apiPublicUrl_(url) {
  return /^https?:\/\/[^/?#@\s]+(?:[/?#]\S*)?$/i.test(url) && url.indexOf('/spreadsheets/') == -1;
}

function apiIdentifier_(row, content, number) {
  // Before the owner migration the sheet has no ID column. After it, only new
  // form responses use the append-only source row, never the sorted watch tab.
  if ('ID программы' in row) {
    var stored = String(row['ID программы'] || '').trim();
    if (stored) {
      if (!/^id:[0-9a-f]{16}$/.test(stored)) throw new Error('Повреждён ID программы');
      return stored.slice(3);
    }
    if (!number) throw new Error('В наблюдении нет ID программы. Синхронизируйте список.');
    content = '1179655649:' + number;
  }
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, content, Utilities.Charset.UTF_8);
  return bytes.map(function (byte) { return (byte < 0 ? byte + 256 : byte).toString(16).padStart(2, '0'); }).join('').slice(0, 16);
}

function apiDate_(value) {
  if (!value) return null;
  var match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) return match[1] + '-' + ('0' + match[2]).slice(-2) + '-' + ('0' + match[3]).slice(-2);
  match = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  return match ? match[3] + '-' + ('0' + match[2]).slice(-2) + '-' + ('0' + match[1]).slice(-2) : null;
}

function apiLevels_(audience) {
  var text = String(audience || '').toLowerCase();
  var levels = [];
  if (/бакалав|студент/.test(text)) levels.push('b');
  if (/магистр/.test(text)) levels.push('m');
  if (/аспирант|phd|докторант/.test(text)) levels.push('p');
  return levels;
}

function apiMode_(format, place) {
  var text = (String(format || '') + ' ' + String(place || '')).toLowerCase();
  if (/гибрид|оба|очно.*онлайн|онлайн.*очно/.test(text)) return 'Гибрид';
  if (/онлайн|удалён|удален|дистанц/.test(text)) return 'Онлайн';
  if (/очно|офлайн|кампус/.test(text)) return 'Очно';
  return '';
}

function apiRequest_(e) {
  var action = String((e && e.parameter && e.parameter.action) || '');
  return !!(e && e.parameter && (e.parameter.api == '1' || /^favorite_/.test(action)));
}
