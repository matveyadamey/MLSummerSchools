var ACCESS_FIELD = 'Доступность для студентов РФ';

var EXTRA = [
  '№',
  'Статус',
  'Кто обработал',
  'Ссылка на пост',
  'Черновик поста',
  'Заметки модератора',
  'Сообщение админам',
  'Обложка: название',
  'Обложка: подпись',
  'Обложка: дедлайн',
  'Обложка: теги',
  ACCESS_FIELD,
  'Коротко о сути (1-2 предложения)',
  'Виза',
  'Источник информации о визе (URL)',
  'Теги (через пробел, например #рф #ML #зима)'
];

function getFormLink() {
  return prop('FORM_URL') || 'https://docs.google.com/forms/d/e/1FAIpQLSdT-uWJEb2RIPnlps-JyRD84CP8QmeAmvIP0Ko_oH4HUZYFVw/viewform';
}

var BLOCK = [
  '[виза]',
  '[источник визы]',
  '[зачем ехать]',
  '[теги]',
  '[дедлайн]',
  '[даты и место]',
  '[город, страна]',
  '[кого берут]',
  '[стоимость]',
  '[поддержка]',
  '[рекомендация]',
  '[отбор]'
];

var SOFT = ['[виза]', '[источник визы]', '[стоимость]', '[поддержка]', '[рекомендация]', '[отбор]'];
var GAP = 'На официальном сайте информации нет.';
var CLOSE_DAYS = 14;

// Only a confirmed open intake in Q can replace a missing date in D.
var OPEN_INTAKES = {
  'приём открыт, дедлайн не указан': 'Дедлайн не указан, рекомендуем подаваться как можно раньше.',
  'заявки рассматривают по мере поступления': 'Заявки рассматривают по мере поступления. Рекомендуем подаваться как можно раньше.',
  'приём круглый год': 'Заявки принимают круглый год.'
};

function openIntakeText_(value) {
  return Object.prototype.hasOwnProperty.call(OPEN_INTAKES, value) ? OPEN_INTAKES[value] : '';
}

function readyForModeration_(data) {
  var lines = cell(data, 'Черновик поста').match(/^[ \t]*Срок:.*$/gm) || [];
  if (lines.length > 1) return false;
  if (lines.length && openIntakeText_(lines[0].trim().slice(5).trim())) {
    return !cell(data, 'Дедлайн подачи').trim();
  }
  return !!asDate(data['Дедлайн подачи']);
}

var MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

function setup() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('FORM_ID')) {
    Logger.log('Уже настроено. Форма: ' + props.getProperty('FORM_URL'));
    Logger.log('Таблица: ' + props.getProperty('SHEET_URL'));
    return;
  }

  var form = FormApp.create('Предложка школ по ML и ИИ');
  form.setDescription('Нашел школу, которой нет в канале? Даты все равно сверим по официальному сайту.');
  form.setConfirmationMessage('Заявка ушла модераторам.');
  
  textQ(form, 'Название школы', true);
  var url = textQ(form, 'Ссылка на официальную страницу', true);
  url.setValidation(FormApp.createTextValidation()
    .setHelpText('Ссылка должна начинаться с http:// или https://')
    .requireTextMatchesPattern('https?://.+')
    .build());
  form.addDateItem().setTitle('Дедлайн подачи').setRequired(false);
  textQ(form, 'Даты проведения, место', false).setHelpText('Укажите даты проведения. Город и страну заполните отдельно.');
  form.addMultipleChoiceItem().setTitle('Формат').setChoiceValues(['очно', 'онлайн', 'оба']).setRequired(false);
  form.addCheckboxItem().setTitle('Кого берут').setChoiceValues(['школьники', 'бакалавры', 'магистры', 'аспиранты', 'все']).setRequired(false);
  form.addMultipleChoiceItem().setTitle('Стоимость').setChoiceValues(['бесплатно', 'платно', 'есть стипендия']).setRequired(false);
  textQ(form, 'Стоимость: подробности', false).setHelpText('Что платит участник: подача, участие, дорога, жильё и питание. Стипендию укажите отдельно.');
  form.addCheckboxItem().setTitle('Тематика').setChoiceValues(['ML', 'DL', 'NLP', 'CV', 'RL', 'теория', 'стажировка', 'другое']).setRequired(false);
  textQ(form, 'Коротко о сути (1-2 предложения)', true);
  textQ(form, 'Виза', false);
  textQ(form, 'Источник информации о визе (URL)', false);
  textQ(form, 'Теги (через пробел, например #рф #ML #зима)', false);
  form.addParagraphTextItem().setTitle('Что нужно для заявки, комментарий').setRequired(false);
  textQ(form, 'Telegram автора для уточнений', false);
  textQ(form, 'Рекомендательное письмо', false).setHelpText('Нужно ли письмо, сколько, кто и когда его отправляет?');
  textQ(form, 'Стипендия и поддержка', false).setHelpText('Сумма, период, что оплачивают или возмещают и кому. Если нет информации, оставьте поле пустым.');
  textQ(form, 'Город, страна', false).setHelpText('Например: Женева, Швейцария. Для дистанционной программы — онлайн.');

  var ss = SpreadsheetApp.create('Предложка школ по ML и ИИ');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  var sheet = waitForSheet(ss);
  if (sheet) ensureHeaders(sheet);

  dropTrigger('onFormSubmit');
  ScriptApp.newTrigger('onFormSubmit').forSpreadsheet(ss).onFormSubmit().create();

  props.setProperty('FORM_ID', form.getId());
  props.setProperty('FORM_URL', form.getPublishedUrl());
  props.setProperty('SHEET_ID', ss.getId());
  props.setProperty('SHEET_URL', ss.getUrl());
  Logger.log('Форма: ' + form.getPublishedUrl());
  Logger.log('Редактор формы: ' + form.getEditUrl());
  Logger.log('Таблица: ' + ss.getUrl());
  if (!sheet) Logger.log('Колонки формы еще не появились. Через минуту запусти setupColumns.');
  Logger.log('Дальше: TELEGRAM_BOT_TOKEN, сообщение в чат админов, findChatId, ADMIN_CHAT_ID, CHANNEL_ID, enableModeration.');
}

function setupColumns() {
  var ss = SpreadsheetApp.openById(need('SHEET_ID'));
  var sheet = responseSheet(ss);
  if (!sheet) throw new Error('Колонки "Название школы" еще нет. Открой таблицу и запусти снова.');
  ensureHeaders(sheet);
  Logger.log('Колонки добавлены.');
}

function findChatId() {
  if (prop('MODERATION') == '1') throw new Error('Для поиска чата сначала запусти disableModeration.');
  var updates = tg('getUpdates', { timeout: 0, allowed_updates: ['message', 'channel_post'] });
  if (!updates.length) {
    Logger.log('Сообщений нет. Напиши в чат админов и запусти снова.');
    return;
  }
  updates.forEach(function (u) {
    var msg = u.message || u.channel_post;
    if (!msg) return;
    var c = msg.chat;
    Logger.log(c.type + ' id=' + c.id + ' ' + (c.title || c.username || c.first_name || ''));
  });
}

function sendTestMessage() {
  tg('sendMessage', { chat_id: need('ADMIN_CHAT_ID'), text: 'Тест: бот видит этот чат.' });
  Logger.log('Сообщение ушло в чат админов.');
}

function webhookUrl_() {
  var url = prop('WEB_APP_URL') || ScriptApp.getService().getUrl();
  if (!url || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
    throw new Error('Разверни скрипт как веб-приложение и укажи URL с /exec в свойстве WEB_APP_URL.');
  }
  return url + '?secret=' + encodeURIComponent(need('WEBHOOK_SECRET'));
}

function enableModeration() {
  var props = PropertiesService.getScriptProperties();
  // Секрет в query: путь после /exec у анонимного запроса требует вход в Google.
  if (!prop('WEBHOOK_SECRET')) props.setProperty('WEBHOOK_SECRET', Utilities.getUuid());
  var url = webhookUrl_();
  var channel = need('CHANNEL_ID');
  var me = tg('getMe', {});
  var member = tg('getChatMember', { chat_id: channel, user_id: me.id });
  if (member.status != 'administrator' && member.status != 'creator') {
    throw new Error('Бот не админ канала, статус: ' + member.status);
  }
  if (member.status == 'administrator' && member.can_post_messages === false) {
    throw new Error('Дай боту право публиковать сообщения в канале.');
  }
  need('ADMIN_CHAT_ID');
  sendDrafts_('init');
  tg('setWebhook', {
    url: url,
    allowed_updates: prop('FAVORITES_ENABLED') == '1' ? ['callback_query', 'message'] : ['callback_query'],
    max_connections: 1
  });
  props.setProperties({ MODERATION: '1', BOT_ID: String(me.id) });
  dropTrigger('pollCallbacks');
  dropTrigger('pollDrafts');
  ScriptApp.newTrigger('pollDrafts').timeBased().everyMinutes(5).create();
  Logger.log('Кнопки — через вебхук, проверка заявок — раз в 5 минут.');
}

function checkWebhook() {
  var info = tg('getWebhookInfo');
  Logger.log('Адрес совпадает: ' + (info.url == webhookUrl_()) + '. В очереди: ' + info.pending_update_count);
  if (info.last_error_date) {
    Logger.log('Последняя ошибка доставки: ' + new Date(info.last_error_date * 1000).toISOString() + ' — ' + info.last_error_message);
  }
}

function disableModeration() {
  var props = PropertiesService.getScriptProperties();
  props.setProperty('MODERATION', '0');
  if (prop('FAVORITES_ENABLED') == '1') {
    favoriteConfigureWebhook_();
  } else {
    tg('deleteWebhook');
    props.deleteProperty('WEBHOOK_SECRET');
  }
  dropTrigger('pollCallbacks');
  dropTrigger('pollDrafts');
  dropTrigger('publishScheduled');
  var plans = JSON.parse(prop('PLANS') || '{}');
  props.deleteProperty('PLANS');
  Object.keys(plans).forEach(function (id) {
    if (prop('DRAFT_' + id)) setButtons_(id, buttons(plans[id].row));
  });
  Logger.log('Модерация выключена. Заявки из формы по-прежнему приходят.');
}

function onFormSubmit(e) {
  if (e && e.range) sendDrafts_('form', e.range);
}

function pollDrafts() {
  if (prop('MODERATION') == '1') sendDrafts_('auto');
}

function resendNew() {
  sendDrafts_('new');
}

function resendAll() {
  sendDrafts_('all');
}

function contentHash_(value) {
  return Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(value), Utilities.Charset.UTF_8)
  );
}

function accessStatus_(data) {
  var status = cell(data, ACCESS_FIELD).trim();
  return status == 'Доступна' || status == 'Недоступна' ? status : 'Не подтверждено';
}

// G describes eligible students. A diploma or a reference to prior study is not admission.
function allowsUndergraduates_(data) {
  var audience = cell(data, 'Кого берут').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
  var bachelor = '(?:бакалавр[а-я]*|undergraduates?)';
  var denied = new RegExp('(?:кроме|исключая|за исключением|не (?:для|берут|допускают|принимают|рассматривают)|не) (?:студентов )?' + bachelor +
    '|' + bachelor + '(?: [а-я0-9-]+){0,3} (?:не (?:допуска|принима|берут|могут|подход|участву|рассматрива|разреш)|нельзя|исключен)' +
    '|(?:только|исключительно) (?:для )?(?:магистр|аспирант|докторант|phd)|no undergraduates?|undergraduates? (?:are )?not ');
  if (denied.test(audience)) return false;
  return /(?:^|[^а-яa-z])(?:бакалавр(?:ы|ов|ам|иат(?:а|е)?)|undergraduates?)(?![а-яa-z])/.test(
    audience.replace(/(?:диплом[а-я]*|степен[а-я]*|выпускник[а-я]*|после(?: окончания)?|уровень|окончи[а-я]*|завершивш[а-я]*) бакалавр[а-я]*/g, '')
  );
}

function closeDeadline_(data) {
  var d = asDate(data['Дедлайн подачи']);
  if (!d) return false;
  var n = daysLeft(d);
  return n >= 0 && n <= CLOSE_DAYS;
}

function softGap_(text) {
  return SOFT.some(function (mark) { return String(text || '').indexOf(mark) != -1; });
}

function publishDraft_(data) {
  var text = String(data['Черновик поста'] || '');
  if (!closeDeadline_(data)) return text;
  SOFT.forEach(function (mark) { text = text.split(mark).join(GAP); });
  return text;
}

function draftVersion_(row, data) {
  return contentHash_([
    row, data['Черновик поста'], deadlineYmd(data['Дедлайн подачи']),
    data['Обложка: название'], data['Обложка: подпись'],
    data['Обложка: дедлайн'], data['Обложка: теги'], data['Формат'],
    accessStatus_(data) + (allowsUndergraduates_(data) ? '' : ':без-бакалавров'),
    closeDeadline_(data) && softGap_(data['Черновик поста']) ? 'gap' : ''
  ]);
}

// Вызывается под тем же ScriptLock, что и нажатие кнопки и отправка по таймеру.
function retireDraft_(id, replaced) {
  var plans = JSON.parse(prop('PLANS') || '{}');
  if (plans[id]) {
    delete plans[id];
    savePlans_(plans);
  }
  PropertiesService.getScriptProperties().deleteProperty('DRAFT_' + id);
  if (replaced) {
    try {
      tg('deleteMessage', { chat_id: need('ADMIN_CHAT_ID'), message_id: Number(id) });
      return;
    } catch (err) {
      if (String(err.message).indexOf('message to delete not found') != -1) return;
      // Telegram не удаляет сообщения старше 48 часов. Оставляем их без кнопок.
      Logger.log('Не удалось удалить старую карточку № ' + id + ', снимаю кнопки.');
    }
  }
  try {
    setButtons_(id, { inline_keyboard: [] });
  } catch (err) {
    var msg = String(err.message || '');
    if (msg.indexOf('message to edit not found') != -1 ||
        msg.indexOf('message can\'t be edited') != -1 ||
        msg.indexOf('message is not modified') != -1) return;
    if (!replaced) throw err;
    Logger.log('Не удалось снять кнопки со старой карточки № ' + id);
  }
}

function sendDrafts_(mode, submission) {
  // Триггеры формы и таймера работают от имени владельца. Вебхук использует ScriptLock.
  var lock = LockService.getUserLock();
  if (mode == 'auto') {
    if (!lock.tryLock(0)) return;
  } else {
    lock.waitLock(30000);
  }
  try {
    var props = PropertiesService.getScriptProperties();
    var versions = props.getProperties();
    var migrate = !submission && !versions.DRAFTS_INITIALIZED;
    if (mode == 'init' && !migrate) return;
    var sheet = submission ? submission.getSheet() : mainSheet();
    if (submission) ensureHeaders(sheet);
    var map = headerMap(sheet);
    var first = submission ? submission.getRow() : 2;
    var count = submission ? 1 : sheet.getLastRow() - 1;
    var rows = count ? sheet.getRange(first, 1, count, sheet.getLastColumn()).getDisplayValues() : [];
    // У старых карточек есть только message_id. Следующий опрос заменит их без рассылки при настройке.
    if (migrate) {
      var initial = { DRAFTS_INITIALIZED: '1' };
      rows.forEach(function (values) {
        var data = dataFromValues_(map, values);
        var id = data['Сообщение админам'];
        if (id && data['Статус'] == 'Новая' && !data['Кто обработал'] && !versions['DRAFT_' + id]) {
          initial['DRAFT_' + id] = 'legacy';
        }
      });
      props.setProperties(initial);
      Object.assign(versions, initial);
    }
    if (mode == 'init') return;
    var sent = 0;
    var nextSendAt = Number(versions.DRAFT_NEXT_SEND_AT || 0);
    for (var i = 0; i < rows.length; i++) {
      var row = first + i;
      var data = dataFromValues_(map, rows[i]);
      var id = data['Сообщение админам'];
      var previous = id && versions['DRAFT_' + id];
      try {
        // Снимок нужен только для быстрого пропуска неизменённых строк.
        if (!previous && (!data['Название школы'] || (data['Статус'] && data['Статус'] != 'Новая'))) continue;
        if (data['Статус'] == 'Новая' && data['Черновик поста']) {
          if (!previous && !readyForModeration_(data)) continue;
          if (mode != 'all' && previous && previous == draftVersion_(row, data)) continue;
        }
        var delay = nextSendAt - Date.now();
        if (delay > 0) Utilities.sleep(delay);
        // Не менять message_id, пока идёт публикация. Пауза и Slides — вне блокировки.
        var actionLock = LockService.getScriptLock();
        actionLock.waitLock(30000);
        try {
          var item = sendDraftRow_(sheet, row, mode, id);
          if (!item) continue;
          sent++;
          nextSendAt = Date.now() + 3100;
          props.setProperty('DRAFT_NEXT_SEND_AT', String(nextSendAt));
        } finally {
          actionLock.releaseLock();
        }
        try {
          prepareCover_(item);
        } catch (err) {
          Logger.log('Подготовка обложки, строка ' + row + ': ' + err.message);
        }
      } catch (err) {
        if (mode != 'auto') throw err;
        Logger.log('Модерация, строка ' + row + ': ' + err.message);
      }
    }
    Logger.log('Отправлено админам: ' + sent);
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function doGet(e) {
  if (e && e.parameter && e.parameter.page == 'admin') {
    return HtmlService.createHtmlOutputFromFile('admin').setTitle('ML Schools · редактор');
  }
  return apiGet_(e);
}

function doPost(e) {
  if (apiRequest_(e)) return apiPost_(e);
  // ContentService отвечает перенаправлением, а Telegram ждёт 2xx.
  var ok = HtmlService.createHtmlOutput('OK');
  var secret = prop('WEBHOOK_SECRET');
  var got = e && e.parameter && e.parameter.secret;
  if (!secret || got !== secret ||
      (prop('MODERATION') != '1' && prop('FAVORITES_ENABLED') != '1')) return ok;
  var update = JSON.parse(e.postData.contents);
  if (update.message && prop('FAVORITES_ENABLED') == '1') {
    var favoriteResult;
    try {
      favoriteResult = favoriteHandleLoginMessage_(update.message);
    } catch (err) {
      Logger.log('Обработка сообщения бота избранного: ' + err.message);
      favoriteResult = { reply: 'Не удалось обработать запрос. Попробуйте ещё раз.' };
    }
    if (favoriteResult && favoriteResult.reply) {
      try {
        var favoritePayload = {
          chat_id: update.message.chat.id,
          text: favoriteResult.reply,
          disable_web_page_preview: true
        };
        if (favoriteResult.parse_mode) favoritePayload.parse_mode = favoriteResult.parse_mode;
        tg('sendMessage', favoritePayload);
        (favoriteResult.moreReplies || []).forEach(function (text) {
          favoritePayload.text = text;
          tg('sendMessage', favoritePayload);
        });
      } catch (err) {
        Logger.log('Ответ бота избранного: ' + err.message);
      }
    }
    return ok;
  }

  if (prop('MODERATION') != '1') return ok;
  var q = update.callback_query;
  if (!q || !q.message || String(q.message.chat.id) != need('ADMIN_CHAT_ID')) return ok;

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // Telegram повторяет POST при тайм-ауте. После недели тишины update_id
    // может уменьшиться, поэтому сравниваем сами идентификаторы, а не offset.
    var props = PropertiesService.getScriptProperties();
    var recent = JSON.parse(props.getProperty('WEBHOOK_UPDATES') || '[]');
    if (recent.indexOf(update.update_id) != -1) return ok;
    recent.push(update.update_id);
    props.setProperty('WEBHOOK_UPDATES', JSON.stringify(recent.slice(-128)));
    onButton(q);
    return ok;
  } finally {
    lock.releaseLock();
  }
}

function previewCovers() {
  var admin = need('ADMIN_CHAT_ID');
  sendAnnounce_(admin, {
    title: 'Летняя школа по машинному обучению',
    meta: '30 августа – 3 сентября · Барселона, Испания',
    deadline: 'Подать до 28 марта'
  }, 'Превью анонса');
  sendDigestCovers_(admin, [
    { t: 1, name: 'M2L', when: '28 мар' },
    { t: 2, name: 'EEML', when: '31 мар' },
    { t: 3, name: 'Лето с AIRI', when: '1 апр' },
    { t: 4, name: 'SMILES', when: '5 апр' }
  ]);
  Logger.log('Превью ушло в чат админов.');
}

function enableWeeklyDigest() {
  dropTrigger('makeDigest');
  ScriptApp.newTrigger('makeDigest').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(10).create();
  Logger.log('Черновик дайджеста по понедельникам около 10:00. Часовой пояс проекта: Europe/Moscow.');
}

function makeDigest() {
  var found = collectDigest();
  var admin = need('ADMIN_CHAT_ID');
  tg('sendMessage', { chat_id: admin, text: found.report });
  if (!found.events.length) return;
  deliverDigest(admin, found.events, true);
}

function textQ(form, title, required) {
  return form.addTextItem().setTitle(title).setRequired(required);
}

function fillDraft(sheet, row, data) {
  var name = cell(data, 'Название школы') || 'Школа';
  put(sheet, row, {
    '№': row - 1,
    'Статус': data['Статус'] || 'Новая',
    'Черновик поста': draftText(data, name),
    'Обложка: название': name,
    'Обложка: подпись': cell(data, 'Город, страна') || cell(data, 'Даты проведения, место') || cell(data, 'Формат'),
    'Обложка: дедлайн': deadlineLabel(data['Дедлайн подачи']),
    'Обложка: теги': cell(data, 'Теги (через пробел, например #рф #ML #зима)') || guessTags(data)
  });
}

function draftText(data, name) {
  var essence = cell(data, 'Коротко о сути (1-2 предложения)') || '[зачем ехать]';
  // В старой форме колонка I содержит и расходы, и выплаты. Их разделяет модератор.
  var costs = 'Стипендия и поддержка' in data ? cell(data, 'Стоимость: подробности') : '';
  var support = cell(data, 'Стипендия и поддержка');
  var recommendation = cell(data, 'Рекомендательное письмо');
  var who = cell(data, 'Кого берут') || '[кого берут]';
  var selection = cell(data, 'Что нужно для заявки, комментарий') || '[отбор]';
  var when = cell(data, 'Даты проведения, место') || '[даты и место]';
  var where = cell(data, 'Город, страна') || (data['Формат'] == 'онлайн' ? 'онлайн' : '[город, страна]');
  var deadline = isoDate(data['Дедлайн подачи']);
  var visa = cell(data, 'Виза') || '[виза]';
  var visaUrl = cell(data, 'Источник информации о визе (URL)');
  var tags = cell(data, 'Теги (через пробел, например #рф #ML #зима)') || guessTags(data);
  
  var lines = [
    name,
    '',
    essence,
    who + '. ' + selection,
    '',
    'Рекомендательное письмо: ' + (recommendation || '[рекомендация]'),
    '',
    'Срок: ' + (deadline || '[дедлайн]'),
    'Даты: ' + when,
    'Где: ' + where,
    '',
    'Ваши расходы: ' + (costs || (data['Стоимость'] == 'бесплатно' ? 'Участие бесплатное.' : '[стоимость]')),
    'Стипендия и поддержка: ' + (support || '[поддержка]'),
    '',
    'Виза: ' + visa,
    visaUrl ? 'Про визу: ' + visaUrl : 'Про визу: [источник визы]',
    'Сайт: ' + cell(data, 'Ссылка на официальную страницу'),
    tags
  ];
  var author = cell(data, 'Telegram автора для уточнений');
  if (author) lines.push('Заявка от: ' + author);
  return lines.join('\n');
}

function resetForm() {
  PropertiesService.getScriptProperties().deleteProperty('FORM_ID');
  PropertiesService.getScriptProperties().deleteProperty('FORM_URL');
  setup();
}

function sendDraftRow_(sheet, row, mode, id) {
  // Пока ждали следующую отправку, модератор мог обработать или изменить заявку.
  var data = rowData(sheet, row);
  if (data['Сообщение админам'] != id) return;
  if (id && prop('DELIVERY_' + id) && data['Статус'] == 'Новая') return;
  var previous = id && prop('DRAFT_' + id);
  if (!data['Название школы'] || (data['Статус'] && data['Статус'] != 'Новая') ||
      (id && !data['Черновик поста'])) {
    if (previous) retireDraft_(id);
    return;
  }
  if (!data['Черновик поста']) {
    fillDraft(sheet, row, data);
    data = rowData(sheet, row);
  } else if (!data['Статус']) {
    put(sheet, row, { 'Статус': 'Новая' });
  }
  var deadline = asDate(data['Дедлайн подачи']);
  var version = draftVersion_(row, data);
  if (!readyForModeration_(data)) {
    if (previous) retireDraft_(id);
    return;
  }
  if (previous == version && (mode != 'all' || JSON.parse(prop('PLANS') || '{}')[id])) return;
  var admin = prop('ADMIN_CHAT_ID');
  var token = prop('TELEGRAM_BOT_TOKEN');
  if (!admin || !token) {
    Logger.log('Строка ' + row + ' без отправки: нет TELEGRAM_BOT_TOKEN или ADMIN_CHAT_ID. Потом resendNew.');
    return;
  }
  var raw = data['Черновик поста'];
  var shown = publishDraft_(data);
  var post = parsePost(shown);
  var blocked = accessStatus_(data) != 'Доступна' || !allowsUndergraduates_(data);
  var header = blocked ? 'Публикация заблокирована. Проверьте допуск бакалавров в G и студентов РФ в R и X, строка ' + row + '.\n' : '';
  if (shown != raw) header += 'Дедлайн близко: поля без данных на официальном сайте уйдут с пометкой.\n';
  if (!validLocation_(post.where, data['Формат'])) header += 'Уточните в Q поле «Где: город, страна».\n';
  if (header) header += '\n';
  var text = telegramHtml(post, deadline);
  if (header.length + text.length > 4096) text = 'Слишком длинная карточка. Сократите черновик в Q' + row + ':\n' + escapeHtml(post.title.slice(0, 200));
  var sent = tg('sendMessage', {
    chat_id: admin,
    text: header + text,
    parse_mode: 'HTML',
    reply_markup: buttons(row, blocked),
    disable_web_page_preview: true
  });
  if (!sent || !sent.message_id) throw new Error('Telegram не подтвердил отправку карточки');
  var fields = { 'Сообщение админам': sent.message_id };
  if (data['Кто обработал']) fields['Кто обработал'] = '';
  put(sheet, row, fields);
  PropertiesService.getScriptProperties().setProperty('DRAFT_' + sent.message_id, version);
  // Удаляем прошлую карточку только после сохранения новой, пока удерживаем ScriptLock.
  SpreadsheetApp.flush();
  if (previous) retireDraft_(id, true);
  return coverFields(data);
}

function buttons(row, blocked) {
  var rejectButton = { text: '❌ Отклонить', callback_data: 'rej:' + row };
  var preview = { text: '🖼 Превью обложки', callback_data: 'cov:' + row };
  if (blocked) return { inline_keyboard: [[rejectButton, preview]] };
  return {
    inline_keyboard: [
      [{ text: '✅ Опубликовать', callback_data: 'pub:' + row }, rejectButton],
      [{ text: 'Запланировать', callback_data: 'plan:' + row }, preview]
    ]
  };
}

function timed_(stage, fn) {
  var start = Date.now();
  try {
    return fn();
  } finally {
    Logger.log(stage + ': ' + (Date.now() - start) + ' мс');
  }
}

function setButtons_(id, markup) {
  tg('editMessageReplyMarkup', {
    chat_id: need('ADMIN_CHAT_ID'), message_id: Number(id), reply_markup: markup
  });
}

function planButton_(label, row, choice) {
  return { text: label, callback_data: 'plan:' + row + ':' + choice };
}

function planLoad_(count) {
  if (!count) return 'свободно';
  var last = count % 10;
  if (count % 100 >= 11 && count % 100 <= 14) return count + ' постов';
  if (last == 1) return count + ' пост';
  return count + (last >= 2 && last <= 4 ? ' поста' : ' постов');
}

function planMenu_(q, row, draft, choice) {
  var id = q.message.message_id;
  var plans = JSON.parse(prop('PLANS') || '{}');
  var keys = [];
  if (choice == 'cancel' || choice == 'back') {
    if (choice == 'cancel' && plans[id]) {
      delete plans[id];
      savePlans_(plans);
    }
    setButtons_(id, plans[id] ? scheduledButtons_(row, plans[id].at) : buttons(row));
    return;
  }
  var today = Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd');
  var end = deadlineYmd(draft['Дедлайн подачи']);
  var parts = choice.split(':');
  if (parts[0] == 'save') {
    var date = parts[1];
    if (parts.length != 2 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || (end && date > end) || isoDate(date) != date) {
      return { error: end ? 'Выберите дату от сегодняшней до дедлайна включительно.' : 'Выберите дату не раньше сегодняшней.' };
    }
    var at = Date.parse(date + 'T11:00:00+03:00');
    if (!(at > Date.now())) return { error: 'На эту дату 11:00 МСК уже прошло.' };
    var checked = publicationText_(draft);
    if (checked.error) return checked;
    plans[id] = { row: row, at: at, who: whoName(q.from) };
    savePlans_(plans);
    setButtons_(id, scheduledButtons_(row, at));
    return;
  }
  if (parts[0] != 'days') return { error: 'Откройте меню планирования заново.' };
  var startDate = parts[1] || today;
  if (startDate < today) startDate = today;
  var start = Date.parse(startDate + 'T00:00:00+03:00');
  var dayMs = 86400000;
  var counts = [0, 0, 0, 0, 0, 0, 0];
  var current;
  // Отсчёт от полуночи МСК на первой дате этой страницы.
  Object.keys(plans).forEach(function (key) {
    var index = Math.floor((plans[key].at - start) / dayMs);
    if (index < 0 || index >= counts.length) return;
    counts[index]++;
    if (key == id) current = index;
  });
  var weekdays = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  var navigation = [];
  if (startDate > today) {
    var previous = Utilities.formatDate(new Date(start - counts.length * dayMs), 'Europe/Moscow', 'yyyy-MM-dd');
    navigation.push(planButton_('Предыдущая неделя', row, 'days:' + previous));
  }
  for (var i = 0; i <= counts.length; i++) {
    var day = Utilities.formatDate(new Date(start + i * dayMs), 'Europe/Moscow', 'yyyy-MM-dd');
    if (end && day > end) break;
    if (i == counts.length) {
      navigation.push(planButton_('Следующая неделя', row, 'days:' + day));
      break;
    }
    var slot = new Date(day + 'T11:00:00+03:00');
    if (slot.getTime() <= Date.now()) continue;
    var label = weekdays[slot.getUTCDay()] + ' ' + day.slice(8) + '.' + day.slice(5, 7) + '.' + day.slice(2, 4);
    label += ' · ' + planLoad_(counts[i]) + (i == current ? ' · выбрано' : ' · 11:00 МСК');
    keys.push([planButton_(label, row, 'save:' + day)]);
  }
  if (navigation.length) keys.push(navigation);
  if (!keys.length) return { error: 'Нет даты до дедлайна, когда 11:00 МСК ещё впереди.' };
  keys.push([planButton_('Назад к карточке', row, 'back')]);
  setButtons_(id, { inline_keyboard: keys });
}

function scheduledButtons_(row, at) {
  var time = Utilities.formatDate(new Date(at), 'Europe/Moscow', 'dd.MM.yyyy HH:mm');
  return { inline_keyboard: [
    [planButton_(time + ' МСК · отменить', row, 'cancel')],
    [planButton_('Перенести', row, 'days'), { text: 'Превью', callback_data: 'cov:' + row }]
  ] };
}

function savePlans_(plans) {
  var props = PropertiesService.getScriptProperties();
  if (!Object.keys(plans).length) {
    props.deleteProperty('PLANS');
    dropTrigger('publishScheduled');
    return;
  }
  if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() == 'publishScheduled'; })) {
    ScriptApp.newTrigger('publishScheduled').timeBased().everyMinutes(1).create();
  }
  props.setProperty('PLANS', JSON.stringify(plans));
}

function publishScheduled() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    if (prop('MODERATION') != '1') return;
    var plans = JSON.parse(prop('PLANS') || '{}');
    var due = Object.keys(plans).filter(function (id) { return plans[id].at <= Date.now(); });
    if (!due.length) return;
    var id = due.sort(function (a, b) { return plans[a].at - plans[b].at; })[0];
    var plan = plans[id];
    delete plans[id];
    savePlans_(plans);
    // Как и у кнопки, перед отправкой проверяем статус, message_id и хеш черновика.
    var q = { message: { chat: { id: need('ADMIN_CHAT_ID') }, message_id: Number(id) },
      data: 'pub:' + plan.row, from: { first_name: plan.who } };
    try {
      processButton_(q);
    } finally {
      if (prop('DRAFT_' + id)) setButtons_(id, buttons(plan.row));
    }
  } finally {
    lock.releaseLock();
  }
}

function onButton(q) {
  // Убираем индикатор нажатия до чтения таблицы и рендера в Slides.
  try {
    tg('answerCallbackQuery', { callback_query_id: q.id });
  } catch (err) {
    Logger.log('Ответ на ' + q.data + ': ' + err.message);
  }
  processButton_(q);
}

function processButton_(q) {
  var result;
  try {
    result = timed_('Действие ' + q.data, function () { return runButton_(q); });
  } catch (err) {
    Logger.log('Кнопка ' + q.data + ', сообщение ' + q.message.message_id + ': ' + err.message);
    result = { error: 'Ошибка обработки. Проверьте статус в таблице и журнал Apps Script перед повторным нажатием.' };
  }

  if (result && result.error) {
    tg('sendMessage', {
      chat_id: q.message.chat.id,
      text: result.error,
      reply_parameters: { message_id: q.message.message_id, allow_sending_without_reply: true }
    });
  }
}

function runButton_(q) {
  var data = q.data || '';
  if (data == 'digok') return digestGo(q);
  if (data == 'digno') return digestStop(q);
  var action = data.match(/^(pub|rej|cov|plan):(\d+)(?::(.+))?$/);
  if (!action) return;

  var row = Number(action[2]);
  var sheet;
  var draft = timed_('Чтение Sheets', function () {
    sheet = mainSheet();
    return rowData(sheet, row);
  });
  var id = draft['Сообщение админам'];
  if (String(q.message.message_id) != id || draft['Статус'] != 'Новая' ||
      !draft['Название школы'] || !readyForModeration_(draft) ||
      prop('DRAFT_' + id) != draftVersion_(row, draft)) {
    return { error: 'Карточка устарела. Используйте новую заявку.' };
  }
  if (action[1] == 'cov') return coverPreview(q, row, draft);
  if (action[1] != 'pub' && prop('DELIVERY_' + id)) {
    return { error: 'Публикация начата. Проверьте канал и завершите её кнопкой «Опубликовать».' };
  }
  if ((action[1] == 'plan' || action[1] == 'pub') && !allowsUndergraduates_(draft)) {
    return { error: 'Канал только для программ с допуском бакалавров. Проверьте G в строке ' + row + '.' };
  }
  if ((action[1] == 'plan' || action[1] == 'pub') && accessStatus_(draft) != 'Доступна') {
    return { error: 'Допуск студентов РФ не подтверждён. Проверьте столбцы R и X в строке ' + row + '.' };
  }
  if (action[1] == 'plan') return planMenu_(q, row, draft, action[3] || 'days');
  var plans = JSON.parse(prop('PLANS') || '{}');
  if (plans[id]) return { error: 'Сначала отмените запланированную публикацию.' };
  if (action[1] == 'pub') {
    var end = deadlineYmd(draft['Дедлайн подачи']);
    if (!q.id && end && end < Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd')) {
      return { error: 'Дедлайн уже прошёл. Отложенная публикация отменена.' };
    }
    return publish(q, sheet, row, draft);
  }
  return reject(q, sheet, row);
}

function validLocation_(where, format) {
  if (/^онлайн$/i.test(where)) return format != 'очно' && format != 'оба';
  var parts = where.split(',').map(function (part) { return part.trim(); });
  if (!parts[0]) return false;
  return parts.slice(1).some(function (part) {
    return /^[а-яёa-z]/i.test(part) && !/^(?:(?:и|или) )?(?:онлайн|online|страна|уточняется)$/i.test(part);
  });
}

function publicationText_(data) {
  var text = publishDraft_(data);
  var post = parsePost(text);
  var missing = BLOCK.filter(function (mark) { return text.indexOf(mark) != -1; });
  if (missing.length) return { error: ('В черновике остались заглушки: ' + missing.join(', ')).slice(0, 200) };
  if (!post.recommendation || !post.expenses.length || !post.support.length || post.terms.length) {
    return { error: 'В колонке Q замените старый блок цены на «Ваши расходы:» и «Стипендия и поддержка:», заполните «Рекомендательное письмо:».' };
  }

  if (!validLocation_(post.where, data['Формат'])) return { error: 'В Q укажите «Где: город, страна» или «Где: онлайн» для дистанционной программы.' };
  var html = telegramHtml(post);
  if (html.length > 4096) return { error: 'Сократите черновик в Q: текст с пересчётом цен слишком длинный для Telegram.' };
  if (post.missingRates.length) return { error: 'Нет курса для ' + post.missingRates.join(', ') + '. Проверьте валюту или повторите позже.' };
  return { html: html };
}

function publish(q, sheet, row, data) {
  var checked = publicationText_(data);
  if (checked.error) return checked;
  var html = checked.html;
  var channel = need('CHANNEL_ID');
  var id = q.message.message_id;
  var props = PropertiesService.getScriptProperties();
  var key = 'DELIVERY_' + id;
  var delivery = JSON.parse(prop(key) || 'null');
  if (!delivery) {
    var split = html.length > 1024;
    var sent = timed_('Обложка в Telegram', function () {
      return sendAnnounce_(channel, coverFields(data), split ? '' : html);
    });
    delivery = { channel: channel, photo: sent.message_id, done: !split };
    props.setProperty(key, JSON.stringify(delivery));
  }
  if (delivery.channel != channel) return { error: 'Канал изменился во время публикации. Проверьте настройки.' };
  var link = postLink(channel, delivery.photo);
  if (!delivery.done) {
    try {
      timed_('Текст в Telegram', function () {
        tg('sendMessage', { chat_id: channel, text: html, parse_mode: 'HTML', disable_web_page_preview: true });
      });
    } catch (err) {
      Logger.log('Текст для ' + link + ': ' + err.message);
      return { error: 'Обложка уже в канале: ' + link + '. Если текста нет, нажмите «Опубликовать» повторно — отправится только текст.' };
    }
    delivery.done = true;
    props.setProperty(key, JSON.stringify(delivery));
  }
  var who = whoName(q.from);
  timed_('Запись Sheets', function () {
    put(sheet, row, { 'Статус': 'Опубликована', 'Кто обработал': who, 'Ссылка на пост': link });
    SpreadsheetApp.flush();
  });
  props.deleteProperty('DRAFT_' + id);
  props.deleteProperty(key);
  editAdmin(q, 'Опубликовал ' + who + '\n' + link);
}

function reject(q, sheet, row) {
  var who = whoName(q.from);
  put(sheet, row, { 'Статус': 'Отклонена', 'Кто обработал': who });
  SpreadsheetApp.flush();
  PropertiesService.getScriptProperties().deleteProperty('DRAFT_' + q.message.message_id);
  editAdmin(q, 'Отклонил ' + who);
}

function coverPreview(q, row, data) {
  sendAnnounce_(q.message.chat.id, coverFields(data), 'Превью, строка ' + row);
}

function coverFields(data) {
  var raw = cell(data, 'Обложка: дедлайн');
  var body = String(raw || '').replace(/^Дедлайн:\s*/, '').replace(/^Подать до\s+/, '').replace(/\s+\d{4}$/, '');
  var deadline = asDate(data['Дедлайн подачи']) && body && raw != 'дата не указана' ? 'Подать до ' + body : '';
  return {
    title: cell(data, 'Обложка: название') || 'Школа',
    meta: cell(data, 'Обложка: подпись') || '',
    deadline: deadline
  };
}

function digestGo(q) {
  if (String(q.message.message_id) != prop('DIGEST_MSG')) return { error: 'Этот черновик уже неактуален' };
  // Не публикуем изменённый список без нового превью и одобрения.
  var events = collectDigest().events;
  if (!events.length || contentHash_(events) != prop('DIGEST_VERSION')) {
    return { error: 'Дайджест устарел. Перед публикацией соберите новый черновик через makeDigest().' };
  }
  deliverDigest(need('CHANNEL_ID'), events, false);
  PropertiesService.getScriptProperties().deleteProperty('DIGEST_MSG');
  editAdmin(q, 'Дайджест опубликовал ' + whoName(q.from));
}

function digestStop(q) {
  if (String(q.message.message_id) != prop('DIGEST_MSG')) return { error: 'Этот черновик уже неактуален' };
  PropertiesService.getScriptProperties().deleteProperty('DIGEST_MSG');
  editAdmin(q, 'Дайджест отменил ' + whoName(q.from));
}

function deliverDigest(chatId, events, draft) {
  sendDigestCovers_(chatId, events);
  var text = digestText(events);
  var payload = {
    chat_id: chatId,
    text: text,
    parse_mode: 'HTML',
    disable_web_page_preview: true
  };
  if (draft) {
    payload.reply_markup = {
      inline_keyboard: [[
        { text: '✅ Опубликовать дайджест', callback_data: 'digok' },
        { text: '❌ Отменить', callback_data: 'digno' }
      ]]
    };
  }
  var sent = tg('sendMessage', payload);
  if (draft) {
    var props = PropertiesService.getScriptProperties();
    props.setProperties({ DIGEST_VERSION: contentHash_(events), DIGEST_MSG: String(sent.message_id) });
  }
}

function collectDigest() {
  var sheet = mainSheet();
  var now = new Date();
  var start = ymdOf(now);
  var end = ymdOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 21));
  var events = [];
  var seen = {};
  var rows = digestRows_(sheet);
  var lines = [sheet.getParent().getUrl(), sheet.getName() + ', строк ' + (rows.length + 1), 'Окно ' + start + ' - ' + end];
  for (var r = 2; r <= rows.length + 1; r++) {
    var data = rows[r - 2];
    var name = cell(data, 'Обложка: название') || cell(data, 'Название школы') || firstLine(data['Черновик поста']);
    if (!name) continue;
    var status = String(data['Статус'] || '').replace(/\s+/g, ' ').trim();
    var raw = data['Дедлайн подачи'];
    var ymd = deadlineYmd(raw);
    if (!ymd) continue;
    var access = accessStatus_(data);
    var ok = status == 'Опубликована' && access == 'Доступна' && allowsUndergraduates_(data) && ymd >= start && ymd <= end;
    lines.push((ok ? 'берем' : 'мимо') + ' | ' + status + ' | ' + access + ' | ' + name + ' | ' + raw + ' | ' + ymd);
    if (!ok || seen[name.toLowerCase()]) continue;
    seen[name.toLowerCase()] = 1;
    events.push(eventFrom(data, r));
  }
  events.sort(function (a, b) { return a.t - b.t; });
  return { events: events, report: lines.join('\n').slice(0, 4000) };
}

function upcoming() {
  return collectDigest().events;
}

function digestRows_(sheet) {
  var map = headerMap(sheet);
  var count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  return sheet.getRange(2, 1, count, sheet.getLastColumn()).getDisplayValues().map(function (values) {
    return dataFromValues_(map, values);
  });
}

function deadlineYmd(value) {
  var s = String(value == null ? '' : value).trim();
  var iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
  return ymdOf(asDate(value));
}

function ymdOf(d) {
  if (!d || isNaN(d.getTime())) return '';
  var m = d.getMonth() + 1;
  var day = d.getDate();
  return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
}

function eventFrom(data, row) {
  var ymd = deadlineYmd(data['Дедлайн подачи']);
  var parts = ymd ? ymd.split('-') : [];
  var d = parts.length == 3 ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])) : null;
  return {
    row: row,
    t: d ? d.getTime() : 0,
    name: cell(data, 'Обложка: название') || cell(data, 'Название школы') || firstLine(data['Черновик поста']),
    when: d ? deadlineLabel(d) : '',
    url: String(data['Ссылка на пост'] || '').trim()
  };
}

function digestText(events) {
  var lines = ['<b>Дедлайны на ближайшие 3 недели</b>', ''];
  events.forEach(function (ev) {
    var name = escapeHtml(ev.name);
    var title = ev.url ? '<a href="' + escapeHtml(ev.url) + '">' + name + '</a>' : name;
    lines.push('<b>' + escapeHtml(ev.when) + '</b> - ' + title);
    lines.push('');
  });
  lines.push('#дедлайн');
  return lines.join('\n').slice(0, 4000);
}

function sendAnnounce_(chatId, item, caption) {
  return sendCovers_(chatId, [item], renderAnnounce, caption)[0];
}

function sendDigestCovers_(chatId, events) {
  var list = events.slice().sort(function (a, b) { return a.t - b.t; });
  var pages = [];
  for (var i = 0; i < list.length; i += 5) {
    pages.push(list.slice(i, i + 5).map(function (ev) { return { name: ev.name, when: ev.when }; }));
  }
  sendCovers_(chatId, pages, renderDigestPage, '');
}

function coverKey_(page, number, total) {
  return 'cover:v1:' + prop('BOT_ID') + ':' + contentHash_([page, number, total]);
}

// До первой загрузки в Telegram храним PNG по частям: лимит CacheService — 100 КБ на ключ.
function prepareCover_(item) {
  var cache = CacheService.getScriptCache();
  var key = coverKey_(item, 1, 1);
  if (cache.get(key) || cache.get(key + ':png')) return;
  var image = timed_('Подготовка обложки', function () { return renderAnnounce(item); });
  var encoded = Utilities.base64Encode(image.getBytes());
  var parts = {};
  var names = [];
  for (var i = 0; i < encoded.length; i += 96000) {
    var name = key + ':png:' + i;
    names.push(name);
    parts[name] = encoded.slice(i, i + 96000);
  }
  parts[key + ':png'] = JSON.stringify(names);
  cache.putAll(parts, 21600);
}

function preparedCover_(cache, key) {
  var index = cache.get(key + ':png');
  if (!index) return null;
  var names = JSON.parse(index);
  var parts = cache.getAll(names);
  if (!names.every(function (name) { return !!parts[name]; })) return null;
  var encoded = names.map(function (name) { return parts[name]; }).join('');
  return Utilities.newBlob(Utilities.base64Decode(encoded), 'image/png', 'cover.png');
}

function sendCovers_(chatId, pages, render, caption) {
  if (!pages.length) return [];
  var cache = CacheService.getScriptCache();
  var keys = pages.map(function (page, i) { return coverKey_(page, i + 1, pages.length); });
  var saved = cache.getAll(keys);
  var photos = pages.map(function (page, i) {
    return saved[keys[i]] || (render === renderAnnounce && preparedCover_(cache, keys[i])) ||
      timed_('Рендер обложки', function () { return render(page, i + 1, pages.length); });
  });
  var messages;
  try {
    messages = sendPhotos_(chatId, photos, caption);
  } catch (err) {
    // Только явный отказ Telegram принять file_id. После сетевого тайм-аута
    // повторная отправка могла бы создать второй пост.
    if (!Object.keys(saved).length || err.telegramCode != 400 ||
        !/wrong (remote )?file (identifier|id)|invalid file_id|file_reference_expired/i.test(err.message)) throw err;
    cache.removeAll(Object.keys(saved));
    pages.forEach(function (page, i) {
      if (saved[keys[i]]) photos[i] = render(page, i + 1, pages.length);
    });
    messages = sendPhotos_(chatId, photos, caption);
  }
  var uploaded = {};
  messages.forEach(function (msg, i) {
    if (typeof photos[i] == 'string') return;
    var sizes = msg.photo;
    if (sizes && sizes.length) uploaded[keys[i]] = sizes[sizes.length - 1].file_id;
  });
  if (Object.keys(uploaded).length) {
    // Фото уже отправлено: сбой кэша не должен помешать записи ссылки на пост.
    try {
      cache.putAll(uploaded, 21600);
    } catch (err) {
      Logger.log('Не удалось сохранить обложку в кэше: ' + err.message);
    }
  }
  return messages;
}

var GLUE = {
  'в': 1, 'во': 1, 'на': 1, 'с': 1, 'со': 1, 'к': 1, 'ко': 1, 'о': 1, 'об': 1,
  'обо': 1, 'у': 1, 'от': 1, 'до': 1, 'из': 1, 'за': 1, 'по': 1, 'для': 1,
  'и': 1, 'а': 1, 'но': 1, 'или': 1, 'да': 1, 'ни': 1, 'не': 1, 'при': 1,
  'без': 1, 'над': 1, 'под': 1, 'про': 1, 'через': 1
};

var MON3 = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

function renderAnnounce(item) {
  return paintSlide(1280, 720, function (p) {
    var y = 80;
    var badge = chipSize('ML / AI', 28, 18, 10);
    p.chip(80, y, badge.w, badge.h, 'ML / AI', 28);
    y += badge.h + 32;

    var title = fitTitle(item.title || 'Школа', 1120);
    var titleH = title.lines.length * title.size * 1.15;
    p.text(80, y, 1120, titleH + 8, title.lines.join('\n'), title.size, p.white, true, 'START', 115);
    y += titleH + 40;
    if (item.meta) p.text(80, y, 1120, 56, ellipsis(item.meta, 40, 1120), 40, p.white, false, 'START', 100);

    if (item.deadline) {
      var chip = chipSize(item.deadline, 40, 18, 14);
      p.chip(80, 720 - 80 - chip.h, chip.w, chip.h, item.deadline, 40);
    }
  });
}

function renderDigestPage(rows, page, pages) {
  return paintSlide(1280, 720, function (p) {
    p.text(70, 70, 900, 72, 'Дедлайны', 60, p.white, true, 'START', 100);
    if (pages > 1) {
      var mark = page + '/' + pages;
      var markW = textWidth(mark, 28);
      p.text(1280 - 70 - markW, 86, markW, 40, mark, 28, p.muted, true, 'END', 100);
    }
    p.text(70, 138, 900, 40, 'ML / AI  ·  ближайшие 3 недели', 30, p.accent, true, 'START', 100);

    var labels = rows.map(function (row) { return shortWhen(row.when); });
    var cw = 148;
    labels.forEach(function (label) { cw = Math.max(cw, textWidth(label, 32) + 36); });
    var nameX = 70 + cw + 24;
    var nameW = 1280 - 70 - nameX;
    var y = 204;
    rows.forEach(function (row, i) {
      var date = shortWhen(row.when);
      p.chip(70, y, cw, 64, date, 32);
      p.text(nameX, y + 12, nameW, 44, ellipsis(row.name, 36, nameW), 36, p.white, true, 'START', 100);
      if (i < rows.length - 1) p.line(70, y + 64 + 14, 1280 - 70);
      y += 64 + 28;
    });
  });
}

function paintSlide(w, h, draw) {
  slidesOn();
  var created = slidesCreate('cover-tmp', w, h);
  var slideId = created.slides[0].objectId;
  var page = pagePx(created);
  var s = Math.min(page.w / w, page.h / h);
  var n = 0;
  var requests = [];
  (created.slides[0].pageElements || []).forEach(function (el) {
    requests.push({ deleteObject: { objectId: el.objectId } });
  });
  requests.push({
    updatePageProperties: {
      objectId: slideId,
      fields: 'pageBackgroundFill.solidFill.color',
      pageProperties: { pageBackgroundFill: { solidFill: { color: rgb(18, 22, 31) } } }
    }
  });

  function sid() {
    n += 1;
    return 'shp' + n + 'cover';
  }

  function box(type, x, y, ww, hh) {
    var id = sid();
    requests.push({
      createShape: {
        objectId: id,
        shapeType: type,
        elementProperties: {
          pageObjectId: slideId,
          size: { width: emu(ww * s), height: emu(hh * s) },
          transform: {
            scaleX: 1,
            scaleY: 1,
            translateX: emu(x * s).magnitude,
            translateY: emu(y * s).magnitude,
            unit: 'EMU'
          }
        }
      }
    });
    return id;
  }

  function pt(px) {
    return px * s * 0.75;
  }

  var accent = rgb(250, 194, 71);
  var ink = rgb(18, 22, 31);
  var white = rgb(244, 246, 250);
  var blob = box('ELLIPSE', 1210, 40, 460, 460);
  requests.push({
    updateShapeProperties: {
      objectId: blob,
      fields: 'shapeBackgroundFill.solidFill.color,outline.propertyState',
      shapeProperties: {
        shapeBackgroundFill: { solidFill: { color: rgb(32, 40, 56) } },
        outline: { propertyState: 'NOT_RENDERED' }
      }
    }
  });

  draw({
    white: white,
    accent: accent,
    muted: rgb(176, 186, 204),
    text: function (x, y, ww, hh, text, px, color, bold, align, spacing) {
      var id = box('TEXT_BOX', x - 12, y - 4, ww + 24, hh + px * 0.35);
      requests.push({ insertText: { objectId: id, text: text } });
      requests.push({
        updateTextStyle: {
          objectId: id,
          textRange: { type: 'ALL' },
          fields: 'fontFamily,fontSize,bold,foregroundColor',
          style: {
            fontFamily: 'Arial',
            fontSize: { magnitude: pt(px), unit: 'PT' },
            bold: !!bold,
            foregroundColor: { opaqueColor: { rgbColor: color.rgbColor } }
          }
        }
      });
      requests.push({
        updateParagraphStyle: {
          objectId: id,
          textRange: { type: 'ALL' },
          fields: 'alignment,lineSpacing',
          style: { alignment: align, lineSpacing: spacing }
        }
      });
    },
    chip: function (x, y, ww, hh, text, px) {
      var id = box('ROUND_RECTANGLE', x, y, ww, hh);
      requests.push({
        updateShapeProperties: {
          objectId: id,
          fields: 'shapeBackgroundFill.solidFill.color,outline.propertyState,contentAlignment',
          shapeProperties: {
            shapeBackgroundFill: { solidFill: { color: accent } },
            outline: { propertyState: 'NOT_RENDERED' },
            contentAlignment: 'MIDDLE'
          }
        }
      });
      requests.push({ insertText: { objectId: id, text: text } });
      requests.push({
        updateTextStyle: {
          objectId: id,
          textRange: { type: 'ALL' },
          fields: 'fontFamily,fontSize,bold,foregroundColor',
          style: {
            fontFamily: 'Arial',
            fontSize: { magnitude: pt(px), unit: 'PT' },
            bold: true,
            foregroundColor: { opaqueColor: { rgbColor: ink.rgbColor } }
          }
        }
      });
      requests.push({
        updateParagraphStyle: {
          objectId: id,
          textRange: { type: 'ALL' },
          fields: 'alignment',
          style: { alignment: 'CENTER' }
        }
      });
    },
    line: function (x, y, x2) {
      var id = box('RECTANGLE', x, y, x2 - x, 2);
      requests.push({
        updateShapeProperties: {
          objectId: id,
          fields: 'shapeBackgroundFill.solidFill.color,outline.propertyState',
          shapeProperties: {
            shapeBackgroundFill: { solidFill: { color: rgb(42, 49, 66) } },
            outline: { propertyState: 'NOT_RENDERED' }
          }
        }
      });
    }
  });

  Slides.Presentations.batchUpdate({ requests: requests }, created.presentationId);
  var thumb = Slides.Presentations.Pages.getThumbnail(created.presentationId, slideId, {
    'thumbnailProperties.mimeType': 'PNG',
    'thumbnailProperties.thumbnailSize': 'LARGE'
  });
  var image = UrlFetchApp.fetch(thumb.contentUrl).getBlob().setName('cover.png');
  DriveApp.getFileById(created.presentationId).setTrashed(true);
  return image;
}

function chipSize(text, px, padX, padY) {
  return { w: textWidth(text, px) + padX * 2, h: px + padY * 2 };
}

function textWidth(text, px) {
  return String(text).length * px * 0.58;
}

function ellipsis(text, px, maxW) {
  var src = String(text || '');
  if (textWidth(src, px) <= maxW) return src;
  var cut = src;
  while (cut && textWidth(cut + '...', px) > maxW) cut = cut.slice(0, -1).replace(/\s+$/, '');
  return cut + '...';
}

function fitTitle(text, maxW) {
  var size;
  var lines;
  var sizes = [72, 52];
  for (var i = 0; i < sizes.length; i++) {
    size = sizes[i];
    lines = wrapText(text, size, maxW);
    if (lines.length <= 3) return { size: size, lines: lines };
  }
  lines = wrapText(text, 52, maxW).slice(0, 3);
  lines[2] = ellipsis(lines[2], 52, maxW);
  return { size: 52, lines: lines };
}

function wrapText(text, px, maxW) {
  var words = String(text || '').split(/\s+/);
  var lines = [];
  var cur = [];
  words.forEach(function (word) {
    if (!word) return;
    var trial = cur.concat([word]).join(' ');
    if (!cur.length || textWidth(trial, px) <= maxW) {
      cur.push(word);
      return;
    }
    if (cur.length > 1 && GLUE[cur[cur.length - 1].toLowerCase()]) {
      var moved = cur.pop();
      lines.push(cur.join(' '));
      cur = [moved, word];
    } else {
      lines.push(cur.join(' '));
      cur = [word];
    }
  });
  if (cur.length) lines.push(cur.join(' '));
  var fixed = [];
  for (var i = 0; i < lines.length; i++) {
    var parts = lines[i].split(' ');
    if (i < lines.length - 1 && parts.length > 1 && GLUE[parts[parts.length - 1].toLowerCase()]) {
      var glue = parts.pop();
      fixed.push(parts.join(' '));
      lines[i + 1] = glue + ' ' + lines[i + 1];
    } else {
      fixed.push(lines[i]);
    }
  }
  return fixed;
}

function shortWhen(value) {
  var d = asDate(value);
  if (d) return d.getDate() + ' ' + MON3[d.getMonth()];
  var m = String(value || '').match(/^(\d{1,2})\s+(\S+)/);
  if (!m) return String(value || '');
  return m[1] + ' ' + (m[2].length <= 3 ? m[2] : m[2].slice(0, 3));
}

function rgb(r, g, b) {
  return { rgbColor: { red: r / 255, green: g / 255, blue: b / 255 } };
}

function telegramHtml(post, adminDeadline) {
  post.missingRates = [];
  function visible(line) {
    return escapeHtml(withRub(line, post.missingRates));
  }
  var out = ['<b>' + visible(post.title) + '</b>'];

  if (post.essence.length) {
    out.push('');
    post.essence.forEach(function (line) { out.push(visible(line)); });
  }
  out.push('');
  out.push('<b>Рекомендательное письмо:</b> ' + visible(post.recommendation || '[рекомендация]'));
  var deadline = adminDeadline || post.deadline;
  var intake = openIntakeText_(post.deadlineText);
  if (deadline) {
    var nudge = adminDeadline ? '' : earlyNudge(deadline);
    var displayedDeadline = adminDeadline ? deadlineLabel(deadline) : post.deadlineText || deadlineLabel(deadline);
    if (post.deadlineText && asDate(post.deadlineText) && isoDate(post.deadlineText) == isoDate(deadline)) {
      displayedDeadline = post.deadlineText;
    }
    out.push('');
    out.push(nudge || '<b>Дедлайн подачи:</b> ' + visible(displayedDeadline));
  } else if (intake) {
    out.push('', '<b>' + intake + '</b>');
  }

  var place = [];
  if (post.dates) place.push('📅 ' + visible(post.dates));
  if (post.where) place.push('📍 ' + visible(post.where));
  if (place.length) {
    out.push('');
    out.push('<blockquote>' + place.join('\n') + '</blockquote>');
  }

  function moneySection(label, lines) {
    out.push('');
    out.push('<b>' + label + '</b>');
    lines.forEach(function (line) { out.push(visible(line.replace(/^[-•]\s+/, '• '))); });
  }
  if (post.terms.length) moneySection('Условия из заявки — разделите расходы и поддержку в Q', post.terms);
  if (post.expenses.length) moneySection('Ваши расходы', post.expenses);
  if (post.support.length) moneySection('Стипендия и поддержка', post.support);

  if (post.visa) {
    out.push('');
    out.push('🛂 ' + visible(post.visa));
  }

  if (adminDeadline !== undefined && post.missingRates.length) {
    out.push('Нет курса для ' + post.missingRates.join(', ') + '. Публикация приостановлена.');
  }
  var links = [];
  if (/^https?:\/\//.test(post.site)) links.push('<a href="' + escapeHtml(post.site) + '">Сайт</a>');
  if (/^https?:\/\//.test(post.visaUrl)) links.push('<a href="' + escapeHtml(post.visaUrl) + '">Про визу</a>');
  if (links.length) {
    out.push('');
    out.push('🔗 ' + links.join(' · '));
  }
  if (post.tags) {
    out.push('');
    out.push(escapeHtml(post.tags));
  }
  out.push('');
  out.push('Знаете школу, которой здесь нет? <a href="' + getFormLink() + '">Предложка</a>');

  return out.join('\n');
}

function parsePost(text) {
  var post = {
    title: '',
    essence: [],
    deadline: null,
    deadlineText: '',
    dates: '',
    where: '',
    recommendation: '',
    expenses: [],
    support: [],
    terms: [],
    visa: '',
    visaUrl: '',
    site: '',
    tags: ''
  };
  var mode = 'essence';

  String(text || '').split('\n').forEach(function (raw) {
    var line = raw.trim();
    if (!line || line.indexOf('Заявка от:') == 0) return;
    if (!post.title) {
      post.title = line;
      return;
    }
    if (line.charAt(0) == '#') {
      post.tags = line;
      mode = 'done';
      return;
    }
    if (line.indexOf('Рекомендательное письмо:') == 0) {
      post.recommendation = line.slice('Рекомендательное письмо:'.length).trim();
      mode = 'recommendation';
      return;
    }
    var section = line.match(/^(Ваши расходы|Стипендия и поддержка|Цена|Стоимость):\s*(.*)$/);
    if (section) {
      // В старом блоке «Цена» смешаны взносы и выплаты. Не угадываем их назначение.
      mode = section[1] == 'Ваши расходы' ? 'expenses' : section[1] == 'Стипендия и поддержка' ? 'support' : 'terms';
      if (section[2]) post[mode].push(section[2]);
      return;
    }
    if (line.indexOf('Срок:') == 0) {
      post.deadlineText = line.slice(5).trim();
      post.deadline = asDate(post.deadlineText);
      return;
    }
    if (line.indexOf('Даты:') == 0) {
      post.dates = line.slice(5).trim();
      return;
    }
    if (line.indexOf('Где:') == 0) {
      post.where = line.slice(4).trim();
      return;
    }
    if (line.indexOf('Виза:') == 0) {
      post.visa = line.slice(5).trim();
      mode = 'visa';
      return;
    }
    if (line.indexOf('Про визу:') == 0) {
      post.visaUrl = line.slice(9).trim();
      return;
    }
    if (line.indexOf('Сайт:') == 0) {
      post.site = line.slice(5).trim();
      return;
    }
    if (mode == 'recommendation') post.recommendation = (post.recommendation + ' ' + line).trim();
    else if (Array.isArray(post[mode])) post[mode].push(line);
  });

  return post;
}

function earlyNudge(date) {
  var n = daysLeft(date);
  if (n < 0 || n > 21) return '';
  var when = date.getDate() + ' ' + MONTHS[date.getMonth()];
  if (date.getFullYear() != new Date().getFullYear()) when += ' ' + date.getFullYear();
  if (n == 0) return '⏰ Последний день приёма — ' + when;
  return '⏰ Приём ещё ' + n + ' ' + daysWord(n) + ', до ' + when;
}

function daysLeft(date) {
  var now = new Date();
  var start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var end = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

function daysWord(n) {
  var n10 = n % 10;
  var n100 = n % 100;
  if (n10 == 1 && n100 != 11) return 'день';
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return 'дня';
  return 'дней';
}

var CURRENCY = {
  '€': 'EUR', 'евро': 'EUR', '$': 'USD', 'us$': 'USD', 'доллар': 'USD', 'доллара': 'USD', 'долларов': 'USD',
  '£': 'GBP', 'фунт': 'GBP', 'фунта': 'GBP', 'фунтов': 'GBP',
  'франк': 'CHF', 'франка': 'CHF', 'франков': 'CHF',
  '¥': 'JPY', 'иена': 'JPY', 'иены': 'JPY', 'иен': 'JPY', 'йен': 'JPY',
  'cn¥': 'CNY', 'rmb': 'CNY', 'юань': 'CNY', 'юаня': 'CNY', 'юаней': 'CNY',
  'hk$': 'HKD', 'a$': 'AUD', 'c$': 'CAD', 's$': 'SGD', 'nz$': 'NZD',
  '₩': 'KRW', '₹': 'INR', '₪': 'ILS', '₺': 'TRY', '₸': 'KZT', 'тенге': 'KZT',
  'zł': 'PLN', 'злотых': 'PLN', 'дирхамов': 'AED', 'дирхама': 'AED', 'дирхам': 'AED',
  'шекель': 'ILS', 'шекеля': 'ILS', 'шекелей': 'ILS', 'вон': 'KRW', '₴': 'UAH', '₫': 'VND',
  'kč': 'CZK', '฿': 'THB', 'бат': 'THB', 'батов': 'THB', 'r$': 'BRL'
};

// Не принимаем любое сокращение из трёх букв за валюту (2027 CET, 5 ECTS).
var moneyPattern_ = (function () {
  var codes = 'AUD AZN DZD AMD THB BHD BYN BOB BRL KRW HKD UAH DKK AED USD VND EUR EGP PLN JPY INR IRR CAD QAR CUP MMK GEL MDL NGN NZD TMT NOK OMR RON IDR ZAR SAR XDR RSD SGD KGS TJS BDT KZT MNT TRY UZS HUF GBP CZK SEK CHF ETB CNY ILS ISK MXN MYR PHP';
  var units = Object.keys(CURRENCY).concat(codes.split(' ')).sort(function (a, b) { return b.length - a.length; });
  var unit = '(' + units.join('|').replace(/\$/g, '\\$') + ')';
  var num = '(?:\\d{1,3}(?:[ .,\\u00a0\\u202f]\\d{3})+|\\d+)(?:[.,]\\d{1,2})?';
  // «€580 до 23 февраля» — одна цена, «от 100 до 200 EUR» — диапазон.
  function pair(separator) {
    return '(' + num + ')(?:\\s*(' + separator + ')\\s*(' + num + '))?';
  }
  var sep = '[–—/\\-]';
  var scale = '(?:\\s*(тыс\\.?|млн\\.?))?';
  return new RegExp('https?://\\S+|(?:' + unit + '\\s*' + pair(sep) + scale + '|' +
    pair(sep + '|до') + scale + '\\s*' + unit + ')(?![a-zа-яё0-9])', 'gi');
})();

function moneyNumber_(s) {
  var value = s.replace(/\s/g, '').replace(/[.,](?=\d{3}(?:[.,]|$))/g, '');
  return Number(value.replace(',', '.'));
}

function withRub(text, missing) {
  return String(text).replace(moneyPattern_, function (all, before, a, join, b, scale1, c, sep, d, scale2, after, offset, source) {
    if (!before && !after) return all; // Ссылка.
    if (offset && /[a-zа-яё0-9]/i.test(source[offset - 1])) return all;
    if (/^\s*\(\s*[≈~]?\s*[\d.,\s–—/-]+\s*(?:₽|руб)/i.test(source.slice(offset + all.length))) return all;
    var unit = before || after;
    var code = CURRENCY[unit.toLowerCase()] || unit.toUpperCase();
    var rate = rubRates(code)[code];
    if (!rate) {
      if (missing && missing.indexOf(code) == -1) missing.push(code);
      return all;
    }
    var scale = scale1 || scale2;
    if (scale) rate *= /^тыс/i.test(scale) ? 1000 : 1000000;
    var value = rubles(moneyNumber_(a || c) * rate);
    if (b || d) value += ((join || sep) == '/' ? '/' : '–') + rubles(moneyNumber_(b || d) * rate);
    return all + ' (≈' + value + ' ₽)';
  });
}

function rubles(amount) {
  if (amount > 0 && amount < 1) return 'менее 1';
  return String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

var executionRates_;

var checkedEcb_;

function rubRates(code) {
  if (!executionRates_) executionRates_ = timed_('Курсы валют', loadRubRates_);
  if (!executionRates_[code] && executionRates_.EUR && !checkedEcb_) {
    checkedEcb_ = true;
    timed_('Кросс-курсы ЕЦБ', function () { addEcbRates_(executionRates_); });
  }
  return executionRates_;
}

// Для отсутствующих у ЦБ валют (например, ILS) ЕЦБ даёт число единиц за евро.
function addEcbRates_(rates) {
  var cache = CacheService.getScriptCache();
  var key = 'ecb:' + Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd');
  try {
    var saved = cache.get(key);
    var perEuro = saved ? JSON.parse(saved) : {};
    if (!saved) {
      var response = UrlFetchApp.fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml');
      var root = XmlService.parse(response.getContentText()).getRootElement();
      var ns = XmlService.getNamespace('http://www.ecb.int/vocabulary/2002-08-01/eurofxref');
      root.getChild('Cube', ns).getChild('Cube', ns).getChildren('Cube', ns).forEach(function (node) {
        perEuro[node.getAttribute('currency').getValue()] = Number(node.getAttribute('rate').getValue());
      });
      cache.put(key, JSON.stringify(perEuro), 21600);
    }
    Object.keys(perEuro).forEach(function (code) {
      if (!rates[code] && perEuro[code] > 0) rates[code] = rates.EUR / perEuro[code];
    });
  } catch (err) {
    Logger.log('ЕЦБ: ' + err.message);
  }
}

function loadRubRates_() {
  var props = PropertiesService.getScriptProperties();
  var today = Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd');
  var saved = props.getProperty('RUB_RATES');
  if (props.getProperty('RUB_DAY') == today && saved) return JSON.parse(saved);

  try {
    var res = UrlFetchApp.fetch('https://www.cbr.ru/scripts/XML_daily.asp', { muteHttpExceptions: true });
    if (res.getResponseCode() != 200) throw new Error(String(res.getResponseCode()));
    var rates = {};
    XmlService.parse(res.getContentText('Windows-1251')).getRootElement().getChildren('Valute').forEach(function (node) {
      var code = node.getChildText('CharCode');
      var nominal = Number(node.getChildText('Nominal'));
      var value = Number(String(node.getChildText('Value')).replace(',', '.'));
      if (code && nominal && value) rates[code] = value / nominal;
    });
    if (!rates.EUR || !rates.USD) throw new Error('Неполный ответ ЦБ');
    props.setProperties({ RUB_RATES: JSON.stringify(rates), RUB_DAY: today });
    return rates;
  } catch (err) {
    Logger.log('ЦБ: ' + err.message);
    return {};
  }
}

function guessTags(data) {
  var tags = [];
  var format = cell(data, 'Формат');
  if (format.indexOf('онлайн') != -1) tags.push('#онлайн');
  
  var topics = cell(data, 'Тематика');
  if (topics) {
    topics.split(',').forEach(function (t) {
      var clean = t.trim().toLowerCase();
      if (clean == 'ml') tags.push('#ML');
      else if (clean == 'dl') tags.push('#DL');
      else if (clean == 'nlp') tags.push('#NLP');
      else if (clean == 'cv') tags.push('#CV');
      else if (clean == 'rl') tags.push('#RL');
      else if (clean == 'теория') tags.push('#теория');
      else if (clean == 'стажировка') tags.push('#стажировка');
    });
  }
  
  var name = cell(data, 'Название школы').toLowerCase();
  if (name.indexOf('вшэ') != -1 || name.indexOf('спб') != -1 || name.indexOf('москв') != -1) tags.push('#рф');
  
  return tags.join(' ');
}

function inThreeWeeks(d) {
  var start = new Date();
  start.setHours(0, 0, 0, 0);
  var end = new Date(start.getTime() + 21 * 24 * 60 * 60 * 1000);
  var day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return day >= start && day <= end;
}

function isoDate(value) {
  var d = asDate(value);
  if (!d) return '';
  var m = d.getMonth() + 1;
  var day = d.getDate();
  return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
}

function deadlineLabel(value) {
  var d = asDate(value);
  if (!d) return value ? String(value) : 'дата не указана';
  return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
}

function asDate(value) {
  if (value == null || value === '') return null;
  if (Object.prototype.toString.call(value) == '[object Date]' && !isNaN(value.getTime())) {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  if (typeof value == 'number' && isFinite(value)) {
    var n = Math.round(value);
    if (n > 20000 && n < 80000) return new Date(1899, 11, 30 + n);
    return null;
  }
  var s = String(value).trim();
  var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  var slash = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  if (slash) {
    var a = Number(slash[1]);
    var b = Number(slash[2]);
    var y = Number(slash[3]);
    if (a > 12) return new Date(y, b - 1, a);
    if (b > 12) return new Date(y, a - 1, b);
    return new Date(y, a - 1, b);
  }
  var named = s.match(/^(?:подать до\s+|дедлайн:\s+|до\s+)?(\d{1,2})\s+([а-яё]{3,})\.?\s+(\d{4})/i);
  if (!named) return null;
  var month = monthIndex(named[2]);
  if (month < 0) return null;
  return new Date(Number(named[3]), month, Number(named[1]));
}

function monthIndex(word) {
  var w = String(word).toLowerCase();
  var i;
  for (i = 0; i < MONTHS.length; i++) {
    if (MONTHS[i].indexOf(w) == 0 || w.indexOf(MONTHS[i]) == 0) return i;
  }
  for (i = 0; i < MONTHS.length; i++) {
    if (MONTHS[i].slice(0, 3) == w.slice(0, 3)) return i;
  }
  return -1;
}

function whoName(from) {
  if (!from) return 'неизвестно';
  if (from.username) return '@' + from.username;
  return from.first_name || String(from.id);
}

function postLink(channel, messageId) {
  var id = String(channel);
  if (id.charAt(0) == '@') return 'https://t.me/' + id.slice(1) + '/' + messageId;
  return 'https://t.me/c/' + id.replace(/^-100/, '').replace(/^-/, '') + '/' + messageId;
}

function firstLine(text) {
  return String(text || '').split('\n')[0];
}

function cell(data, key) {
  var v = data[key];
  if (v == null || v === '') return '';
  if (Object.prototype.toString.call(v) == '[object Date]') return deadlineLabel(v);
  return String(v);
}

function editAdmin(q, text) {
  tg('editMessageText', {
    chat_id: q.message.chat.id,
    message_id: q.message.message_id,
    text: text,
    disable_web_page_preview: false
  });
}

function sendPhotos_(chatId, photos, caption) {
  var payload = { chat_id: String(chatId) };
  if (photos.length == 1) {
    var cached = typeof photos[0] == 'string';
    payload.photo = cached ? photos[0] : photos[0].setName('cover.png');
    if (caption) {
      payload.caption = caption;
      payload.parse_mode = 'HTML';
    }
    return [cached ? tg('sendPhoto', payload) : tgRaw('sendPhoto', payload)];
  }
  var media = photos.map(function (photo, i) {
    if (typeof photo == 'string') return { type: 'photo', media: photo };
    payload['p' + i] = photo.setName('p' + i + '.png');
    return { type: 'photo', media: 'attach://p' + i };
  });
  payload.media = JSON.stringify(media);
  return tgRaw('sendMediaGroup', payload);
}

function tg(method, payload) {
  return tgFetch(method, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true
  });
}

function tgRaw(method, payload) {
  return tgFetch(method, { method: 'post', payload: payload, muteHttpExceptions: true });
}

function tgFetch(method, opts) {
  var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + need('TELEGRAM_BOT_TOKEN') + '/' + method, opts);
  var data = JSON.parse(res.getContentText());
  if (!data.ok) {
    var err = new Error(method + ': ' + data.description);
    err.telegramCode = data.error_code;
    throw err;
  }
  return data.result;
}

function mainSheet() {
  var ss = SpreadsheetApp.openById('1yVMcDJEkDsE3RGo-yT6Ln5YNHpQCh3q2qn6JwCNEQ6Y');
  // Telegram callbacks store row numbers from Form Responses 1, never from a sorted view.
  var sheet = ss.getSheetById(1179655649);
  if (!sheet || !headerMap(sheet)['Название школы']) throw new Error('Не найден исходный лист Form Responses 1.');
  return sheet;
}

function responseSheet(ss) {
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (headerMap(sheets[i])['Название школы']) return sheets[i];
  }
  return null;
}

function waitForSheet(ss) {
  for (var i = 0; i < 6; i++) {
    var sheet = responseSheet(ss);
    if (sheet) return sheet;
    Utilities.sleep(1000);
  }
  return null;
}

function ensureHeaders(sheet) {
  var map = headerMap(sheet);
  var col = Math.max(sheet.getLastColumn(), 1);
  if (!map['Название школы'] && sheet.getLastColumn() == 0) col = 0;
  EXTRA.forEach(function (name) {
    if (map[name]) return;
    col += 1;
    sheet.getRange(1, col).setValue(name);
    map[name] = col;
  });
}

// Кэш только на одно выполнение: перестановка колонок видна при следующем запуске.
var headersBySheet_ = new Map();

function headerMap(sheet) {
  if (headersBySheet_.has(sheet)) return headersBySheet_.get(sheet);
  var last = sheet.getLastColumn();
  var map = {};
  if (!last) return map;
  sheet.getRange(1, 1, 1, last).getValues()[0].forEach(function (h, i) {
    var name = String(h || '').trim();
    if (name && !map[name]) map[name] = i + 1;
  });
  headersBySheet_.set(sheet, map);
  return map;
}

function rowData(sheet, row) {
  var map = headerMap(sheet);
  var width = sheet.getLastColumn();
  var values = width ? sheet.getRange(row, 1, 1, width).getDisplayValues()[0] : [];
  return dataFromValues_(map, values);
}

function dataFromValues_(map, values) {
  var out = {};
  Object.keys(map).forEach(function (name) { out[name] = values[map[name] - 1]; });
  return out;
}

function put(sheet, row, values) {
  var map = headerMap(sheet);
  var names = Object.keys(values).filter(function (name) { return map[name]; });
  names.sort(function (a, b) { return map[a] - map[b]; });
  for (var i = 0; i < names.length;) {
    var start = map[names[i]];
    var block = [];
    while (i < names.length && map[names[i]] == start + block.length) block.push(values[names[i++]]);
    sheet.getRange(row, start, 1, block.length).setValues([block]);
  }
}

function dropTrigger(name) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() == name) ScriptApp.deleteTrigger(t);
  });
}

function slidesOn() {
  if (typeof Slides == 'undefined') {
    throw new Error('Включи Slides API: Сервисы, Google Slides API, Добавить.');
  }
}

function slidesCreate(title, w, h) {
  var body = {
    title: title,
    pageSize: { width: emu(w), height: emu(h) }
  };
  var res = UrlFetchApp.fetch('https://slides.googleapis.com/v1/presentations', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  var created = JSON.parse(res.getContentText());
  if (created.presentationId && created.pageSize) return created;
  return Slides.Presentations.create(body);
}

function emu(px) {
  return { magnitude: Math.round(px / 96 * 914400), unit: 'EMU' };
}

function pagePx(created) {
  var size = created.pageSize || {};
  return { w: unitPx(size.width) || 960, h: unitPx(size.height) || 540 };
}

function unitPx(dim) {
  if (!dim || !dim.magnitude) return 0;
  if (dim.unit == 'PT') return dim.magnitude * 96 / 72;
  return dim.magnitude / 914400 * 96;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function prop(key) {
  return PropertiesService.getScriptProperties().getProperty(key) || '';
}

function need(key) {
  var value = prop(key);
  if (!value) throw new Error('Нет свойства скрипта ' + key);
  return value;
}
