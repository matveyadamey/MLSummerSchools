"""Local candidate records and their read-only Google Sheets projection."""
import re
from datetime import date
from urllib.parse import urlsplit

HEADERS = ['Программа / источник', 'Срок подачи', 'Статус', 'Что нужно уточнить',
           'Сайт', 'Источник 2', 'Источник 3', 'Источник 4']
OPEN = 'Открытый набор'
WAIT = 'Ждем анонс'
CLOSED = 'Закрыто,'


def parse(line):
    name, deadline, reason, sources = line.split(' | ')
    for value in (name, reason):
        if (not value.strip() or len(value) > 2000 or value.lstrip().startswith(('=', '+', '-', '@', "'"))
                or re.search(r'[|\x00-\x1f]', value)):
            raise ValueError('Недопустимый текст в наблюдении: ' + name)
    if len(line.splitlines()) != 1 or deadline != '—' and date.fromisoformat(deadline).isoformat() != deadline:
        raise ValueError('Неверный срок: ' + deadline)
    links = [] if sources == '—' else sources.split()
    if len(links) > 4 or any(not url.startswith(('https://', 'http://')) or not urlsplit(url).hostname for url in links):
        raise ValueError('Проверьте ссылки: ' + name)
    return name, deadline, reason, links


def proposal(previous, fields, source, note):
    """Keep the local name, all original sources and any deadline not explicitly revised."""
    if previous:
        name, deadline, _, links = parse(previous)
    else:
        name, deadline, links = fields['B'].strip(), '—', []
    if source not in links and len(links) < 4:
        links.append(source)
    if 'D' in fields:
        deadline = fields['D'] or '—'
    line = ' | '.join((name, deadline, note.strip(), ' '.join(links)))
    parse(line)
    return line


def table(text, known, today):
    # Refuse a broken or truncated local list rather than replacing the cloud copy.
    _, candidates = text.split('\n' + OPEN, 1)
    current, future = candidates.split('\n' + WAIT, 1)
    future, _ = future.split('\n' + CLOSED, 1)
    result = []
    seen = set()
    for section, status in ((current, 'Уточняем'), (future, 'Ждём анонс')):
        for line in section.partition('\n')[2].splitlines():
            if not line or line.startswith('Пока на официальной'):
                continue
            name, deadline, reason, links = parse(line)
            if known(name, links):
                continue
            if name.casefold() in seen:
                raise ValueError('Дубль в наблюдении: ' + name)
            seen.add(name.casefold())
            expired = deadline != '—' and deadline < today
            label = 'Срок прошёл' if expired else 'Уточняем' if deadline != '—' else status
            result.append([name, deadline, label, reason, *links, *([''] * (4 - len(links)))])
    result.sort(key=lambda r: (r[2] == 'Срок прошёл', r[1], r[2] == 'Ждём анонс', r[0].casefold()))
    for row in result:
        if row[1] != '—':
            row[1] = 'до ' + '.'.join(reversed(row[1].split('-')))
    return [HEADERS, *result]
