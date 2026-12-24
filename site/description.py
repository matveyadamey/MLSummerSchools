"""Turn an announcement and its edited Telegram version into one program description."""

import re
from datetime import date

from education import education


_LABELS = {
    'Рекомендательное письмо': 'recommendation', 'Срок': 'timing', 'Дедлайн подачи': 'timing',
    'Даты': 'dates', 'Где': 'place', 'Цена': 'price', 'Стоимость': 'price',
    'Ваши расходы': 'expenses', 'Стипендия и поддержка': 'support',
    'Виза': 'visa', 'Про визу': 'visa_url', 'Сайт': 'site', 'Подача': 'apply',
}
_FIELD = re.compile(r'^(' + '|'.join(_LABELS) + r')(?::\s*|$)(.*)')
_GAPS = re.compile(r'\[(?:виза|источник визы|зачем ехать|теги|дедлайн|даты и место|город, страна|кого берут|стоимость|поддержка|рекомендация|отбор)\]')
_URL = re.compile(r'https?://[^\s<>]+')
# The bot uses these markers in old captions and in separate text messages.
_MARKERS = {'\U0001f4c5': 'Даты: ', '\U0001f4cd': 'Где: ', '\U0001f6c2': 'Виза: ',
            '\u23f0': 'Срок: ', '\U0001f4b0': '', '\U0001f517': ''}
_MONTHS = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split()


def _sections(text):
    result = {}
    key = 'body'
    lines = text.strip().splitlines()
    if len(lines) > 1 and not _FIELD.match(lines[0]):
        lines.pop(0)  # Program title is already the heading.
    for raw in lines:
        line = raw.strip()
        if line.startswith(('Заявка от:', 'Знаете школу, которой здесь нет?', 'Предложка:')):
            break
        if not line or line.startswith('#'):
            continue
        if line[0] in _MARKERS:
            line = _MARKERS[line[0]] + line[1:].lstrip('\ufe0f ')
        for part in re.split(r'\s+·\s+(?=Про визу:)', line):
            match = _FIELD.match(part)
            if match:
                key = _LABELS[match[1]]
                part = match[2]
            value = _GAPS.sub('', part).strip()
            if value:
                result.setdefault(key, []).append(value)
    return {name: '\n'.join(lines) for name, lines in result.items()}


def _timing(deadline, raw, published):
    if not deadline:
        return ''
    day = date.fromisoformat(deadline)
    label = f'{day.day} {_MONTHS[day.month - 1]}'
    # Never carry over a relative countdown or infer an extension from an old post.
    for value in (raw, published):
        match = re.search(rf'(?<!\d)(?:{deadline}|{label}(?: {day.year})?)(?!\d)(.*)', value, re.I)
        if match and match[1].strip(' ,.'):
            return match[1].strip(' ,.')
    return ''


_ELIGIBILITY = re.compile(
    r'(?:берут|подаваться|бакалавр|магистр|аспирант|(?:международные )?студент|участвовать могут|'
    r'для бакалавр|в основном|в первую очередь|докторант|от 18|приглашают|сильные бакалавр|'
    r'иностранные бакалавр|предпоследний год|уровень PhD|graduate students|postgraduate)', re.I)
_APPLICATION = re.compile(
    r'(?:для заявки|подготовьте|подайте|подача через|(?:пред)?регистрация |заявк[аи][ :]|заполните|'
    r'выберите проекты|только через|общая заявка|(?:нужны |приложите )?(?:CV\b(?!/)|выписка|копи[яю] паспорта)|'
    r'приём (?:заявок|откроется)|в Onlyfy|в одном PDF|в анкете|документы:|отберут|отбор |без отбора|'
    r'интервью |условия отбора|при отборе|забронировать проживание)', re.I)
_QUALIFIER = re.compile(r'Ниже указан (?:дедлайн|срок) ([^.]+)\.')


def _body(text, audience, application):
    sections = {'intro': [], 'eligibility': [], 'application': []}
    key = 'intro'
    for line in text.splitlines():
        # Split only at a change of topic. Keep sentences in the same paragraph otherwise.
        paragraph = ''
        for sentence in re.split(r'(?<=[.!?]) +', line):
            target = key
            if _APPLICATION.match(sentence):
                target = 'application'
            elif key == 'intro' and _ELIGIBILITY.match(sentence):
                target = 'eligibility'
            if key != target and paragraph:
                sections[key].append(paragraph)
                paragraph = ''
            key = target
            paragraph = (paragraph + ' ' + sentence).strip()
        if paragraph:
            sections[key].append(paragraph)
    result = {key: '\n'.join(lines) for key, lines in sections.items() if lines}
    if not text:
        result.update(eligibility=audience, application=application)
    elif 'application' not in result and not re.search(
            r'заявк|регистр|подать|отбор|документ|анкет|заполн|\bCV\b(?!/)|мотивацион', text, re.I):
        result['application'] = application.split('Рекомендательное письмо')[0].strip()
    return result


def describe(program):
    draft = _sections(program.pop('draft'))
    post = _sections(program.pop('post', ''))
    # Preserve edits, e.g. project budgets, poster requirements and currency conversions.
    fields = draft | post
    if 'price' in post:
        fields.pop('expenses', None)
        fields.pop('support', None)
    elif 'expenses' in post or 'support' in post:
        fields.pop('price', None)
    timing = _timing(program['deadline'], draft.get('timing', ''), post.get('timing', ''))
    body = fields.pop('body', '')
    audience = program.pop('audience')
    application = program.pop('application')
    qualifier = _QUALIFIER.search(body)
    result = _body(_QUALIFIER.sub('', body), audience, application)
    if not post:
        # Short drafts can omit an eligible group or a year restriction from G.
        levels = set(program['levels'])
        mentioned = set(education(body))
        missing_group = (levels & {'b', 'm', 'p'}) - mentioned
        extra_years = any(key.startswith('b') and key not in levels for key in mentioned)
        senior_only = 'старших курс' in audience.lower() and 'старших курс' not in body.lower()
        if missing_group or ('b' in levels and extra_years) or senior_only:
            result['eligibility'] = audience
    if qualifier:
        timing = ' · '.join(filter(None, (timing, 'срок ' + qualifier[1])))
    if timing:
        result['timing'] = timing
    if 'dates' not in fields and 'place' not in fields:
        fields['dates'] = program['dates_place']
    if not any(k in fields for k in ('price', 'expenses', 'support')):
        fields['price'] = program['cost_details'] or program['cost']
    if 'price' in fields:
        fields['price'] = re.sub(r'^до \d+ [а-я]+ 20\d\d\n', '', fields['price'])
    for key in ('dates', 'place', 'recommendation', 'price', 'expenses', 'support', 'visa'):
        if fields.get(key):
            result[key] = fields[key]
    for key in ('visa_url', 'apply', 'site'):
        url = _URL.search(fields.get(key, ''))
        if url and url[0].rstrip('/') != program['url'].rstrip('/'):
            result[key] = url[0]
    if not result.get('apply'):
        for url in _URL.findall(application):
            url = url.rstrip('.,;')
            if url not in body and url != program['url'] and re.search('apply|register|application|форм[ау]|анкет', application, re.I):
                result['apply'] = url
                break
    cleaned = {}
    for key, value in result.items():
        text = _GAPS.sub('', value).strip()
        if not text or text == '.':
            continue
        if key != 'timing' and re.match('[а-яё]', text):
            text = text[0].upper() + text[1:]
        cleaned[key] = text
    return cleaned
