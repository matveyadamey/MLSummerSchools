"""Derive catalog filters from the sheet, keeping the original prose intact."""

from __future__ import annotations

import re
from itertools import islice


def _normalize(text: str) -> str:
    return text.casefold().replace("ё", "е")


# Only scan location fields: the rest of the post mentions visas, citizenship,
# partner universities and eligibility, often in entirely different countries.
_LOCATIONS = {
    "Австралия": "australia|kioloa|сидней|мельбурн|канберра",
    "Австрия": "austria|вена|вене|vienna|лаксенбург",
    "Бельгия": "belgium|брюссель|левен",
    "Бразилия": "brazil|форталеза|сан-паулу",
    "Великобритания": "uk|united kingdom|англия|шотландия|лондон|london|оксфорд|oxford|кембридж|эдинбург|абердин",
    "Германия": (
        "germany|берлин|berlin|мюнхен|гейдельберг|heidelberg|дрезден|хильдесхайм|бохум|bochum|дортмунд|"
        "dortmund|дуйсбург|duisburg|эссен|франкфурт|оснабрюк|штутгарт|ахен"
    ),
    "Дания": "denmark|копенгаген",
    "Израиль": "israel|реховот|хайфа|тель-авив|иерусалим",
    "Индия": "india|дели|мумбаи|калькутта",
    "Индонезия": "indonesia|сурабая|джакарта",
    "Испания": "spain|мадрид|барселона|бильбао|кордова",
    "Италия": "italy|болонья|ренде|брунико|тоскана|генуя|рим|милан|турин|флоренция",
    "Канада": "canada|онтарио|ontario|торонто|toronto|ванкувер|монреаль",
    "Китай": "china|кнр|гонконг|hong kong|пекин|ухань|шанхай|хэфэй|шэньчжэнь",
    "Мексика": "mexico|мехико",
    "Нидерланды": "netherlands|амстердам|утрехт|делфт|лейден",
    "Норвегия": "norway|осло|тромсе|берген",
    "ОАЭ": "uae|объединенные арабские эмираты|абу-даби|дубай",
    "Польша": "poland|краков|варшава|вроцлав",
    "Португалия": "portugal|лиссабон|порту",
    "Россия": "russia|рф|москва|москве|moscow|санкт-петербург|спб|новосибирск|казань|иннополис|екатеринбург",
    "Румыния": "romania|брашов|бухарест",
    "Саудовская Аравия": "saudi arabia|тувал|thuwal",
    "Сингапур": "singapore",
    "США": "usa|united states|беркли|berkeley|вашингтон|вашингтоне|нью-йорк|рочестер|калифорния|санта-клара|бостон|сан-франциско",
    "Турция": "turkey|türkiye|стамбул|анкара",
    "Финляндия": "finland|эспоо|хельсинки|otaniemi",
    "Франция": "france|париж|орсе|гренобль|grenoble|autrans|лион",
    "Хорватия": "croatia|пула|загреб",
    "Чехия": "czechia|прага",
    "Швейцария": "switzerland|цюрих|zurich|zürich|фрибур|женева|geneva|мюррен|берн|лозанна|базель",
    "Швеция": "sweden|стокгольм|уппсала",
    "ЮАР": "south africa|южно-африканская республика|йоханнесбург|кейптаун",
    "Южная Корея": "south korea|республика корея|сеул",
    "Япония": "japan|токио|tokyo|киото|вако|сайтама|касива|окинава|осака",
}
_COUNTRY = {
    _normalize(name): country
    for country, aliases in _LOCATIONS.items()
    for name in (country, *aliases.split("|"))
}
_PLACE = re.compile(r"\b(?:" + "|".join(_COUNTRY) + r")\b")


def _countries(place: str) -> list[str]:
    # London, Ontario is not a second venue in the UK.
    place = re.sub(r"\b(?:лондон|london)[, (]+(?:онтарио|ontario|канада|canada|on)\b", "канада", place)
    return list(dict.fromkeys(_COUNTRY[name] for name in _PLACE.findall(place)))


def _mode(text: str) -> str:
    onsite = re.search(r"\b(?:очно|очный|офф?лайн|in[ -]person|on[ -]?site|offline)\b", text)
    online = re.search(r"\b(?:онлайн|удаленно|удаленный|дистанционно|дистанционный|online|remote)\b", text)
    if (onsite and online) or re.search(r"\b(?:оба|гибрид\w*|смешанн\w*|hybrid)\b", text):
        return "Гибрид"
    if online or text.strip() == "удаленка":
        return "Онлайн"
    return "Очно" if onsite else ""


# Keep specific subjects ahead of broad labels for compact program cards.
_SUBJECTS = {
    "AI Safety": r"ai safety|alignment|trustworthy (?:ai|ml)|responsible ai|безопасност\w* ии|ответственн\w* ии",
    "AI Policy": r"(?:ai )?policy|governance|регулировани\w* ии|ai act",
    "Теория": r"теория|теории|theoretical foundations",
    "LLM": r"llms?|языков\w+ модел\w+|(?:large )?language models?",
    "NLP": r"nlp|natural language processing|обработк\w+ (?:естественного языка|текст\w+)|текстовый анализ",
    "CV": r"computer vision|компьютерн\w+ зрени\w+|(?:распознавание|сегментаци\w+) (?:\w+ )?изображений",
    "Робототехника": r"robotics|робот[а-я]*",
    "ИИ-агенты": r"agents?|agentic|multi-agent|(?:много)?агент(?:ы|ов|н\w+)",
    "Генеративный ИИ": r"generative ai|генеративн\w+ (?:ии|модел\w+)|генерация изображений",
    "Foundation Models": r"foundation models?|фундаментальн\w+ модел\w+",
    "Мультимодальность": r"multimodal|мультимодальн\w+",
    "RL": r"rl|reinforcement learning|обучени\w+ с подкреплением",
    "DL": r"dl|deep learning|глубок\w+ обучени\w+|нейросет\w*|neural networks?",
    "ML": r"ml|machine learning|машинн\w+ (?:и глубок\w+ )?обучени\w+",
    "Data Science": r"data (?:science|analytics|technologies)|(?:анализ|аналитика|визуализация) данных",
    "HPC": r"hpc|high[ -]performance computing|scientific computing|(?:научные|параллельные) вычисления",
    "Нейронауки": r"neuroai|neuroscience|нейронаук\w*",
    "Информатика": r"computer science|информатика|software engineering|ai engineering|инженерия ии",
    "Биоинформатика": r"bioinformatics|биоинформатика|вычислительная биология",
    "Физика": r"(?:астро)?физика|physics|astronomy",
    "Химия": r"chemistry|химия",
    "Математика": r"математика|mathematics",
    "ИИ": r"ai|ии|artificial intelligence|искусственн\w+ интеллект\w*",
}


def _subjects(topics: str, text: str) -> list[str]:
    # CV in application instructions means a résumé, not computer vision.
    cv_tag = re.search(r"(?:^|[,;/])\s*cv\s*(?:$|[,;/])", topics)
    return [
        label for label, pattern in _SUBJECTS.items()
        if (label == "CV" and cv_tag) or re.search(rf"\b(?:{pattern})\b", text)
    ]


def _kind(text: str, draft: str) -> str:
    internship = re.search(
        r"\b(?:стажировк\w*|стажер\w*|interns?|internships?|fellowships?|research program(?:me)?s?)\b", text
    )
    if not internship and not re.search(r"#стажировка\b", draft):
        return "Школа"
    if re.search(r"\b(?:школ[ауы]|schools?(?! of\b))\b", text):
        return "Школа и стажировка"
    return "Стажировка"


_DENIAL = re.compile(
    r"\b(?:нет|без (?:финансов\w+ )?(?:стипенди|грант|поддержк|компенсац|зарплат|финансирован)\w*|"
    r"отсутств\w*|недоступ\w*|закрыт\w*|не (?:объяв|предусмотр|предостав|указан|оплачива|"
    r"подтвержд|опубликован|выплач|покрыва|доступ|выдел|буд|планир|предлаг)\w*|no|not available)\b"
)


def _offers(text: str) -> str:
    # A shared denial may apply to an entire list: «стипендии и компенсации
    # не объявлены». Keep independent positive clauses in the same cell.
    clauses = re.split(r"[.;!?\n]|\b(?:но|однако)\b|,\s*(?=есть |доступн|возможн)", text)
    return "\n".join(clause for clause in clauses if not _DENIAL.search(clause))


def _funding(cost: str, details: str) -> list[str]:
    # H describes the program itself. In I a free application or a paid hotel
    # is not evidence about the price of participation.
    result = []
    if re.search(r"\b(?<!не )(?:бесплатн\w*|без оплаты|без взноса|участие оплачивают организаторы|free)\b", cost):
        result.append("Бесплатно")
    if re.search(r"\b(?<!не )платн\w*\b|^\s*(?:[€$£]\s*\d|\d[\d ,.]*\s*(?:[€$£₽]|[a-z]{3}\b|руб))", cost):
        result.append("Платно")

    offers = _offers(f"{cost}\n{details}")
    if re.search(r"\b(?:полное финансирование|полностью финансиру\w*|полное покрытие расходов|fully funded)\b", offers):
        result.append("Полное финансирование")
    if re.search(r"\b(?:стипенди\w*|scholarships?|stipends?)\b", offers):
        result.append("Стипендия")
    if re.search(r"\b(?:зарплат\w*|заработная плата|оплачиваемая стажировка|paid internship|salary)\b", offers):
        result.append("Оплачиваемая стажировка")
    if re.search(
        r"\b(?:поддержк\w*|грант\w*|компенсаци\w*|возмеща\w*|возмещение|освобождени\w* от взноса|"
        r"финансов\w+ помощ\w*|частичное финансирование|financial aid|grants?|fee waivers?)\b", offers
    ):
        result.append("Поддержка")
    return result


def facets(*, title: str, topics: str, draft: str, dates_place: str, format: str, cost: str, cost_details: str) -> dict:
    draft = _normalize(draft)
    topics = _normalize(topics)
    dates_place = _normalize(dates_place)
    cost = _normalize(cost)
    location = re.search(r"(?m)^\s*(?:где|место(?: проведения)?):[ \t]*(.+)$", draft)
    place = location.group(1) if location else ""
    lines = re.finditer(r"(?m)^\s*(\S[^\n]*)", draft)
    lead = " ".join(line[1] for line in islice(lines, 2))
    description = f"{_normalize(title)} {topics} {lead}"
    return {
        "countries": _countries(dates_place) or _countries(place),
        "subjects": _subjects(topics, description),
        "mode": _mode(_normalize(format)) or _mode(dates_place) or _mode(place),
        "funding": _funding(cost, _normalize(cost_details)),
        "kind": _kind(f"{description} {dates_place} {cost}", draft),
    }
