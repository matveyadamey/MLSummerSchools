# Чек-лист деплоя ML Schools

## 1. Создать публичный GitHub-репозиторий

Создай пустой репозиторий, например `ml-schools`, без README.

В проекте выполни:

```powershell
python scripts/check_secrets.py
git status --short

git branch -M main
git remote add origin https://github.com/<USER>/ml-schools.git

git add -A
git diff --cached --stat
git diff --cached

git commit -m "Prepare ML Schools deployment"
git push -u origin main
```

Не должны попасть в Git:

- `.clasp.json`
- `.clasprc.json`
- `.secrets/`
- `.env`
- `.monitor/`
- JSON-файлы с credentials

## 2. Настроить Google Cloud

1. Создай Google Cloud project.
2. Включи Google Sheets API.
3. Создай сервисный аккаунт `viewer`.
4. Создай отдельный сервисный аккаунт `editor`.
5. Дай им доступ к таблице:
   - `viewer` — только Viewer;
   - `editor` — Editor.
6. Скачай оба JSON-ключа.

Локально положи их в:

```text
.secrets/google-service-account-viewer.json
.secrets/google-service-account-editor.json
```

## 3. Добавить GitHub Secret

В GitHub открой:

`Settings → Secrets and variables → Actions → New repository secret`

Создай секрет:

```text
GOOGLE_SERVICE_ACCOUNT_JSON
```

Вставь туда JSON только аккаунта `viewer`.

## 4. Настроить GitHub Pages

1. Открой `Settings → Pages`.
2. В Source выбери `GitHub Actions`.
3. Открой `Actions`.
4. Запусти `Build and publish landing`.
5. Убедись, что workflow завершился успешно.

## 5. Закрыть Google Sheets

После успешной сборки:

1. Открой настройки общего доступа таблицы.
2. Поставь `Ограниченный доступ`.
3. Проверь, что сервисные аккаунты сохранили свои права.
4. Открой `Файл → Поделиться → Опубликовать в интернете`.
5. Если публикация включена — нажми `Остановить публикацию`.
6. Снова запусти GitHub Actions.
7. Убедись, что workflow снова зелёный.

Таблица должна быть приватной. Публичным остаётся только очищенный каталог сайта.

## 6. Развернуть Apps Script

Для существующей таблицы не запускай `setup()` — он создаёт новую форму и таблицу.

В Apps Script добавь файлы:

```text
predlozhka.gs
watchAlerts.gs
api.gs
admin.html
appsscript.json
```

Затем:

1. Включи Google Slides API.
2. Проверь часовой пояс `Europe/Moscow`.
3. В Script Properties задай:
   - `TELEGRAM_BOT_TOKEN`;
   - `ADMIN_CHAT_ID`;
   - `CHANNEL_ID`;
   - `WEB_APP_URL`.
4. Создай deployment:
   - `Deploy → New deployment`;
   - тип `Web app`;
   - запуск от имени владельца;
   - доступ `Anyone`.
5. Скопируй URL с `/exec` в `WEB_APP_URL`.
6. Запусти:
   - `enableApi()`;
   - `enableModeration()`;
   - `enableWatchAlerts()`.
7. Проверь `checkWebhook()` и превью карточки.

После изменения Apps Script всегда создавай новую версию deployment.

## 7. Настроить локальный мониторинг

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt

$env:GOOGLE_SERVICE_ACCOUNT_JSON = Get-Content .secrets\google-service-account-viewer.json -Raw
$env:GOOGLE_SHEETS_EDITOR_JSON = Get-Content .secrets\google-service-account-editor.json -Raw

python monitor.py
```

Мониторинг читает таблицу через `viewer`, а записывает изменения через отдельный `editor`.

## 8. Проверить сайт

Проверь:

- каталог;
- карточку программы;
- календарь;
- Modern AI;
- Academic;
- Linear;
- светлую и тёмную темы;
- отсутствие заметок, Telegram ID и служебных полей.

Перед каждым push:

```powershell
python scripts/check_secrets.py
git diff --cached
```

Текущие проверки:

- каталог: 27 тестов OK;
- мониторинг: 30 тестов OK;
- секреты в репозитории: не найдены.
