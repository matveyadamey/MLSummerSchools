"""Conservative education filters for the sheet's free-form «Кого берут» field."""

import re

_YEARS = set(range(1, 7))
_LEVELS = {
    'B': r'бакалавр(?:ы|а|ов|ам|ами|у|ом|иат\w*|ский)?|undergraduates?',
    'M': r'магистр(?:ы|а|ов|ам|ами|у|ом|ант\w*|атур\w*)?|masters?',
    'P': r'аспирант\w*|докторант\w*|ph\.?\s*d\.?',
}
# A degree already earned, a knowledge benchmark or future plans are not applicants.
_CONTEXT = re.compile(
    r'\b(?:диплом\w*|степен\w*|выпускник\w*|минимум|уров\w*|после|'
    r'интерес\w*(?: к)?|дума\w* о|поступ\w* (?:на|в)|(?:дальнейш\w*|продолж\w*) (?:учеб\w*|обучен\w*) в|'
    r'план\w*(?: на)?|старт\w*|мало в|не в) (?:не ниже )?[BMP](?: *(?:и|или|/) *[BMP])*\b'
)
_DENIAL = re.compile(
    r'\b(?:кроме|за исключением|не (?:для|берут|принима\w*|допуск\w*|участву\w*|'
    r'рассматрива\w*|подход\w*|могут|[BMP])|нельзя подаваться|[BMP] нельзя)\b'
)
_NUMBERS = (
    r'перв\w*|один|одного', r'втор\w*|два|двух', r'трет\w*|три|трех',
    r'четверт\w*|четыре|четырех', r'пят\w*', r'шест\w*',
)
_COURSE = re.compile(
    r'\b(?P<start>[1-9]|1[0-2])(?: *(?:курс\w* )?(?P<join>-|по|до|или|и|,) *(?P<end>[1-6]))?'
    r' *(?P<plus>\+)? *(?:полн\w* )?(?P<unit>курс\w*|семестр\w*|год\w*|лет)\b'
)
_COMPLETED = re.compile(
    r'\b(?:после|минимум|не менее|не меньше|(?:за|о)конч\w*|заверш\w*|отуч\w*|проуч\w*) $'
)
_PREFERENCE = re.compile(r'\b(?:приоритет\w*|предпочт\w*|желательн\w*|преимущество)\b')


def _normalize(audience: str) -> str:
    text = ' '.join(audience.casefold().replace('ё', 'е').split())
    text = re.sub('[–—−‑]', '-', text)
    for key, names in _LEVELS.items():
        text = re.sub(rf'\b(?:{names})\b', key, text)
    text = re.sub(r'\b(?:без (?:начатой |степени )?|не начавш\w* )[MP]\b', '', text)
    text = re.sub(r'\b(?:postgraduate(?: students?)?|graduate students?|студент\w* последипломных программ)\b', 'M и P', text)
    text = _CONTEXT.sub('', text)
    for number, names in enumerate(_NUMBERS, 1):
        text = re.sub(rf'\b(?:{names})курсник\w*\b', f'{number} курса', text)
        text = re.sub(rf'\b(?:{names})\b', str(number), text)
    text = re.sub(r'(?<=\d)-(?:го|й|м|ом|му|х|е|ой)\b', '', text)
    text = re.sub(r'\b(минимум|не менее|после) год(а?)\b', r'\1 1 год\2', text)
    return re.sub(r'\bB (\d)\+(?! *курс)', r'B \1+ курса', text)


def _courses(part: str) -> tuple[set[int] | None, int]:
    """Explicit years (None = unrestricted) and required years already completed."""
    part = _PREFERENCE.split(part, maxsplit=1)[0]
    if re.search(r'\b(?:уров\w* \d|старш\w* школ\w*|ученик\w*)\b', part):
        return None, 0
    if re.search(r'\bмладш\w* курс', part):
        return {1, 2}, 0
    if re.search(r'\bстарш\w* курс', part):
        return {3, 4, 5, 6}, 0
    # A final/penultimate year doesn't imply a four-year programme.
    relative = re.search(r'\b(?:предпоследн|последн|выпускн)\w* (?:\d )?(?:год|курс)', part)
    years = set()
    completed = 0
    for match in _COURSE.finditer(part):
        before, after = part[:match.start()], part[match.end():]
        if re.search(r'\b[MP] $', before) or re.match(r' [MP]\b', after):
            continue
        start, join, end, plus, unit = match.groups()
        first = int(start)
        if relative and relative.start() <= match.start() < relative.end():
            continue
        if _COMPLETED.search(before) or re.match(r' (?:завершены|окончены|закончены)\b', after):
            if not re.match(r' (?:опыта|работы|после)\b', after):
                count = first // 2 if unit.startswith('семестр') else first
                completed = max(completed, count)
        elif unit.startswith('курс'):
            if join in ('-', 'по', 'до'):
                years.update(range(first, int(end) + 1))
            elif join:
                years.update((first, int(end)))
            elif (plus or re.search(r'\b(?:от|с|со|не ниже|начиная с) $', before)
                  or re.match(r' (?:и|или) (?:старше|выше|дальше)', after)):
                years.update(range(first, 7))
            elif re.search(r'\b(?:до|по|не выше) $', before):
                years.update(range(1, first + 1))
            else:
                years.add(first)
    return (years & _YEARS if years or relative else None), completed


def education(audience: str) -> list[str]:
    """Return ordered filter keys, without inferring levels from «студенты» alone."""
    levels = set()
    allowed = set()
    excluded = set()
    constrained = False
    completed = 0
    exception = None
    boundaries = r'[.;!?()]|, *(?=(?:но |кроме |за исключением |не |[BMP] (?:не |нельзя)))'
    for part in re.split(boundaries, _normalize(audience)):
        roles = set(re.findall(r'\b[BMP]\b', part))
        years, count = (None, 0) if roles and 'B' not in roles else _courses(part)
        if _DENIAL.search(part):
            if years:
                excluded.update(years)
            continue
        levels.update(roles)
        if count and re.search(r'\b(?:могут (?:рассмотреть|принять)|в порядке исключения)\b', part):
            exception = count if exception is None else min(exception, count)
        else:
            completed = max(completed, count)
        if years is not None:
            constrained = True
            allowed.update(years)
        if (years is not None or count) and 'курс' in part:
            levels.add('B')

    result = []
    if 'B' in levels:
        result.append('b')
        if exception is not None:
            completed = min(completed, exception) if completed else exception
        eligible = (allowed if constrained else _YEARS) - excluded
        result.extend(f'b{year}' for year in sorted(eligible) if year > completed)
    result.extend(key.lower() for key in ('M', 'P') if key in levels)
    return result
