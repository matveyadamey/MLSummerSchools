import { icon } from './appearance.mjs';
import { calendarLinks, dateBlock, daysLeft, fullDate, relative, urgency } from './calendar.mjs';

export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);

const link = (url, label, cls = '') => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;

function linkedText(text) {
  return text.split(/(https?:\/\/[^\s<>"\[\]]+)/gi).map((part, i) => {
    if (!(i % 2)) return esc(part);
    const url = part.replace(/[.,;:!?]+$/, '');
    let host;
    try { host = new URL(url).hostname; } catch { return esc(part); }
    return link(url, esc(host) + ' ↗') + esc(part.slice(url.length));
  }).join('');
}

function paragraphs(text) {
  return text.split('\n').filter(Boolean).map(line => `<p>${linkedText(line.replace(/^- /, '• '))}</p>`).join('');
}

function descriptionHTML(p) {
  const d = p.description;
  if (!d) return '<p>Ждём анонс нового сезона. Условия участия ещё не опубликованы.</p>';
  const place = [d.place, d.place?.toLowerCase().includes(p.mode.toLowerCase()) ? '' : p.mode].filter(Boolean);
  const facts = [['Когда', d.dates], ['Где', place.join(' · ')]];
  const sections = [
    ['Кому подходит', d.eligibility], ['Как подать заявку', d.application],
    ['Рекомендации', d.recommendation], ['Стоимость и поддержка', d.price],
    ['Расходы', d.expenses], ['Стипендия и поддержка', d.support], ['Виза', d.visa],
  ];
  return `<div class="overview">${paragraphs(d.intro || '')}</div>
    <dl>${facts.filter(([, value]) => value).map(([name, value]) => `<dt>${name}</dt><dd>${linkedText(value)}</dd>`).join('')}</dl>
    ${sections.map(([name, text]) => text ? `<section><h3>${name}</h3>${paragraphs(text)}</section>` : '').join('')}
    ${d.visa_url ? link(d.visa_url, 'Визовые требования ↗') : ''}
    ${d.site ? link(d.site, 'Страница программы ↗') : ''}`;
}

function metadata(p) {
  const location = p.countries?.join(' / ') || p.mode;
  const items = [location && `${icon('pin')}${esc(location)}`, esc(p.kind), esc(p.subjects?.slice(0, 2).join(', '))];
  const audience = p.levels?.includes('b') ? [] : [p.levels?.includes('m') && 'Магистратура', p.levels?.includes('p') && 'Аспирантура'];
  if (audience.some(Boolean)) items.push(audience.filter(Boolean).join(' / '));
  return items.filter(Boolean).map(text => `<span>${text}</span>`).join('') +
    (p.unconfirmed ? '<span class="access-note">Допуск из РФ не подтверждён</span>' : '');
}

export function row(p, now, saved, showDates) {
  const n = daysLeft(p.deadline, now);
  const label = p.waiting ? 'Ждём набор' : p.intake || relative(n);
  const cost = p.funding?.includes('Полное финансирование') ? 'Полное финансирование' : p.cost;
  return `<article class="program ${p.deadline ? urgency(n) : ''}">
    <a href="#program/${p.id}" class="open-card">
      ${dateBlock(p.deadline)}
      <div class="summary"><h3>${esc(p.title)}</h3>
        ${showDates ? `<div class="meta"><span>${icon('calendar')}Проведение: ${esc(p.description?.dates || p.dates_place)}</span></div>` : ''}
        <div class="meta">${metadata(p) || 'Анонс нового сезона не подтверждён'}</div>
      </div>
      <div class="price">${cost ? `${icon('funds')}<span>${esc(cost)}</span>` : ''}</div>
      <span class="urgency">${esc(label)}</span>
      ${icon('right')}
    </a>
    <button class="icon-btn" data-save="${p.id}" aria-pressed="${saved}" aria-label="${saved ? 'Убрать из избранного' : 'В избранное'}: ${esc(p.title)}">${icon('bookmark')}</button>
  </article>`;
}

export function story(p, now) {
  const n = daysLeft(p.deadline, now);
  const timing = p.description?.timing;
  return `<div class="meta">${metadata(p)}</div><h2 id="detail-title">${esc(p.title)}</h2>
    ${p.deadline ? `<div class="deadline ${urgency(n)}">${icon('calendar')}<b>До ${fullDate(p.deadline)}${timing ? ' · ' + esc(timing) : ''}</b><span>${relative(n)}</span></div>` :
      `<div class="deadline">${icon('clock')}${esc(p.intake || 'Ждём набор')}</div>`}
    ${calendarLinks(p, now)}
    ${descriptionHTML(p)}
    ${p.last_checked ? `<p class="note">Проверено ${fullDate(p.last_checked)}</p>` : ''}`;
}

export function actions(p) {
  return `${link(p.url, 'Сайт организатора ' + icon('external'), 'btn primary')}
    ${p.description?.apply ? link(p.description.apply, 'Подать заявку ' + icon('external'), 'btn') : ''}
    ${p.post_url ? link(p.post_url, icon('telegram') + ' Пост в Telegram', 'btn') : ''}`;
}
