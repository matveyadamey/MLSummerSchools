# ML Schools

Каталог ML/AI-школ и исследовательских стажировок для студентов из России.

## С чего начать

1. Правила проверки фактов: [`.cursor/skills/check-schools/SKILL.md`](.cursor/skills/check-schools/SKILL.md).
2. Список источников и программ: [`.cursor/skills/check-schools/schools.md`](.cursor/skills/check-schools/schools.md).
3. Правила модерации и публикации: [`ADMINS.md`](ADMINS.md).
4. Развёртывание GitHub Pages и Apps Script: [`DEPLOYMENT.md`](DEPLOYMENT.md).
5. Ключи, токены и действия при утечке: [`SECURITY.md`](SECURITY.md).

## Карта проекта

| Путь | Назначение |
| --- | --- |
| `monitor.py` | Локальная сверка официальных страниц, списка наблюдения и отчётов |
| `watchlist.py` | Синхронизация кандидатов из `schools.md` с листом «Наблюдение» |
| `page_watch.py` | Безопасное чтение публичных страниц и поиск изменений |
| `telegram_feed.py` | Чтение публичных превью Telegram без открытия ссылок из сообщений |
| `predlozhka.gs` | Форма, Telegram-бот, модерация, публикация и планирование |
| `watchAlerts.gs` | Предупреждения по кандидатам из «Наблюдения» |
| `api.gs` | Публичный API каталога и серверные методы редактора |
| `admin.html` | Защищённый редактор разрешённых полей таблицы |
| `site/build_data.py` | Экспорт безопасного публичного JSON из Google Sheets |
| `docs/` | Статический лендинг GitHub Pages |
| `test_monitor.py` | Тесты мониторинга |
| `site/test_*.py` | Тесты экспорта, описаний и фильтров каталога |
| `scripts/check_secrets.py` | Локальная проверка случайно добавленных ключей |

## Локальная разработка

Windows PowerShell:

Скачайте сервисный account JSON в `.secrets/google-service-account.json` только для локального запуска; папка игнорируется Git.

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
$env:GOOGLE_SERVICE_ACCOUNT_JSON = Get-Content .secrets\google-service-account-viewer.json -Raw
$env:GOOGLE_SHEETS_EDITOR_JSON = Get-Content .secrets\google-service-account-editor.json -Raw
python -m unittest discover -s site
python -m unittest test_monitor.py
python scripts/check_secrets.py
python -m http.server 8765 --directory docs
```

Откройте <http://localhost:8765/>. Лендинг находится в `docs/`, а не в корне репозитория.

## Рабочий процесс администратора

- Факты проверяются на официальном сайте организатора.
- Рабочая таблица остаётся единой базой; строки `Form Responses 1` нельзя сортировать вручную.
- Публикация и отклонение выполняются последней карточкой в чате админов.
- Служебные поля, Telegram ID и заметки модератора не попадают на публичный сайт.
- Полная инструкция: [`ADMINS.md`](ADMINS.md).

## Деплой

- **GitHub Pages** публикует `docs/` через `.github/workflows/pages.yml`, читая Google Sheets через read-only secret.
- **Google Apps Script** запускает Telegram-бота, API и редактор таблицы.
- Подробный порядок, обновление версии и откат: [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Безопасность

Никогда не добавляйте в Git токены Telegram, секрет вебхука, токен API редактора, `.clasprc.json`, OAuth-файлы или приватные ключи. Перед push запускайте:

```powershell
python scripts/check_secrets.py
```

Список игнорируемых секретных файлов и план ротации: [`SECURITY.md`](SECURITY.md).
