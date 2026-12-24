# ML Schools

Каталог ML/AI-школ и исследовательских стажировок для студентов из России.

## С чего начать

1. Развёртывание GitHub Pages и Apps Script: [`DEPLOYMENT.md`](DEPLOYMENT.md).
2. Ключи, токены и действия при утечке: [`SECURITY.md`](SECURITY.md).

Правила модерации, список источников и инструкции для редакторов хранятся отдельно от публичного репозитория.

## Карта проекта

| Путь | Назначение |
| --- | --- |
| `monitor.py` | Локальная сверка официальных страниц, списка наблюдения и отчётов |
| `watchlist.py` | Синхронизация кандидатов из `schools.md` с листом «Наблюдение» |
| `page_watch.py` | Безопасное чтение публичных страниц и поиск изменений |
| `telegram_feed.py` | Чтение публичных превью Telegram без открытия ссылок из сообщений |
| `predlozhka.gs` | Форма, Telegram-бот, модерация, публикация и планирование |
| `watchAlerts.gs` | Предупреждения по кандидатам из «Наблюдения» |
| `favorites.gs` | Telegram-вход, синхронизация избранного и напоминания о дедлайнах |
| `api.gs` | Публичный API каталога и серверные методы редактора |
| `admin.html` | Защищённый редактор разрешённых полей таблицы |
| `site/build_data.py` | Экспорт безопасного публичного JSON из Google Sheets |
| `docs/` | Статический лендинг GitHub Pages |
| `test_monitor.py` | Тесты мониторинга |
| `site/test_*.py` | Тесты экспорта, описаний и фильтров каталога |
| `scripts/check_secrets.py` | Локальная проверка случайно добавленных ключей |

## Локальная разработка

Windows PowerShell:

Для тестов ключи не нужны. Для экспорта каталога положите ключ сервисного аккаунта Viewer в `.secrets/google-service-account-viewer.json`. Ключ Editor для сайта не нужен.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m unittest discover -s site
python -m unittest test_monitor.py
python scripts/check_secrets.py
$env:GOOGLE_SERVICE_ACCOUNT_JSON = Get-Content .secrets\google-service-account-viewer.json -Raw
python site/build_data.py
if ($LASTEXITCODE -eq 0) { python -m http.server 8765 --directory docs }
```

Откройте <http://localhost:8765/>. Каталог `docs/data/programs.json` не хранится в Git. Если он уже собран локально, для просмотра достаточно `python -m http.server 8765 --directory docs`.

## Рабочий процесс администратора

- Факты проверяются на официальном сайте организатора.
- Рабочая таблица остаётся единой базой; строки `Form Responses 1` нельзя сортировать вручную.
- Публикация и отклонение выполняются последней карточкой в чате админов.
- Служебные поля, Telegram ID и заметки модератора не попадают на публичный сайт.
- Для локального мониторинга нужны отдельные рабочие файлы и ключ Editor. См. [настройку мониторинга](DEPLOYMENT.md#3-локальный-мониторинг).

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
