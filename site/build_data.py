"""Build the public catalog. Never serve raw sheets, moderation fields or HTML."""

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

import requests

from facets import facets

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from description import describe
from education import education
from sheets_client import values as sheet_values
from telegram_feed import Preview
from watchlist import ID_HEADER, OPEN_INTAKES, legacy_id

CHANNEL = 'ml_summer_schools'
POST = re.compile(rf'https://t.me/{CHANNEL}/(\d+)/?')
FIELDS = {
    'title': 'Название школы', 'url': 'Ссылка на официальную страницу',
    'deadline': 'Дедлайн подачи', 'dates_place': 'Даты проведения, место',
    'format': 'Формат', 'audience': 'Кого берут', 'cost': 'Стоимость',
    'cost_details': 'Стоимость: подробности', 'topics': 'Тематика',
    'application': 'Что нужно для заявки, комментарий', 'draft': 'Черновик поста',
}
MONTHS = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split()


def sheet(gid, headers):
    try:
        rows = sheet_values(gid)
    except requests.HTTPError as error:
        status = error.response.status_code
        if status not in (403, 404):
            raise
        raise RuntimeError(
            f'Sheets API: HTTP {status}. Проверьте ID таблицы, включение Google Sheets API '
            'и доступ Viewer для client_email из GOOGLE_SERVICE_ACCOUNT_JSON.'
        ) from None
    if not rows:
        raise ValueError(f'Пустая вкладка gid={gid}: нет заголовков.')
    fieldnames = rows[0]
    missing = set(headers).difference(fieldnames)
    if missing:
        raise ValueError(f'Нет колонок: {missing}')
    return [dict(zip(fieldnames, row + [''] * (len(fieldnames) - len(row)))) for row in rows[1:]]


def parse_date(value):
    for pattern in ('%Y-%m-%d', '%d.%m.%Y', '%m/%d/%Y'):
        try:
            return datetime.strptime(value, pattern).date()
        except ValueError:
            continue
    raise ValueError(f'Неизвестный формат даты: {value!r}')


def last_checked(note, today):
    dates = []
    for match in re.finditer(r'(?im)^(?:проверка\s+)?(?:(\d{4}-\d{2}-\d{2})|(\d{1,2}) ([а-я]+) (20\d\d))', note):
        iso, day, month, year = match.groups()
        if iso:
            checked = parse_date(iso)
        elif month.lower() in MONTHS:
            checked = today.replace(year=int(year), month=MONTHS.index(month.lower()) + 1, day=int(day))
        else:
            continue
        if checked <= today:
            dates.append(checked)
    return max(dates).isoformat() if dates else None


def public_url(url):
    parts = urlsplit(url)
    return parts.scheme in ('https', 'http') and parts.hostname and not parts.username and '/spreadsheets/' not in parts.path


def identifier(row, url, title, number=None):
    if ID_HEADER not in row:
        # Legacy sheet, before the owner explicitly freezes the published IDs.
        return legacy_id(url, title)
    stored = row[ID_HEADER].strip()
    if stored:
        if not re.fullmatch(r'id:[0-9a-f]{16}', stored):
            raise ValueError('Повреждён ID программы')
        return stored[3:]
    if number is None:
        raise ValueError('В наблюдении нет ID программы. Синхронизируйте список.')
    # New form responses have no ID cell. This tab is append-only, unlike Наблюдение.
    return hashlib.sha256(f'1179655649:{number}'.encode()).hexdigest()[:16]


class ChannelPage(Preview):
    """Keep paragraph breaks and destinations of inline links in the channel text."""
    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        if self.text_depth and tag == 'br':
            self.current['text'][-1] = '\n'
        if self.text_depth and tag == 'a':
            self.href = dict(attrs).get('href', '')

    def handle_endtag(self, tag):
        if tag == 'a' and self.text_depth and public_url(self.href):
            text = self.current['text']
            if text and text[-1] != self.href:
                text.append(': ' + self.href)
        super().handle_endtag(tag)


def channel_posts(numbers):
    # P can point at a photo with the actual text in the very next message.
    posts = {}
    before = None
    while numbers:
        response = requests.get(f'https://t.me/s/{CHANNEL}', params={'before': before}, timeout=15)
        response.raise_for_status()
        parser = ChannelPage(CHANNEL)
        parser.feed(response.content.decode('utf-8'))
        parser.close()
        if not parser.posts or (before and max(parser.posts) >= before):
            raise ValueError('Не удалось прочитать страницу канала')
        for number, post in parser.posts.items():
            if number in numbers or number - 1 in numbers:
                posts[number] = ''.join(post['text']).strip()
        before = parser.before
        if not before or before <= min(numbers):
            break
    return posts


def attach_posts(programs):
    linked = {int(m[1]): p for p in programs if (m := POST.fullmatch(p.get('post_url', '')))}
    try:
        posts = channel_posts(linked.keys())
    except (requests.RequestException, ValueError) as error:
        print(f'Канал недоступен, показываем данные предложки: {error}', file=sys.stderr)
        return
    for number, program in linked.items():
        if number in posts and not posts[number] and posts.get(number + 1):
            # Never associate an unrelated neighbouring post with a missing caption.
            if program['url'].rstrip('/') not in posts[number + 1] and program['draft'].split('\n')[0] not in posts[number + 1]:
                continue
            number += 1
        if posts.get(number):
            program['post_url'] = f'https://t.me/{CHANNEL}/{number}'
            program['post'] = posts[number]


ML_TOPICS = {'ИИ', 'ML', 'DL', 'NLP', 'CV', 'RL', 'LLM', 'AI Safety', 'AI Policy', 'HPC',
             'Робототехника', 'Генеративный ИИ', 'ИИ-агенты', 'Foundation Models', 'Мультимодальность'}


def visible(status, access, program):
    if status == 'Только сайт':
        return True
    if status != 'Отклонена' and access == 'Доступна':
        return True
    # Older graduate-only applications were rejected for the channel and
    # often predate the access column. Don't reopen unrelated rejections.
    levels = program['levels']
    graduate = 'm' in levels or 'p' in levels or re.search(r'уровень\s+phd', program['audience'], re.I)
    return bool(graduate and (status != 'Отклонена' or 'b' not in levels)
                and not ML_TOPICS.isdisjoint(program['subjects']))


def build(rows, watch, today):
    by_id = {}
    by_content = {}
    known = {row['Ссылка на официальную страницу'].strip().rstrip('/') for row in rows}
    for number, row in enumerate(rows, 2):
        status = row['Статус'].strip()
        access = row['Доступность для студентов РФ'].strip()
        if status not in ('Новая', 'Опубликована', 'Отклонена', 'Только сайт') or access == 'Недоступна':
            continue
        p = {key: row[column].strip() for key, column in FIELDS.items()}
        p['draft'] = p['draft'].split('\nЗаявка от:', 1)[0].strip()
        if not p['title'] or not public_url(p['url']):
            continue
        deadline = parse_date(p['deadline']) if p['deadline'] else None
        if deadline and deadline < today and status != 'Опубликована':
            continue
        note = row['Заметки модератора']
        p['deadline'] = deadline.isoformat() if deadline else None
        p['last_checked'] = last_checked(note, today)
        p['levels'] = education(p['audience'])
        p.update(facets(**{key: p[key] for key in ('title', 'topics', 'draft', 'dates_place', 'format', 'cost', 'cost_details')}))
        if not visible(status, access, p):
            continue
        if access != 'Доступна':
            p['unconfirmed'] = True
        if not deadline:
            # No date can mean rolling admission, not necessarily a future intake.
            evidence = '\n'.join([p['application'], p['draft'], note.rpartition('\n')[2]])
            timing = re.search(r'^Срок: (.+)$', p['draft'], re.M)
            if timing and timing[1] in OPEN_INTAKES:
                p['intake'] = OPEN_INTAKES[timing[1]]
            elif timing and timing[1] in ('[дедлайн]', 'ещё не объявлен'):
                p['waiting'] = True
            elif re.search(r'круглогодично|круглый год', evidence, re.I):
                p['intake'] = 'Круглый год'
            elif re.search(r'до заполнения мест|при наличии мест|регистрация открыта|открыта (?:оплачиваемая )?стажировка|подать через https?://|подача через .+workday', evidence, re.I):
                p['intake'] = 'Без точной даты'
            else:
                p['waiting'] = True
        link = row['Ссылка на пост'].strip()
        if status == 'Опубликована' and POST.fullmatch(link):
            p['post_url'] = link
        # Cover/text duplicates share the first public ID even if the preferred copy changes.
        content = (p['url'].rstrip('/'), ' '.join(p['title'].casefold().split()))
        if content not in by_content:
            by_content[content] = identifier(row, p['url'], p['title'], number)
        p['id'] = by_content[content]
        previous = by_id.get(p['id'])
        if previous is None or ('post_url' in p, p['last_checked'] or '') >= ('post_url' in previous, previous['last_checked'] or ''):
            by_id[p['id']] = p

    # Only the public name and official site of an upcoming announcement. No notes.
    for row in watch:
        url = row['Сайт'].strip()
        title = row['Программа / источник'].strip()
        if row['Статус'] != 'Ждём анонс' or not title or not public_url(url) or url.rstrip('/') in known:
            continue
        if urlsplit(url).hostname in ('t.me', 'github.com'):
            continue
        known.add(url.rstrip('/'))
        key = identifier(row, url, title)
        if key not in by_id:
            by_id[key] = {'title': title, 'url': url, 'id': key, 'waiting': True, 'announcement': True}
    return sorted(by_id.values(), key=lambda p: (bool(p.get('announcement')), p.get('deadline') or '9999', p['title'].casefold()))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=Path('docs/data/programs.json'))
    parser.add_argument('--migrate-ids', action='store_true', help='Закрепить ID в таблице и локальном списке вместо экспорта')
    args = parser.parse_args()
    if args.migrate_ids:
        from monitor import migrate_ids
        migrate_ids()
        return
    now = datetime.now(timezone.utc)
    rows = sheet('1179655649', [*FIELDS.values(), 'Статус', 'Заметки модератора', 'Доступность для студентов РФ', 'Ссылка на пост'])
    watch = sheet('1939455404', ['Программа / источник', 'Статус', 'Сайт'])
    programs = build(rows, watch, now.astimezone(timezone(timedelta(hours=3))).date())
    if not programs:
        raise ValueError('После отбора не осталось программ. Публикация пустого каталога отменена.')
    attach_posts(programs)
    for program in programs:
        if not program.get('announcement'):
            program['description'] = describe(program)
            del program['cost_details']
    payload = {'generated_at': now.isoformat(timespec='seconds'), 'programs': programs}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f"Программ: {len(programs)}, ждём: {sum(bool(p.get('waiting')) for p in programs)}, "
          f"ссылок на публикации: {sum('post_url' in p for p in programs)}")


if __name__ == '__main__':
    main()
