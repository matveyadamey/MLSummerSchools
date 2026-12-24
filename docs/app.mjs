import { icon, setupAppearance } from './appearance.mjs';
import { actions, esc, row, story } from './program.mjs';
import { calendarHTML, fullDate, monthAt, today } from './calendar.mjs';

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
const savedKey = 'ml.saved';
const saved = new Set(JSON.parse(localStorage.getItem(savedKey) || '[]'));
let programs, current, view, kind = '', query = '', descending = false;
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
  $('#selected').onclick = e => {
    const chip = e.target.closest('button');
    if (!chip) return;
    const { field, value } = chip.dataset;
    if (!field) return clearFilters();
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
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !current && e.target !== $('#search')) {
      e.preventDefault();
      $('#search').focus();
    }
  });
  $('#sort').onclick = () => {
    descending = !descending;
    render();
  };
}

function clearFilters() {
  for (const values of selected.values()) values.clear();
  document.querySelectorAll('#filters input').forEach(input => { input.checked = false; });
  kind = query = $('#search').value = '';
  updateFilters();
}

function updateFilters() {
  const chips = [];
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
  $('#explanation').hidden = !notes[view];
  $('#explanation').textContent = notes[view] || '';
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
  $('#programs').innerHTML = items.map(p => row(p, now, saved.has(p.id))).join('');
  $('#empty').hidden = !!items.length;
  if (!items.length) {
    const filtered = !!$('#selected').childElementCount;
    $('#empty').innerHTML = filtered ? '<h3>Нет совпадений</h3><button class="btn">Сбросить фильтры</button>' :
      view === 'saved' ? '<h3>Здесь появятся ваши программы</h3>Нажмите на закладку в каталоге.' :
      calendar ? '<h3>В этом месяце нет предстоящих дедлайнов</h3>Перейдите к другому месяцу.' : '<h3>Здесь пока нет программ</h3>';
    if (filtered) $('#empty button').onclick = clearFilters;
  }
}

function toggleSaved(id) {
  if (saved.has(id)) saved.delete(id); else saved.add(id);
  localStorage.setItem(savedKey, JSON.stringify([...saved]));
  render();
  if (current) updateSaveButton();
  else $(`[data-save="${id}"]`)?.focus({preventScroll: true});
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
}

async function init() {
  setupAppearance();
  let data;
  try {
    const api = new URLSearchParams(location.search).get('api');
    const source = api ? `${api}${api.includes('?') ? '&' : '?'}action=catalog` : 'data/programs.json';
    const response = await fetch(source, { cache: 'no-store' });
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
  setInterval(() => {
    const date = today();
    if (now !== date) {
      now = date;
      render();
      if (current) showStory(current);
    }
  }, 60000);
}

init();
