// Отдельный файл в проекте бота. Один раз запустить enableWatchAlerts от имени владельца.
function enableWatchAlerts() {
  need('TELEGRAM_BOT_TOKEN');
  need('ADMIN_CHAT_ID');
  var installed = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() == 'sendWatchAlerts';
  });
  if (!installed) ScriptApp.newTrigger('sendWatchAlerts').timeBased().everyHours(1).create();
  sendWatchAlerts();
}

function watchKey_(value) {
  return String(value || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[^а-яёa-z0-9]/g, '');
}

function watchNotices_(rows, base, today, sent) {
  var names = new Set(), sites = new Set();
  base.forEach(function (r) {
    if (r[0]) names.add(watchKey_(r[0]));
    if (r[1]) sites.add(watchKey_(r[1]));
  });
  var notices = [];
  var seen = new Set();
  rows.forEach(function (row, index) {
    var name = row[0], reason = row[3];
    if (!name || row[2] != 'Уточняем' || !row[1] || row[1] == '—') return;
    if (names.has(watchKey_(name)) || row.slice(4).some(function (url) {
      return url && sites.has(watchKey_(url));
    })) return;
    // В «Наблюдении» всегда день перед месяцем, независимо от локали книги.
    var parts = /^до (\d{2})\.(\d{2})\.(\d{4})$/.exec(row[1]);
    if (!parts) {
      Logger.log('Пропуск: неверный срок в «Наблюдении», B' + (index + 2));
      return;
    }
    var deadline = parts[3] + '-' + parts[2] + '-' + parts[1];
    var left = (Date.parse(deadline) - Date.parse(today)) / 86400000;
    if (left < 0 || left > 7 || !isFinite(left)) return;
    // Если пропустили запуск или нашли программу поздно, отправляем только ближайший порог.
    var stage = left <= 1 ? 1 : left <= 3 ? 3 : 7;
    var id = 'WATCH_NOTICE_' + deadline + '_' + contentHash_(name.trim().toLowerCase());
    if (seen.has(id) || (sent[id] && Number(sent[id]) <= stage)) return;
    seen.add(id);
    var when = left == 0 ? 'Сегодня' : left == 1 ? 'Завтра' : 'Через ' + left + (left < 5 ? ' дня' : ' дней');
    var text = when + ' (' + row[1].slice(3) + ') — ' + name.slice(0, 300) + '\n' + reason.slice(0, 1200);
    if (/^https?:\/\/\S+$/.test(row[4]) && row[4].length <= 1000) text += '\n' + row[4];
    notices.push({ id: id, stage: String(stage), left: left, text: text });
  });
  return notices.sort(function (a, b) { return a.left - b.left; });
}

function sendWatchAlerts(e) {
  var now = new Date();
  // Не будить админов в полночь. Ручной запуск проверяет сроки сразу.
  if (e && e.triggerUid && Number(Utilities.formatDate(now, 'Europe/Moscow', 'H')) < 9) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var today = Utilities.formatDate(now, 'Europe/Moscow', 'yyyy-MM-dd');
    var props = PropertiesService.getScriptProperties();
    var sent = props.getProperties();
    Object.keys(sent).forEach(function (key) {
      var old = /^WATCH_NOTICE_(\d{4}-\d{2}-\d{2})_/.exec(key);
      if (old && old[1] < today) props.deleteProperty(key);
    });
    var main = mainSheet();
    var book = main.getParent();
    var sheet = book.getSheetById(1939455404);
    if (!sheet || sheet.getName() != 'Наблюдение') throw new Error('Не найден лист «Наблюдение»');
    var rows = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 8).getDisplayValues();
    if (rows.shift().slice(0, 5).join('|') != 'Программа / источник|Срок подачи|Статус|Что нужно уточнить|Сайт') {
      throw new Error('Проверьте заголовки листа «Наблюдение»');
    }
    var base = main.getLastRow() > 1 ? main.getRange(2, 2, main.getLastRow() - 1, 2).getDisplayValues() : [];
    var notices = watchNotices_(rows, base, today, sent);
    if (!notices.length) {
      Logger.log('Наблюдение: новых предупреждений нет.');
      return;
    }
    var admin = need('ADMIN_CHAT_ID');
    if (admin == prop('CHANNEL_ID') || tg('getChat', { chat_id: admin }).type == 'channel') {
      throw new Error('Для предупреждений нужен чат админов, а не канал');
    }
    var header = 'Близкий дедлайн: нужна проверка до публикации\n' + book.getUrl() + '#gid=' + sheet.getSheetId();
    // Одна подборка за запуск. Остальные попадут в следующий опрос без повторов.
    var text = header, receipts = {};
    for (var i = 0; i < notices.length; i++) {
      var notice = notices[i];
      if (text.length + notice.text.length + 2 > 4000) break;
      text += '\n\n' + notice.text;
      receipts[notice.id] = notice.stage;
    }
    var message = tg('sendMessage', { chat_id: admin, text: text, disable_web_page_preview: true });
    if (!message || !message.message_id) throw new Error('Telegram не подтвердил отправку предупреждения');
    // Ошибка Telegram не должна помечать предупреждения отправленными.
    props.setProperties(receipts);
    Logger.log('Наблюдение: отправлено админам: ' + Object.keys(receipts).length + ', сообщение № ' + message.message_id);
  } finally {
    lock.releaseLock();
  }
}
