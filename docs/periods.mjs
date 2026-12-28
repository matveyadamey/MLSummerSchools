const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
const monthNames = 'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split(' ');
const inMonth = 'январе феврале марте апреле мае июне июле августе сентябре октябре ноябре декабре'.split(' ');
const month = `(${months.join('|')})`;
// The two dates can share both the month and the year: «5–9 июля 2027».
const range = new RegExp(
  `(?<!\\d)(?:(школа|стажировка)\\s+)?(?:с\\s+)?(\\d{1,2})(?:\\s+${month}(?:\\s+(20\\d{2}))?)?` +
  `\\s*(?:[-–—]|по)\\s*(\\d{1,2})\\s+${month}(?:\\s+(20\\d{2}))?`, 'gu');
const single = new RegExp(`^(\\d{1,2})\\s+${month}\\s+(20\\d{2})(?=$|[,.; ])`);

function iso(year, month, day) {
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCMonth() === month ? date.toISOString().slice(0, 10) : null;
}

// A narrower lecture schedule inside an internship is not its full duration.
function monthWindow(text) {
  const match = text.match(/^(?:обычно |[0-9]+ недель в )?([а-я]+)(?:\s*[-–—]\s*([а-я]+))?\s+(20\d{2})\b/);
  if (!match) return null;
  const names = monthNames.includes(match[1]) ? monthNames : inMonth;
  const first = names.indexOf(match[1]);
  const last = names.indexOf(match[2] || match[1]);
  if (first < 0 || last < first) return null;
  const end = new Date(Date.UTC(match[3], last + 1, 0)).toISOString().slice(0, 10);
  return { start: iso(match[3], first, 1), end };
}

export function programPeriods(text) {
  const dates = text.toLowerCase().trim();
  const window = monthWindow(dates);
  if (window) return [window];
  const years = new Set(dates.match(/\b20\d{2}\b/g));
  if (!years.size) return [];
  const sharedYear = years.size === 1 ? Number(years.values().next().value) : null;
  const periods = [];
  // Separate sessions can share a month: «3–4 и 10–11 июня».
  const sessions = dates.replace(/(\d{1,2}\s*[-–—]\s*\d{1,2}) и (\d{1,2}\s*[-–—]\s*\d{1,2} ([а-я]+))/g, '$1 $3; $2');
  for (const match of sessions.matchAll(range)) {
    const [, kind, first, fromMonth, fromYear, last, toMonth, toYear] = match;
    const startMonth = months.indexOf(fromMonth || toMonth);
    const endMonth = months.indexOf(toMonth);
    const year = Number(toYear) || sharedYear;
    if (!year) continue;
    const start = iso(Number(fromYear) || year - (startMonth > endMonth ? 1 : 0), startMonth, first);
    const end = iso(year, endMonth, last);
    if (start && end && start <= end) periods.push({ start, end, kind });
  }
  if (periods.length) return periods;

  const day = dates.match(single);
  if (day) {
    const start = iso(day[3], months.indexOf(day[2]), day[1]);
    if (start) periods.push({ start, end: start });
  }
  return periods;
}

export function fitsDates(periods, from, to, kind) {
  return periods.some(period => (!from || period.start >= from) && (!to || period.end <= to) &&
    (!kind || !period.kind || period.kind === kind.toLowerCase()));
}
