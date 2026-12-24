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
  if (lastRow < 2 || !lastColumn) return [];
  var map = headerMap(sheet);
  var rows = sheet.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues();
  return rows.map(function (values, index) {
    var row = dataFromValues_(map, values);
    var status = String(row['Статус'] || '').trim();
    var access = String(row[ACCESS_FIELD] || '').trim();
    if (['Новая', 'Опубликована', 'Только сайт'].indexOf(status) == -1 || access == 'Недоступна') return null;
    var title = String(row['Название школы'] || '').trim();
    var url = String(row['Ссылка на официальную страницу'] || '').trim();
    if (!title || !/^https?:\/\/[^\s]+$/i.test(url)) return null;
    var deadline = String(row['Дедлайн подачи'] || '').trim();
    var audience = String(row['Кого берут'] || '').trim();
    return {
      id: apiIdentifier_(url, title), title: title, url: url, deadline: apiDate_(deadline),
      dates_place: String(row['Даты проведения, место'] || '').trim(), format: String(row['Формат'] || '').trim(),
      audience: audience, cost: String(row['Стоимость'] || '').trim(),
      levels: apiLevels_(audience), mode: apiMode_(row['Формат'], row['Даты проведения, место']),
      unconfirmed: access != 'Доступна', post_url: String(row['Ссылка на пост'] || '').trim() || undefined
    };
  }).filter(function (value) { return value; });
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

function apiIdentifier_(url, title) {
  var normalizedTitle = title.toLowerCase().trim().split(/\s+/).join(' ');
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, url.replace(/\/$/, '') + '\n' + normalizedTitle);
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
