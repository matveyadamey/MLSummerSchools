"""Lightweight change detection for public programme pages. Never edits the sheet."""
import gzip
import hashlib
import ipaddress
import json
import logging
import re
import socket
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

import requests
import urllib3

MAX_BYTES = 8 * 1024 * 1024


class PageText(HTMLParser):
    """Keep visible text, dates and link destinations, not scripts, styling or hidden inputs."""
    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = []

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'svg', 'template'):
            self.hidden.append(tag)
        if self.hidden:
            return
        if tag in ('br', 'div', 'p', 'li', 'td', 'tr', 'h1', 'h2', 'h3', 'section'):
            self.parts.append(' ')
        if tag in ('a', 'time', 'form'):
            attr = {'a': 'href', 'time': 'datetime', 'form': 'action'}[tag]
            value = dict(attrs).get(attr)
            if value and not value.startswith(('#', 'javascript:', 'data:')):
                self.parts.extend((' ', value, ' '))

    def handle_endtag(self, tag):
        if self.hidden and self.hidden[-1] == tag:
            self.hidden.pop()

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def public_host(url):
    # Form responses are untrusted. Check every redirect before requesting it.
    parsed = urlsplit(url)
    host = parsed.hostname
    if not host or parsed.scheme != 'https' or parsed.username is not None or parsed.port not in (None, 443):
        raise ValueError('Нужен публичный HTTPS-адрес')
    ips = [ipaddress.ip_address(info[4][0])
           for info in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]
    if not ips or any(not ip.is_global or ip.is_multicast for ip in ips):
        raise ValueError('Непубличный адрес')
    # Pin the checked IP, keeping the original name for TLS and Host.
    return str(min(ips, key=lambda ip: ip.version)), host.encode('idna').decode('ascii')


def read_page(url):
    url = re.sub('^http:', 'https:', url)
    for _ in range(6):
        ip, host = public_host(url)
        with urllib3.HTTPSConnectionPool(ip, server_hostname=host, assert_hostname=host,
                                         cert_reqs='CERT_REQUIRED', ca_certs=requests.certs.where(),
                                         timeout=urllib3.Timeout(connect=5, read=12)) as pool, pool.urlopen(
                'GET', urllib3.util.parse_url(url).request_uri,
                headers={'Host': host}, preload_content=False, redirect=False, retries=False) as response:
            if response.get_redirect_location():
                url = urljoin(url, response.headers['Location'])
                continue
            if response.status >= 500:
                raise ConnectionError(f'HTTP {response.status}')
            if response.status != 200:
                raise ValueError(f'HTTP {response.status}')
            body = bytearray()
            for block in response.stream(65536):
                if len(body) + len(block) > MAX_BYTES:
                    raise ValueError('Страница превышает лимит размера')
                body.extend(block)
            if body.startswith(b'%PDF-'):
                return 'PDF:' + hashlib.sha256(body).hexdigest()
            content_type = response.headers.get('Content-Type', '').lower()
            if 'html' not in content_type and 'text/plain' not in content_type:
                raise ValueError('Неподдерживаемый тип страницы')
            encoding = requests.utils.get_encoding_from_headers(response.headers) if 'charset=' in content_type else 'utf-8'
            parser = PageText()
            parser.feed(body.decode(encoding or 'utf-8', errors='replace'))
            parser.close()
            text = ' '.join(''.join(parser.parts).split())
            if not text:
                raise ValueError('Нет статического текста')
            return text
    raise ValueError('Слишком много перенаправлений')


def fetch(url):
    for attempt in range(2):
        try:
            return read_page(url)
        except (urllib3.exceptions.HTTPError, OSError, ValueError, LookupError) as exc:
            if not attempt and isinstance(exc, (urllib3.exceptions.TimeoutError, urllib3.exceptions.ProtocolError,
                                                ConnectionError, socket.gaierror)):
                continue
            logging.warning('Нет снимка %s: %s', url, exc)
            return None


def identity(item):
    # Sheet row numbers and synthetic watch IDs can both move between runs.
    return '\n'.join((item['B'], item['C'])) if 'B' in item else item['watch']


def source_urls(item):
    return re.findall(r'https?://[^\s)]+', item.get('C', '') + ' ' + item.get('watch', ''))


def scan(tasks, previous, full):
    addresses = {i: source_urls(item) for i, item in tasks.items()}
    urls = dict.fromkeys(url for group in addresses.values() for url in group)
    with ThreadPoolExecutor(max_workers=6) as pool:
        fetched = dict(zip(urls, pool.map(fetch, urls)))
    old = previous.get('pages', {})
    pages = {url: text if text is not None else old.get(url) for url, text in fetched.items()}
    changed = {url for url, text in pages.items() if text != old.get(url)}
    pending = set(previous.get('pending', []))
    selected = {}
    for i, item in tasks.items():
        updates = sorted(changed.intersection(addresses[i]))
        # A replacement URL changes the watch identity. Even if its first fetch
        # failed, send it to research once; a failed fetch is not a page change.
        if full or updates or identity(item) in pending or any(url not in old for url in addresses[i]):
            selected[i] = item
            if updates and not full:
                selected[i] = {**item, 'changed_pages': updates}
                logging.info('Изменились страницы %s: %s', i, updates)
    logging.info('Снимки: %d из %d, изменились: %d, на сверку: %d из %d',
                 len(urls) - sum(v is None for v in fetched.values()), len(urls),
                 len(changed), len(selected), len(tasks))
    return selected, pages


def load(directory):
    path = directory / 'pages.json.gz'
    if not path.exists():
        return {}
    with gzip.open(path, 'rt', encoding='utf-8') as file:
        return json.load(file)


def save(directory, day, pages, pending, *, discovery_pending=False):
    path = directory / 'pages.json.gz'
    tmp = path.with_suffix('.tmp')
    with gzip.open(tmp, 'wt', encoding='utf-8', compresslevel=1) as file:
        json.dump({'day': day, 'pages': pages, 'pending': sorted(pending),
                   'discovery_pending': discovery_pending}, file, ensure_ascii=False)
    tmp.replace(path)
