"""Read public Telegram previews. Never follow links embedded in messages."""
import hashlib
import json
import re
from html.parser import HTMLParser

import requests

CHANNELS = (
    'airi_research_institute', 'Skoltech_SMILES', 'fcs_hse', 'Young_and_Yandex',
    'kartoshka_Frei', 'we_project', 'worldabroad', 'edu_traveler', 'NUKUDA7',
    'studyqa', 'ai_safety_digest',
)
# General research programmes often list ML projects only on the application site.
OPPORTUNITY = re.compile(
    r'школ|стаж[её]р|стажиров|интенсив|исследовательск|летн\w* программ|зимн\w* программ|'
    r'набор|при[её]м заявок|school|intern\b|internship|fellowship|research program|'
    r'summer|winter|bootcamp|residency|applications? open|\b(?:ML|AI|ИИ|LLM|NLP)\b|'
    r'машинн\w+ обучен|искусственн\w+ интеллект', re.I)


class Preview(HTMLParser):
    def __init__(self, channel):
        super().__init__()
        self.channel = channel.lower()
        self.posts = {}
        self.current = None
        self.text_depth = 0
        self.before = None

    def handle_starttag(self, tag, attrs):
        if tag not in ('div', 'a', 'br'):
            return
        attrs = dict(attrs)
        classes = attrs.get('class', '').split()
        if 'data-before' in attrs:
            self.before = int(attrs['data-before'])
        if 'tgme_widget_message' in classes:
            channel, _, number = attrs.get('data-post', '').partition('/')
            if channel.lower() != self.channel or not number.isdecimal():
                raise ValueError('Неожиданный адрес поста Telegram')
            self.current = {'url': f'https://t.me/{channel}/{number}', 'text': [], 'links': []}
            self.posts[int(number)] = self.current
            self.text_depth = 0
        if self.current is None:
            return
        if tag == 'div' and (self.text_depth or 'tgme_widget_message_text' in classes):
            self.text_depth += 1
        if tag == 'br' and self.text_depth:
            self.current['text'].append(' ')
        if tag == 'a' and (self.text_depth or 'tgme_widget_message_inline_button' in classes):
            href = attrs.get('href', '')
            if href.startswith('https://') and href not in self.current['links']:
                self.current['links'].append(href)

    def handle_endtag(self, tag):
        if tag == 'div' and self.text_depth:
            self.text_depth -= 1

    def handle_data(self, data):
        if self.text_depth:
            self.current['text'].append(data)


def fetch(channel, previous, pending=()):
    """Merge fresh posts and edits with unfinished work, even beyond the latest page."""
    last = max(map(int, previous), default=0)
    before = None
    recent = {}
    candidates = {post['url']: post for post in pending}
    while True:
        response = requests.get(f'https://t.me/s/{channel}', params={'before': before}, timeout=15)
        response.raise_for_status()
        page = Preview(channel)
        page.feed(response.content.decode('utf-8'))
        page.close()
        if not page.posts or (before and max(page.posts) >= before):
            raise ValueError('Нет доступных постов или Telegram повторил страницу')
        for number, post in page.posts.items():
            post['text'] = ' '.join(''.join(post['text']).split())
            fingerprint = hashlib.sha256(json.dumps(post, ensure_ascii=False).encode()).hexdigest()
            if before is None:
                recent[str(number)] = fingerprint
            if post['url'] not in candidates and number <= last and previous.get(str(number), fingerprint) == fingerprint:
                continue
            if OPPORTUNITY.search(post['text']):
                candidates[post['url']] = post
            else:
                candidates.pop(post['url'], None)
        if not last or min(page.posts) <= last or not page.before:
            break
        before = page.before
    return list(candidates.values()), recent


def load(directory):
    path = directory / 'telegram.json'
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}


def save(directory, checkpoints):
    path = directory / 'telegram.json'
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(checkpoints), encoding='utf-8')
    tmp.replace(path)
