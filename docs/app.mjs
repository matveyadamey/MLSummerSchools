import { icon, setupAppearance } from './appearance.mjs?v=2';
import { actions, esc, row, story } from './program.mjs?v=2';
import { fitsDates, programPeriods } from './periods.mjs';
import { calendarHTML, fullDate, monthAt, today } from './calendar.mjs';
import { API_BASE } from './runtime-config.mjs?v=4';
import { favoriteStore } from './favorites.mjs';

const $ = selector => document.querySelector(selector);
const headings = { catalog: 'Ближайшие дедлайны', calendar: 'Календарь дедлайнов', saved: 'Избранное', waiting: 'Ждём набор', archive: 'Прошедшие наборы' };
const notes = {
  waiting: 'Здесь программы без объявленного срока и будущие сезоны. Условия нового набора могут измениться.',
  calendar: 'Число рядом с датой — количество дедлайнов. Выберите день, чтобы увидеть программы.',
  saved: 'Закладки хранятся в этом браузере.',
  archive: 'Опубликованные программы, срок подачи на которые прошёл.',
};
const levelNames = { b: 'Бакалавриат · все курсы', ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(i => [`b${i}`, `Бакалавриат · ${i} курс`])), m: 'Магистратура', p: 'Аспирантура' };
const filters = [
  ['levels', 'Образование', 'education'], ['countries', 'Страна', 'pin'],
  ['subjects', 'Тематика', 'topic'], ['funding', 'Финансирование', 'funds'], ['mode', 'Формат', 'mode'],
];
const normalize = text => text.toLowerCase().replaceAll('ё', 'е');
const selected = new Map(filters.map(([field]) => [field, new Set()]));
const favorites = favoriteStore(localStorage);
const { saved } = favorites;
const sessionKey = 'ml.session';
const apiPattern = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
const requestedApi = new URLSearchParams(location.search).get('api') || '';
const localApi = ['localhost', '127.0.0.1'].includes(location.hostname) && apiPattern.test(requestedApi) ? requestedApi : '';
let apiBase = apiPattern.test(API_BASE) ? API_BASE : localApi;
let session = localStorage.getItem(sessionKey) || '';
let programs, current, view, kind = '', query = '', descending = false;
let dateFrom = '', dateTo = '';
let loginTimer, syncTimer, syncing;
let lastSync = 0, retryDelay = 3000, syncError = '', saveError = '';
let sessionExpiresAt = '', sessionMessage = '', expiredNotice = '';
let sessionRenewalAvailable = false;
let now = today(), month = monthAt(now), selectedDay = '';

function bindFilters() {
  for (const [field, title, symbol] of filters) {
    const values = field === 'levels' ? Object.keys(levelNames) :
      [...new Set(programs.flatMap(p => p[field] || []))].sort((a, b) => a.localeCompare(b, 'ru'));
    const choices = values.map(value => `<label><input type="checkbox" value="${esc(value)}">${esc(levelNames[value] || value)}</label>`);
    $('#filters').insertAdjacentHTML('beforeend', `<button class="btn filter" id="filter-${field}" popovertarget="${field}">${icon(symbol)}${title}${icon('down')}</button>
      <div id="${field}" popover class="popover" aria-label="${title}">${choices.join('')}</div>`);
    const menu = $('#' + field);
    menu.addEventListener('change', ({target}) => {
      const set = selected.get(field);
      if (target.checked) set.add(target.value); else set.delete(target.value);
      if (field === 'levels' && target.checked && target.value.startsWith('b')) {
        for (const value of set) {
          if (value.startsWith('b') && (value === 'b') !== (target.value === 'b')) {
            set.delete(value);
            menu.querySelector(`[value="${value}"]`).checked = false;
          }
        }
      }
      updateFilters();
    });
  }
  $('#dates').oninput = updateFilters;
  $('#clear-dates').onclick = clearDates;
  $('#selected').onclick = e => {
    const chip = e.target.closest('button');
    if (!chip) return;
    const { field, value } = chip.dataset;
    if (!field) return clearFilters();
    if (field === 'dates') return clearDates();
    selected.get(field).delete(value);
    document.getElementById(field).querySelector(`input[value="${CSS.escape(value)}"]`).checked = false;
    updateFilters();
  };
  $('#kind').onclick = e => {
    if (e.target.dataset.kind === undefined) return;
    kind = e.target.dataset.kind;
    updateFilters();
  };
  $('#search').oninput = e => { query = normalize(e.target.value.trim()); updateFilters(); };
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !current && !e.target.matches('input')) {
      e.preventDefault();
      $('#search').focus();
    }
  });
  $('#sort').onclick = () => {
    descending = !descending;
    render();
  };
}

function clearDates() {
  $('#date-from').value = $('#date-to').value = '';
  updateFilters();
}

function clearFilters() {
  for (const values of selected.values()) values.clear();
  document.querySelectorAll('#filters input[type=checkbox]').forEach(input => { input.checked = false; });
  kind = query = $('#search').value = '';
  clearDates();
}

function updateFilters() {
  const chips = [];
  dateFrom = $('#date-from').value;
  dateTo = $('#date-to').value;
  $('#filter-dates').classList.toggle('active', !!(dateFrom || dateTo));
  $('#date-error').hidden = !dateFrom || !dateTo || dateFrom <= dateTo;
  if (dateFrom || dateTo) {
    const from = dateFrom ? `с ${fullDate(dateFrom)}` : '';
    const to = dateTo ? `по ${fullDate(dateTo)}` : '';
    chips.push(`<button data-field="dates">Проведение: ${from} ${to} ${icon('x')}</button>`);
  }
  for (const [field, values] of selected) {
    $('#filter-' + field).classList.toggle('active', !!values.size);
    for (const value of values) {
      chips.push(`<button data-field="${field}" data-value="${esc(value)}">${esc(levelNames[value] || value)} ${icon('x')}</button>`);
    }
  }
  if (chips.length || query || kind) chips.push('<button class="reset">Сбросить всё</button>');
  $('#selected').innerHTML = chips.join('');
  $('#education-note').hidden = !selected.get('levels').size;
  document.querySelectorAll('[data-kind]').forEach(button => button.setAttribute('aria-pressed', button.dataset.kind === kind));
  selectedDay = '';
  render();
}

function matches(p) {
  if (query && !p.search.includes(query)) return false;
  if (kind && p.kind !== kind && p.kind !== 'Школа и стажировка') return false;
  if (dateFrom || dateTo) {
    p.periods ??= programPeriods(p.description?.dates || p.dates_place || '');
    if (!fitsDates(p.periods, dateFrom, dateTo, kind)) return false;
  }
  for (const [field, values] of selected) {
    if (!values.size) continue;
    if (field === 'mode' ? !values.has(p.mode) : !p[field]?.some(value => values.has(value))) return false;
  }
  return true;
}

function inView(p) {
  const expired = p.deadline && p.deadline < now;
  switch (view) {
    case 'saved': return saved.has(p.id);
    case 'archive': return expired;
    case 'waiting': return p.waiting;
    case 'calendar': return p.deadline && !expired;
    default: return !p.waiting && !expired;
  }
}

function render() {
  let items = programs.filter(p => inView(p) && matches(p));
  $('#saved-count').textContent = programs.filter(p => saved.has(p.id)).length || '';
  $('#heading').textContent = headings[view];
  const note = view === 'saved' && session ? 'Избранное связано с вашим аккаунтом Telegram.' : notes[view];
  $('#explanation').hidden = !note;
  $('#explanation').textContent = note || '';
  const calendar = view === 'calendar';
  $('#calendar').hidden = !calendar;
  $('#sort').hidden = calendar;
  if (calendar) {
    $('#calendar').innerHTML = calendarHTML(month, now, selectedDay, items);
    items = items.filter(p => selectedDay ? p.deadline === selectedDay : p.deadline.startsWith(month.slice(0, 7)));
  } else {
    const alphabetic = view === 'waiting';
    $('#sort span').textContent = alphabetic ? (descending ? 'От Я до А' : 'От А до Я') : (descending ? 'Сначала поздние' : 'Сначала ближайшие');
    $('#sort').setAttribute('aria-label', 'Сортировка: ' + $('#sort span').textContent);
    $('#sort').setAttribute('aria-pressed', descending);
    if (alphabetic) items.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    if (descending) items.reverse();
  }
  $('#count').textContent = items.length;
  const showDates = !!(dateFrom || dateTo);
  $('#programs').innerHTML = items.map(p => row(p, now, saved.has(p.id), showDates)).join('');
  $('#empty').hidden = !!items.length;
  if (!items.length) {
    const filtered = !!$('#selected').childElementCount;
    $('#empty').innerHTML = filtered ? '<h3>Нет совпадений</h3><button class="btn">Сбросить фильтры</button>' :
      view === 'saved' ? '<h3>Здесь появятся ваши программы</h3>Нажмите на закладку в каталоге.' :
      calendar ? '<h3>В этом месяце нет предстоящих дедлайнов</h3>Перейдите к другому месяцу.' : '<h3>Здесь пока нет программ</h3>';
    if (filtered) $('#empty button').onclick = clearFilters;
  }
}

async function apiRequest(action, options = {}) {
  if (!apiBase) throw new Error('API не настроен');
  const [name, query = ''] = action.split('&', 2);
  const url = `${apiBase}${apiBase.includes('?') ? '&' : '?'}action=${encodeURIComponent(name)}${query ? '&' + query : ''}`;
  const request = {...options};
  if (request.body && !request.headers) request.headers = {'Content-Type': 'text/plain;charset=UTF-8'};
  const response = await fetch(url, {...request, signal: AbortSignal.timeout(30000)});
  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw Object.assign(new Error(result.error || 'Ошибка синхронизации'), {code: result.code});
  }
  return result;
}

function sessionWarning() {
  const expires = Date.parse(sessionExpiresAt);
  if (!Number.isFinite(expires)) return '';
  const days = Math.ceil((expires - Date.now()) / 86400000);
  if (days > 7 || days <= 0) return '';
  const until = new Date(expires).toLocaleString('ru-RU', {timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'});
  return `Синхронизация на этом устройстве закончится ${until} МСК. Продлите её через Telegram.`;
}

function setSession(token, expiresAt, message, owner = '') {
  clearTimeout(syncTimer);
  lastSync = 0;
  retryDelay = 3000;
  expiredNotice = syncError = saveError = '';
  session = token;
  sessionExpiresAt = expiresAt;
  sessionMessage = message;
  sessionRenewalAvailable = !!token && !!owner;
  favorites.connect(!!token, owner);
  if (token) localStorage.setItem(sessionKey, token);
  else {
    localStorage.removeItem(sessionKey);
    localStorage.removeItem('ml.saved');
  }
  refreshSaved();
}

function expireSession(token) {
  if (token !== session || token !== localStorage.getItem(sessionKey)) return;
  setSession('', '', 'Сессия истекла. Войдите в тот же аккаунт Telegram, чтобы вернуть избранное и отправить отложенные изменения.');
  expiredNotice = sessionMessage;
  updateSyncNotice();
  if ($('#account-dialog').open) accountView();
}

async function sessionRequest(action, fields = {}) {
  const token = session;
  try {
    return await apiRequest(action, {method: 'POST', body: JSON.stringify({session: token, ...fields})});
  } catch (error) {
    if (error.code === 'session_expired') expireSession(token);
    throw error;
  }
}

function refreshSaved() {
  render();
  if (current) updateSaveButton();
  updateSyncNotice();
}

function updateSyncNotice() {
  const warning = session ? sessionWarning() : '';
  const message = [syncError, saveError, warning, expiredNotice].filter(Boolean).join(' ');
  const notice = $('#sync-notice');
  notice.hidden = !message;
  $('#sync-notice span').textContent = message;
  $('#sync-notice button').textContent = syncError ? 'Повторить' : expiredNotice ? 'Войти' : warning ? 'Продлить' : 'Закрыть';
  $('#detail-sync').hidden = !message;
  $('#detail-sync').textContent = message;
  if ($('#account-sync')) {
    $('#account-sync').textContent = message || (favorites.next ? 'Отправляем изменения…' : 'Избранное синхронизировано');
    $('#account-sync').className = message ? 'sync-warning' : 'sync-cloud-status';
    $('#account-count').textContent = saved.size;
    $('#session-renew').hidden = !sessionRenewalAvailable;
    $('#import-guest').hidden = !favorites.account || !favorites.guests().length || !!favorites.next;
  }
}

async function exchangeFavorites(token) {
  do {
    if (session !== token || localStorage.getItem(sessionKey) !== token) return;
    const change = favorites.next;
    const result = change
      ? await sessionRequest(change.add ? 'favorite_add' : 'favorite_remove', {
        ids: change.ids, operation: change.operation, account: favorites.account,
      })
      : await sessionRequest('favorite_sync');
    if (session !== token || localStorage.getItem(sessionKey) !== token) return;
    const changed = change || saved.size !== result.ids.length || result.ids.some(id => !saved.has(id));
    favorites.accept(result, change);
    if (change?.add && change.ids.some(id => !result.ids.includes(id))) {
      saveError = 'Не все закладки добавлены: программы нет в каталоге или достигнут лимит в 200 закладок.';
    }
    sessionExpiresAt = result.expires_at;
    sessionRenewalAvailable = result.renewal === true;
    lastSync = Date.now();
    syncError = '';
    retryDelay = 3000;
    if (changed) refreshSaved();
    else updateSyncNotice();
  } while (favorites.next);
}

async function syncFavorites() {
  if (!session || !apiBase) return;
  if (syncing) return syncing;
  clearTimeout(syncTimer);
  const token = session;
  const exchange = () => exchangeFavorites(token);
  syncing = (navigator.locks ? navigator.locks.request('ml.sync', exchange) : exchange())
    .catch(() => {
      if (token !== session) return;
      syncError = favorites.next
        ? 'Изменения сохранены только на устройстве. Повторим отправку автоматически.'
        : 'Не удалось обновить избранное. Повторим автоматически.';
      updateSyncNotice();
    }).finally(() => {
      syncing = null;
      if (!session) return;
      if (token !== session) return void syncFavorites();
      if (syncError) {
        syncTimer = setTimeout(syncFavorites, retryDelay);
        retryDelay = Math.min(60000, retryDelay * 2);
      } else if (favorites.next) syncFavorites();
    });
  return syncing;
}

async function renewSession() {
  const token = session;
  const box = $('#account-content');
  box.innerHTML = '<p role="status">Отправляем код в Telegram…</p>';
  try {
    const result = await sessionRequest('favorite_renew_start');
    if (token !== session || !$('#account-dialog').open) return;
    const until = new Date(result.expires_at).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
    box.innerHTML = `<form id="renew-form" class="sync-intro">
      <span class="sync-kicker">Продление на 30 дней</span>
      <h3>Подтвердите продление</h3>
      <p>Введите последний код от бота ML Schools в Telegram. Он действует до ${until} по вашему времени.</p>
      <label for="renew-code">Код из Telegram</label>
      <input id="renew-code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" maxlength="8" required placeholder="8 цифр">
      <p id="renew-error" role="alert" class="sync-error" hidden></p>
      <button class="btn primary" type="submit">Подтвердить продление</button>
      <button class="btn" type="button" id="renew-back">Назад</button>
      <p class="sync-footnote">Не пришёл код? Вернитесь назад и запросите новый через минуту.</p>
    </form>`;
    $('#renew-back').onclick = () => accountView();
    $('#renew-code').focus();
    $('#renew-form').onsubmit = confirmRenewal;
  } catch (error) {
    if (token === session) accountView(error.message);
  }
}

async function confirmRenewal(event) {
  event.preventDefault();
  const token = session;
  const form = event.currentTarget;
  const input = $('#renew-code');
  const errorBox = $('#renew-error');
  errorBox.hidden = true;
  for (const control of form.elements) control.disabled = true;
  try {
    const result = await sessionRequest('favorite_renew_confirm', {code: input.value});
    if (token !== session || token !== localStorage.getItem(sessionKey)) return;
    setSession(result.session, result.expires_at, '', favorites.account);
    accountView('Синхронизация продлена на 30 дней.');
    syncFavorites();
  } catch (error) {
    if (!form.isConnected) return;
    for (const control of form.elements) control.disabled = false;
    errorBox.textContent = error.message;
    errorBox.hidden = false;
    input.select();
  }
}

function toggleSaved(id) {
  saveError = '';
  if (session !== (localStorage.getItem(sessionKey) || '') || (session && !favorites.account)) {
    saveError = 'Закладка не изменена. Повторите после подключения к аккаунту.';
  } else {
    favorites.queue([id], !saved.has(id));
  }
  refreshSaved();
  if (!current) $(`[data-save="${id}"]`)?.focus({preventScroll: true});
  if (session) syncFavorites();
}

function updateSaveButton() {
  const on = saved.has(current.id);
  $('#save').setAttribute('aria-pressed', on);
  $('#save').setAttribute('aria-label', on ? 'Убрать из избранного' : 'В избранное');
}

function showStory(p) {
  current = p;
  $('#story').innerHTML = story(p, now);
  $('#detail-actions').innerHTML = actions(p);
  $('#share span').textContent = 'Скопировать ссылку';
  updateSaveButton();
  $('#detail').showModal();
  $('#story').scrollTop = 0;
  document.title = p.title + ' — ML Schools';
}

function navigate() {
  const route = location.hash.slice(1);
  const program = route.startsWith('program/');
  const next = Object.hasOwn(headings, route) ? route : program && view ? view : 'catalog';
  if (next !== view) {
    view = next;
    document.querySelectorAll('nav a').forEach(a => {
      if (a.dataset.view === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    descending = view === 'archive';
    selectedDay = '';
    if (view === 'calendar') month = monthAt(programs.find(p => inView(p) && matches(p))?.deadline || now);
    render();
  }
  if (program) {
    const p = programs.find(p => route === 'program/' + p.id);
    if (p) return showStory(p);
    $('#explanation').hidden = false;
    $('#explanation').textContent = 'Программа больше не представлена в каталоге.';
  }
  if (current) {
    $('#detail').close();
    current = null;
  } else if (route) window.scrollTo(0, 0);
  document.title = headings[view] + ' — ML Schools';
}

function accountView(message = sessionMessage) {
  clearTimeout(loginTimer);
  const box = $('#account-content');
  if (!apiBase) {
    box.innerHTML = `<div class="sync-empty">
      <div class="sync-visual sync-visual-local" aria-hidden="true">
        <div class="sync-orbit orbit-one"></div>
        <div class="sync-orbit orbit-two"></div>
        <div class="sync-mark">${icon('bookmark')}</div>
      </div>
      <span class="sync-kicker">Только на этом устройстве</span>
      <h3>Избранное уже сохранено</h3>
      <p>Сайт работает в гостевом режиме. Закладки остаются в этом браузере и не требуют регистрации.</p>
      <div class="sync-local-card">
        <div class="sync-local-copy"><span class="sync-live-dot"></span><b>Локальное избранное</b><span>сохранено в браузере</span></div>
        <strong>${saved.size}</strong>
        <span>${saved.size === 1 ? 'программа' : saved.size >= 2 && saved.size <= 4 ? 'программы' : 'программ'}</span>
      </div>
      <div class="sync-benefits">
        <div><span class="sync-benefit-icon">${icon('check')}</span><span><b>Без аккаунта</b><small>Можно пользоваться сразу</small></span></div>
        <div><span class="sync-benefit-icon">${icon('bookmark')}</span><span><b>Сохранение на устройстве</b><small>Данные не уходят в сеть</small></span></div>
      </div>
      <p class="sync-footnote">Синхронизация между устройствами будет доступна после подключения Telegram.</p>
    </div>`;
  } else if (session) {
    box.innerHTML = `<div class="sync-connected">
      <div class="sync-visual sync-visual-connected" aria-hidden="true">
        <div class="sync-orbit orbit-one"></div>
        <div class="sync-orbit orbit-two"></div>
        <div class="sync-mark">${icon('check')}</div>
      </div>
      <span class="sync-kicker">Telegram</span>
      <h3>Ваше избранное</h3>
      <div class="sync-stat">Закладок: <strong id="account-count"></strong></div>
      <div id="account-sync" role="status"></div>
      <button class="btn sync-renew" id="import-guest" hidden>Добавить гостевые закладки в этот аккаунт</button>
      <button class="btn primary sync-renew" id="session-renew" hidden>Продлить на 30 дней через Telegram</button>
      <button class="btn sync-logout" id="logout">Выйти из синхронизации</button>${message ? `<p class="sync-message" role="status">${esc(message)}</p>` : ''}
    </div>`;
    updateSyncNotice();
    $('#session-renew').onclick = renewSession;
    $('#import-guest').onclick = () => {
      favorites.queue(favorites.guests().slice(0, 200), true, true);
      refreshSaved();
      syncFavorites();
    };
    $('#logout').onclick = async () => {
      const token = session;
      try { await sessionRequest('favorite_logout'); }
      catch (error) {
        if (session === token) accountView('Не удалось выйти. Проверьте соединение и повторите.');
        return;
      }
      if (session !== token || localStorage.getItem(sessionKey) !== token) return;
      setSession('', '', 'Вы вышли.');
      accountView();
    };
  } else {
    box.innerHTML = `<div class="sync-intro">
      <div class="sync-visual" aria-hidden="true">
        <div class="sync-orbit orbit-one"></div>
        <div class="sync-orbit orbit-two"></div>
        <div class="sync-mark telegram-mark">${icon('telegram')}</div>
      </div>
      <span class="sync-kicker">Telegram · без пароля</span>
      <h3>Избранное на всех устройствах</h3>
      <p>Подключите Telegram — и закладки будут доступны на телефоне и компьютере.</p>

    </div>
    <ol class="sync-steps">
      <li><b>Нажмите кнопку</b><span>Откроется Telegram с готовым подтверждением.</span></li>
      <li><b>Нажмите Start</b><span>Бот подтвердит подключение автоматически.</span></li>
      <li><b>Готово</b><span>Загрузятся закладки вашего аккаунта. Гостевые можно добавить отдельно.</span></li>
    </ol>
    <div id="login-state" class="sync-state" aria-live="polite">${esc(message || 'Нажмите кнопку, чтобы начать.')}</div>
    <button class="btn primary sync-start" id="login-start">${icon('telegram')}Подключить Telegram</button>
    <p class="sync-footnote">Не запрашиваем пароль, номер телефона или доступ к чатам.</p>`;
    $('#login-start').onclick = startLogin;
  }
}
async function startLogin() {
  const state = $('#login-state');
  const button = $('#login-start');
  button.disabled = true;
  state.innerHTML = '<span class="sync-spinner"></span> Создаём одноразовый код…';
  try {
    const result = await apiRequest('favorite_auth_start');
    if (!result.bot_url) throw new Error('Ссылка на Telegram недоступна.');
    const botLink = result.bot_url + (result.bot_url.includes('?') ? '&' : '?') +
      'start=' + encodeURIComponent(result.code);
    state.innerHTML = `<p class="sync-wait"><span class="sync-spinner"></span> Нажмите кнопку — Telegram откроется с готовым кодом.</p>
      <a class="btn sync-telegram" href="${esc(botLink)}" target="_blank" rel="noopener noreferrer">${icon('telegram')}Открыть Telegram</a>`;
    button.innerHTML = `${icon('telegram')}Открыть Telegram`;
    button.disabled = false;
    button.onclick = () => { window.open(botLink, '_blank', 'noopener,noreferrer'); };
    const check = async () => {
      try {
        const status = await apiRequest('favorite_auth_status&login_id=' + encodeURIComponent(result.login_id));
        if (status.status === 'linked' && status.session) {
          setSession(status.session, status.expires_at, '', status.account);
          await syncFavorites();
          if ($('#account-dialog').open && session === status.session) accountView();
        } else loginTimer = setTimeout(check, 2000);
      } catch (error) {
        state.innerHTML = `<p class="sync-error" role="status">${esc(error.message)}</p>`;
        button.disabled = false;
      }
    };
    check();
  } catch (error) {
    state.innerHTML = `<p class="sync-error" role="status">${esc(error.message)}</p>`;
    button.disabled = false;
  }
}

function bindNavigation() {
  window.addEventListener('hashchange', navigate);
  $('#programs').onclick = e => {
    const button = e.target.closest('[data-save]');
    if (button) return toggleSaved(button.dataset.save);
    const link = e.target.closest('.open-card');
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    history.pushState({fromList: true}, '', link.hash);
    navigate();
  };
  $('#calendar').onclick = e => {
    const target = e.target.closest('button');
    if (!target) return;
    const { offset, day } = target.dataset;
    if (offset !== undefined) month = offset === '0' ? monthAt(now) : monthAt(month, Number(offset));
    selectedDay = day && day !== selectedDay ? day : '';
    render();
  };
  const close = () => {
    if (history.state?.fromList) history.back();
    else {
      history.replaceState(null, '', '#' + view);
      navigate();
    }
  };
  $('#close').onclick = close;
  $('#detail').oncancel = e => { e.preventDefault(); close(); };
  $('#detail').onclick = e => { if (e.target === $('#detail') && e.clientX < e.target.getBoundingClientRect().left) close(); };
  $('#save').onclick = () => toggleSaved(current.id);
  $('#share').onclick = async () => {
    const url = location.origin + location.pathname + location.hash;
    try {
      await navigator.clipboard.writeText(url);
      $('#share span').textContent = 'Ссылка скопирована';
    } catch { window.prompt('Скопируйте ссылку', url); }
  };
  window.addEventListener('storage', event => {
    if (event.key === sessionKey || !event.key) {
      session = localStorage.getItem(sessionKey) || '';
      favorites.connect(!!session, localStorage.getItem('ml.account') || '');
      sessionExpiresAt = sessionMessage = expiredNotice = syncError = saveError = '';
      sessionRenewalAvailable = false;
      lastSync = 0;
      refreshSaved();
      if ($('#account-dialog').open) accountView();
      syncFavorites();
    } else if (favorites.owns(event.key) || event.key === 'ml.account') {
      favorites.load();
      refreshSaved();
    }
  });
  const resume = () => {
    if (!document.hidden && (favorites.next || Date.now() - lastSync > 5000)) syncFavorites();
  };
  window.addEventListener('online', resume);
  window.addEventListener('focus', resume);
  document.addEventListener('visibilitychange', resume);
  $('#account').onclick = async () => {
    $('#account-content').innerHTML = '<p role="status">Обновляем избранное…</p>';
    $('#account-dialog').showModal();
    await syncFavorites();
    if ($('#account-dialog').open) accountView();
  };
  $('#sync-notice button').onclick = () => {
    if (syncError) syncFavorites();
    else if (!session || sessionWarning()) $('#account').click();
    else { saveError = ''; updateSyncNotice(); }
  };
  $('#account-close').onclick = () => { clearTimeout(loginTimer); $('#account-dialog').close(); };
}

async function init() {
  setupAppearance();
  let data;
  try {
    const response = await fetch('data/programs.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(response.statusText);
    data = await response.json();
  } catch {
    $('#empty').hidden = false;
    $('.tools').hidden = $('#results .section-bar').hidden = true;
    $('#updated').textContent = 'Нет связи с каталогом';
    $('#empty').innerHTML = 'Данные не загрузились. <a href="./">Попробовать снова</a>';
    return;
  }
  programs = data.programs;
  for (const p of programs) {
    p.search = normalize([p.title, p.topics, p.countries, p.subjects, p.dates_place, ...Object.values(p.description || {}), p.kind, p.url].join(' '));
  }
  $('#updated').textContent = 'Обновлено ' + fullDate(data.generated_at);
  $('#updated').dateTime = data.generated_at;
  bindFilters();
  bindNavigation();
  navigate();
  syncFavorites();
  setInterval(() => {
    if (!document.hidden && session) {
      updateSyncNotice();
      syncFavorites();
    }
    const date = today();
    if (now !== date) {
      now = date;
      render();
      if (current) showStory(current);
    }
  }, 60000);
}

init();
