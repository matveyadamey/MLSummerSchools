import { icon } from './appearance.mjs';

const DAY = 86400000;
const ru = options => new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', ...options });
const monthYear = ru({ month: 'long', year: 'numeric' });
const full = ru({ day: 'numeric', month: 'long', year: 'numeric' });
const shortMonth = ru({ month: 'short' });
const dayForms = new Intl.PluralRules('ru');
const iso = date => new Date(date).toISOString().slice(0, 10);
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
export const fullDate = day => full.format(Date.parse(day));
export const daysLeft = (day, now) => (Date.parse(day) - Date.parse(now)) / DAY;

export function urgency(n) {
  return n < 0 ? 'expired' : n <= 3 ? 'red' : n <= 7 ? 'orange' : n <= 14 ? 'yellow' : 'green';
}

export function relative(n) {
  if (n < 0) return 'Срок прошёл';
  if (n === 0) return 'Сегодня';
  if (n === 1) return 'Завтра';
  return `${n} ${{ one: 'день', few: 'дня', many: 'дней' }[dayForms.select(n)]}`;
}

export function dateBlock(day) {
  if (!day) return `<div class="date">${icon('clock')}</div>`;
  return `<time class="date" datetime="${day}" title="${fullDate(day)}"><b>${day.slice(-2)}</b>${shortMonth.format(Date.parse(day)).replace('.', '')}</time>`;
}

export function calendarLinks(p, now) {
  if (!p.deadline || p.deadline < now) return '';
  const start = p.deadline.replaceAll('-', '');
  const end = iso(Date.parse(p.deadline) + DAY).replaceAll('-', '');
  const title = 'Дедлайн: ' + p.title;
  const timing = p.description?.timing;
  const details = `${timing ? timing + '\n' : ''}Сверьте время и часовой пояс на сайте организатора: ${p.url}`;
  const params = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${start}/${end}`, details });
  const reminder = new URLSearchParams(params);
  const previous = iso(Date.parse(p.deadline) - DAY).replaceAll('-', '');
  reminder.set('text', 'Завтра дедлайн: ' + p.title);
  reminder.set('dates', `${previous}T090000/${previous}T091500`);
  const escapeIcs = s => s.replace(/[\\,;]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const event = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ML Schools//Deadlines//RU',
    'BEGIN:VEVENT', `UID:${p.id}@ml-schools`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${start}`,
    `DTEND;VALUE=DATE:${end}`, `SUMMARY:${escapeIcs(title)}`, `DESCRIPTION:${escapeIcs(details)}`,
    'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', `DESCRIPTION:${escapeIcs(title)}`,
    'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  return `<details class="reminder"><summary>${icon('calendar')}Добавить в календарь ${icon('down')}</summary>
    <a target="_blank" rel="noopener noreferrer" href="https://calendar.google.com/calendar/render?${params}">Google Calendar · в день дедлайна ↗</a>
    ${p.deadline > now ? `<br><a target="_blank" rel="noopener noreferrer" href="https://calendar.google.com/calendar/render?${reminder}">Google Calendar · напомнить накануне в 09:00 ↗</a>` : ''}
    <p>Сохраните событие в Google. Уведомления и часовой пояс зависят от настроек вашего календаря.</p>
    <a href="data:text/calendar;charset=utf-8,${encodeURIComponent(event)}" download="ml-schools-${start}.ics">Скачать .ics с напоминанием за сутки</a>
  </details>`;
}

export function monthAt(day, delta = 0) {
  const d = new Date(day);
  return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + delta, 1));
}

export function calendarHTML(month, now, selected, items) {
  const first = Date.parse(month);
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const n = (Date.parse(monthAt(month, 1)) - first) / DAY;
  const counts = new Map();
  for (const p of items) counts.set(p.deadline, (counts.get(p.deadline) || 0) + 1);
  const cells = [];
  for (let i = -offset; i < Math.ceil((n + offset) / 7) * 7 - offset; i++) {
    const day = iso(first + i * DAY);
    const count = counts.get(day);
    const label = i < 0 || i >= n ? '' : i + 1;
    cells.push(!label || !count ? `<span class="${day === now ? 'today' : ''}">${label}</span>` :
      `<button class="${urgency(daysLeft(day, now))} ${day === now ? 'today' : ''}" data-day="${day}" aria-pressed="${selected === day}" aria-label="${fullDate(day)}, дедлайнов: ${count}">${label}<b>${count}</b></button>`);
  }
  return `<div class="month-bar"><button class="icon-btn" data-offset="-1" aria-label="Предыдущий месяц">${icon('left')}</button>
    <strong>${monthYear.format(first)}</strong><button class="icon-btn" data-offset="1" aria-label="Следующий месяц">${icon('right')}</button>
    <button class="btn" data-offset="0">Сегодня</button></div>
    <div class="month-grid">${'Пн Вт Ср Чт Пт Сб Вс'.split(' ').map(d => `<small>${d}</small>`).join('')}${cells.join('')}</div>
    <div class="agenda">${selected ? `${fullDate(selected)} <button data-day="">Весь месяц</button>` : 'Дедлайны месяца'}</div>`;
}
