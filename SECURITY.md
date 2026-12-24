# Безопасность

## Где могут находиться секреты

| Секрет | Где хранить | Где не хранить |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Apps Script Script Properties | `.gs`, GitHub issue, Telegram |
| `WEBHOOK_SECRET` | генерирует `enableModeration()` в Script Properties | URL в документации, скриншоты |
| `API_TOKEN` | генерирует `enableApi()` в Script Properties | Git, публичный URL, HTML |
| `ADMIN_CHAT_ID`, `CHANNEL_ID` | Script Properties | исходники, если нет необходимости |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | GitHub Actions Secret, сервисный аккаунт Viewer | репозиторий и локальный shell history |
| `GOOGLE_SHEETS_EDITOR_JSON` | только локальный `.secrets/`, сервисный аккаунт Editor | GitHub Actions и репозиторий |
| OAuth/clasp credentials | локальный профиль `clasp` | репозиторий и общий архив |
| приватные ключи и service-account JSON | секретное хранилище владельца | репозиторий и Google Drive общего доступа |

ID таблицы и публичные URL не являются секретами. Токены и ключи — являются.

## Правила перед каждым push

```powershell
python scripts/check_secrets.py
```

Проверка ищет приватные ключи, Telegram bot token, GitHub token, Google API key и похожие присваивания в отслеживаемых и новых файлах рабочей копии. Игнорируемые локальные файлы, включая `.secrets/`, не сканируются, если не добавлены в Git. Проверка не заменяет ручной просмотр подготовленного diff.

Дополнительно:

```powershell
git status --short
git diff --cached --stat
git diff --cached
```

Не используйте `git add .`, пока не проверили `.monitor/`, `.env`, `.clasp.json`, скриншоты и новые файлы.

## Обязательные запреты

- Не коммитить `.clasp.json`, `.clasprc.json`, `.env*`, `*.pem`, `*.key`, `service-account*.json` и OAuth credentials.
- Не передавать `WEBHOOK_SECRET`, `API_TOKEN` или Telegram session token в query string, issue, commit message или публичный чат.
- Не вставлять токены в `README.md`, тестовые фикстуры и screenshots.
- Сессионный токен избранного хранится только в `localStorage` браузера и отзывается кнопкой «Выйти».
- Не добавлять в публичный каталог черновики постов, заметки модератора, Telegram ID и контакты авторов.
- Не давать Apps Script-проекту лишние OAuth scopes без причины.
- Не использовать один Telegram bot token в нескольких независимых проектах.

## Ротация

### API editor token

Если токен API мог раскрыться:

1. Запустите `disableApi()`.
2. Запустите `enableApi()` — будет создан новый `API_TOKEN`.
3. Передайте новый токен только администраторам.
4. Проверьте журнал Apps Script и историю изменений таблицы.

### Telegram bot token

Если утёк токен Telegram:

1. Откройте `@BotFather`.
2. Выполните `/revoke` для старого токена и получите новый.
3. Замените `TELEGRAM_BOT_TOKEN` в Script Properties.
4. Проверьте `getMe`, права в канале, `checkWebhook()` и тестовое превью.
5. Удалите старый webhook, если он указывал на другой проект.

### Webhook secret

Если раскрыт полный webhook URL или `WEBHOOK_SECRET`:

1. Запустите `disableModeration()`.
2. Запустите `enableModeration()` — секрет будет создан заново.
3. Проверьте, что webhook указывает на текущий `/exec`.

## Что делать при случайном коммите секрета

1. Сразу отзовите или замените секрет у владельца: удаление строки из нового commit недостаточно.
2. Не вставляйте секрет в новый commit для «исправления».
3. Проверьте GitHub Actions, Apps Script executions, историю таблицы и Telegram webhook.
4. Удалите секрет из истории Git только после ротации и согласования с владельцем репозитория.
5. Зафиксируйте факт и время инцидента в закрытом канале админов, не в публичном issue.

## Модель доступа

Веб-приложение Apps Script доступно анонимно, потому что Telegram должен доставлять webhook без входа Google. Доступ к редактированию отделён от этого API_TOKEN: без токена `admin.html` не получает список и не может менять таблицу.

Для более строгого режима можно вынести редактор в отдельное deployment с доступом «только пользователи домена» и Google-аутентификацией. Это отдельное усиление; текущий публичный webhook не должен получать Google login.
