"""Fail on high-confidence credentials without printing their values."""
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
SKIP_SUFFIXES = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.pyc'}
PATTERNS = (
    ('private key', re.compile(r'-----BEGIN (?:(?:RSA|OPENSSH|EC|DSA|ENCRYPTED) )?PRIVATE KEY-----')),
    ('Telegram bot token', re.compile(r'\b\d{8,10}:[A-Za-z0-9_-]{35}\b')),
    ('GitHub token', re.compile(r'\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}\b')),
    ('Google API key', re.compile(r'\bAIza[0-9A-Za-z_-]{20,}\b')),
    ('secret assignment', re.compile(
        r'\b(?:API_TOKEN|WEBHOOK_SECRET|TELEGRAM_BOT_TOKEN|API_KEY|PRIVATE_KEY|PASSWORD)\b'
        r'\s*[:=]\s*["\'][^"\']{16,}["\']'
    )),
)


def files():
    # Include new files before staging, but not ignored local credentials.
    names = subprocess.check_output(
        ['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=ROOT
    )
    for name in names.decode('utf-8').split('\0'):
        path = ROOT / name
        if path.suffix.lower() not in SKIP_SUFFIXES and path.is_file() and not path.is_symlink():
            yield path


def main():
    findings = []
    for path in files():
        try:
            lines = path.read_text(encoding='utf-8').splitlines()
        except (OSError, UnicodeDecodeError):
            continue
        for number, line in enumerate(lines, 1):
            for name, pattern in PATTERNS:
                if pattern.search(line):
                    findings.append(f'{path.relative_to(ROOT)}:{number}: {name}')
    if findings:
        print('Potential credentials found; values are intentionally hidden:', file=sys.stderr)
        print('\n'.join(findings), file=sys.stderr)
        return 1
    print('No high-confidence credentials found.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
