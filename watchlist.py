"""Local candidate records and their read-only Google Sheets projection."""
import hashlib
import re
from datetime import date
from urllib.parse import urlsplit

ID_HEADER = 'ID программы'
ID_MARKER = re.compile(r' <!-- id:([0-9a-f]{16}) -->$', re.M)
HEADERS = ['Программа / источник', 'Срок подачи', 'Статус', 'Что нужно уточнить',
           'Сайт', 'Источник 2', 'Источник 3', 'Источник 4', ID_HEADER]
OPEN = 'Открытый набор'
WAIT = 'Ждем анонс'
CLOSED = 'Закрыто,'
OPEN_INTAKES = {
    'приём открыт, дедлайн не указан': 'Без точной даты',
    'заявки рассматривают по мере поступления': 'По мере поступления',
    'приём круглый год': 'Круглый год',
}


def legacy_id(url, title):
    key = url.rstrip('/') + '\n' + ' '.join(title.casefold().split())
    return hashlib.sha256(key.encode()).hexdigest()[:16]


def marker_id(line):
    match = ID_MARKER.search(line)
    return match[1] if match else None


def pin_ids(text):
    """The projection is sorted on each sync; keep its key with the local source."""
    before, active = text.split('\n' + OPEN, 1)
    active, after = active.split('\n' + CLOSED, 1)
    lines = active.split('\n')
    for index, line in enumerate(lines):
        if ' | ' not in line or marker_id(line):
            continue
        name, _, _, links = parse(line)
        program_id = legacy_id(links[0] if links else '', name.strip())
        lines[index] += f' <!-- id:{program_id} -->'
    return before + '\n' + OPEN + '\n'.join(lines) + '\n' + CLOSED + after


def parse(line):
    name, deadline, reason, sources = ID_MARKER.sub('', line).split(' | ')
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
    if 'D' in fields:
        deadline = fields['D'] or '—'
    note = note.strip()
    extra = []
    if ' | ' in note:
        # A reviewer may echo the entire record instead of just the reason.
        echoed_name, echoed_deadline, note, extra = parse(note)
        if (echoed_name, echoed_deadline) != (name, deadline):
            raise ValueError('Название или срок в пояснении расходятся с наблюдением')
    if source not in links and len(links) < 4:
        links.append(source)
    for url in extra:
        if len(links) == 4:
            break
        if url not in links and url.startswith('https://') and urlsplit(url).hostname == urlsplit(source).hostname:
            links.append(url)
    line = ' | '.join((name, deadline, note, ' '.join(links)))
    if previous and (program_id := marker_id(previous)):
        line += f' <!-- id:{program_id} -->'
    parse(line)
    return line


def table(text, known, today):
    # Refuse a broken or truncated local list rather than replacing the cloud copy.
    _, candidates = text.split('\n' + OPEN, 1)
    current, future = candidates.split('\n' + WAIT, 1)
    future, _ = future.split('\n' + CLOSED, 1)
    result = []
    seen = set()
    ids = set()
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
            program_id = marker_id(line) or legacy_id(links[0] if links else '', name.strip())
            if program_id in ids:
                raise ValueError('Повтор ID в наблюдении: ' + name)
            ids.add(program_id)
            # USER_ENTERED must not coerce numeric-looking hashes to floats or dates.
            result.append([name, deadline, label, reason, *links, *([''] * (4 - len(links))), 'id:' + program_id])
    result.sort(key=lambda r: (r[2] == 'Срок прошёл', r[1], r[2] == 'Ждём анонс', r[0].casefold()))
    for row in result:
        if row[1] != '—':
            row[1] = 'до ' + '.'.join(reversed(row[1].split('-')))
    return [HEADERS, *result]
