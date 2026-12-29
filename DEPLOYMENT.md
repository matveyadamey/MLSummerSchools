# Развёртывание

Репозиторий разделён на два независимых контура:

1. **GitHub Pages** — публичный каталог из `docs/`.
2. **Google Apps Script** — рабочая таблица, Telegram-бот, API и редактор.

Секреты хранятся только в Script Properties, локальном профиле `clasp` или секретах GitHub Actions. В исходники их не добавляем.

## 1. GitHub Pages

### Первый запуск

1. Создайте репозиторий. В **Settings → Pages → Build and deployment → Source** выберите **GitHub Actions**. При ошибке `Get Pages site failed: Not Found` проверьте эту настройку.
2. Настройте доступ Viewer и секрет `GOOGLE_SERVICE_ACCOUNT_JSON` по инструкции ниже. Таблицу не открывайте для всех.
3. Отправьте исходники в `main` или выберите **Actions → Build and publish landing → Run workflow**. Изменение секрета само по себе не запускает сборку.
4. После зелёного запуска откройте URL из job `deploy` и проверьте каталог.

Workflow делает всё сам:

- устанавливает Python и зависимости из `requirements-site.txt`;
- запускает тесты `site`;
- получает вкладки Google Sheets через Sheets API с read-only сервисным аккаунтом;
- создаёт `docs/data/programs.json` заново при каждой сборке; файл не хранится в Git;
- публикует `docs/`.

Плановый запуск — раз в день. Изменения в `docs/`, `site/` и экспортере запускают публикацию автоматически.

### Приватность таблицы

Рабочая таблица должна быть **закрыта от публичного доступа**. GitHub Actions читает её через секрет `GOOGLE_SERVICE_ACCOUNT_JSON`.

1. В Google Cloud включите Google Sheets API.
2. Создайте два сервисных аккаунта без лишних ролей: `viewer` для GitHub Actions и `editor` только для локального мониторинга.
3. Поделитесь Google Sheets с email `viewer` на уровне **Viewer**, а `editor` — на уровне **Editor**.
4. В GitHub откройте **Settings → Secrets and variables → Actions → New repository secret**.
5. Назовите секрет `GOOGLE_SERVICE_ACCOUNT_JSON` и вставьте JSON только `viewer`.
6. JSON `editor` храните только локально в `.secrets/`.
7. Проверьте workflow ручным запуском.

JSON сервисного аккаунта не добавляйте в репозиторий и не отправляйте администраторам. Если секрет отсутствует или таблица недоступна, workflow должен завершиться ошибкой, а не публиковать устаревшие или придуманные данные.

## 2. Google Apps Script

### Создание проекта

1. Откройте <https://script.google.com> и создайте standalone-проект.
2. Добавьте файлы `predlozhka.gs`, `watchAlerts.gs`, `api.gs`, `admin.html` и `appsscript.json`.
3. Включите **Services → Google Slides API**. Манифест уже содержит нужный advanced service.
4. В **Project Settings** проверьте часовой пояс `Europe/Moscow`.

Можно синхронизировать файлы через `clasp`:

```powershell
npm install -g @google/clasp
clasp login
Copy-Item .clasp.json.example .clasp.json
# впишите scriptId своего Apps Script-проекта в .clasp.json
clasp push
```

`.claspignore` оставляет для Apps Script только `.gs`, `admin.html` и `appsscript.json`; не удаляйте его перед `clasp push`. `.clasp.json` и `.clasprc.json` игнорируются Git. Файл `.clasprc.json` никогда не передавайте другим администраторам.

### Инициализация таблицы и формы

В редакторе Apps Script запускайте по порядку:

1. `setup()` — создаёт форму и таблицу.
2. `setupColumns()` — добавляет служебные колонки после появления первой строки формы.
3. В **Project Settings → Script properties** задайте значения:
   - `TELEGRAM_BOT_TOKEN` — токен бота;
   - `ADMIN_CHAT_ID` — ID чата админов;
   - `CHANNEL_ID` — ID канала;
   - `WEB_APP_URL` — URL веб-приложения с `/exec`.
4. `findChatId()` — найдите ID чата после сообщения в нём.
5. Проверьте права бота в канале.

Значения вводятся в Script Properties вручную. Не вставляйте их в `.gs`, README, issue или Telegram.

### Веб-приложение и Telegram

1. Выберите **Deploy → New deployment → Web app**.
2. Выполнение: **от имени владельца проекта**.
3. Доступ: **Anyone**, включая анонимных пользователей. Это требуется Telegram для webhook.
4. Скопируйте URL с окончанием `/exec` в `WEB_APP_URL`.
5. Запустите `enableModeration()`.
6. Проверьте `checkWebhook()` и нажмите «Превью обложки».

После каждого изменения `.gs`, `admin.html` или `appsscript.json` создавайте новую версию через **Deploy → Manage deployments → Edit → New version**. Простое сохранение кода не обновляет уже опубликованное веб-приложение.

Не используйте `/dev` в Telegram. Не публикуйте полный webhook URL с `secret`.

### API и редактор таблицы

1. Убедитесь, что `api.gs` и `admin.html` находятся в том же Apps Script-проекте.
2. Запустите `enableApi()`.
3. Токен возьмите только из журнала Apps Script и передайте администраторам безопасным каналом.
4. Редактор: `WEB_APP_URL?page=admin`.
5. Публичный API: `WEB_APP_URL?action=catalog`.
6. Для лендинга можно открыть `https://<pages-url>/?api=WEB_APP_URL`.

Токен API не добавляйте в URL: редактор принимает его в форме, а сервер проверяет через `apiAdminList` и `apiAdminUpdate`. Через редактор нельзя менять статус, Telegram-пост и служебные поля.

`PUBLIC_CATALOG_URL` — необязательное Script Property с URL публичного `programs.json`. Если оно задано, API возвращает этот проверенный каталог. Без него API отдаёт сокращённую безопасную выборку из таблицы.

### Избранное и уведомления Telegram

Для синхронизации избранного между браузерами добавьте файл `favorites.gs` в тот же Apps Script-проект и создайте новую версию deployment.

1. Убедитесь, что у бота есть личный чат с пользователем: пользователь должен открыть бота хотя бы один раз.
2. Запустите `enableFavorites()` от имени владельца проекта.
3. Скрипт создаст отдельную закрытую Google-таблицу для сессий и избранного. Не публикуйте её и не выдавайте к ней доступ.
4. В GitHub откройте **Settings → Secrets and variables → Actions → Variables** и создайте переменную `APPS_SCRIPT_WEB_APP_URL` со значением URL Apps Script с `/exec`. Запустите workflow вручную после изменения переменной. В production сайт берёт только этот проверенный URL; произвольный `?api=` игнорируется.
5. На сайте пользователь нажимает «Войти через Telegram». Сайт открывает бота по Telegram deep-link с готовым одноразовым кодом; пользователю остаётся нажать **Start**.
6. После входа локальное и серверное избранное объединяются. Гостевой режим через `localStorage` продолжает работать без входа.
7. В боте команда `/favorites` показывает сохранённые программы, их дедлайны и ссылки на карточки сайта. Для другого адреса сайта задай Script Property `FAVORITES_SITE_URL`; по умолчанию используется GitHub Pages проекта.
8. `sendFavoriteAlerts` запускается каждый час и отправляет напоминания за 7, 3 и 1 день до дедлайна. Повторный запуск `enableFavorites()` не создаёт второй триггер.

Сессия действует 30 дней. За 7 дней до окончания в окне синхронизации появляется предупреждение. Чтобы продлить активную сессию, нажмите «Продлить на 30 дней через Telegram» и введите на сайте восьмизначный код из личного чата с ботом. Код действует до 10 минут, но не дольше сессии. Доступно 5 попыток; новый код можно запросить через минуту. Если сессия истекла, войдите заново.

После подтверждения сайт получает новый токен на 30 дней с момента подтверждения. Старый токен сразу перестаёт действовать, остальные устройства остаются подключёнными. Сервер хранит только хэши токенов. Не передавайте токены в URL, issue или Telegram. При обновлении сначала опубликуйте новую версию Apps Script по прежнему URL, затем обновите сайт. Отключите старые доступные развёртывания с продлением без подтверждения.

### Предупреждения

Для предупреждений по листу «Наблюдение»:

1. Добавьте `watchAlerts.gs`.
2. Запустите `enableWatchAlerts()`.
3. Проверьте сообщение в чате админов.

Повторный запуск не создаёт второй триггер.

## 3. Локальный мониторинг

Перед запуском восстановите `SKILL.md` и `schools.md` в `.cursor/skills/check-schools/` из закрытой резервной копии. В этих файлах находятся правила проверки и рабочий список программ. Не заменяйте список пустым: мониторинг синхронизирует его с таблицей. Для сайта и тестов эти файлы не нужны.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
$env:GOOGLE_SERVICE_ACCOUNT_JSON = Get-Content .secrets\google-service-account-viewer.json -Raw
$env:GOOGLE_SHEETS_EDITOR_JSON = Get-Content .secrets\google-service-account-editor.json -Raw
python monitor.py
```

Положите два JSON сервисных аккаунта только локально: viewer в
`.secrets/google-service-account-viewer.json`, editor в
`.secrets/google-service-account-editor.json`. Папка игнорируется Git.
GitHub Actions получает только viewer secret. Мониторинг читает приватную таблицу viewer-ключом,
а изменения записывает editor-ключом через Sheets API. Не используйте editor JSON в GitHub Actions.

## 4. Обновление без простоя

1. Сначала измените код в отдельной ветке.
2. Запустите тесты и `scripts/check_secrets.py`.
3. Влейте изменения в `main` — GitHub Pages обновится workflow.
4. Для Apps Script синхронизируйте код, создайте новую версию deployment и проверьте webhook.
5. Откройте каталог, карточку программы и админ-редактор.
6. Только после проверки включайте новые триггеры или модерацию.

Перед обновлением Apps Script запишите даты запланированных постов. После новой версии проверьте, что webhook и триггеры не продублировались.

## 5. Откат

- **GitHub Pages:** верните последний рабочий commit в `main` или запустите workflow на нём.
- **Apps Script:** в **Deploy → Manage deployments** выберите предыдущую рабочую версию.
- **Утёкший токен:** немедленно выполните план ротации из [`SECURITY.md`](SECURITY.md), затем проверьте журнал изменений таблицы и Telegram webhook.
