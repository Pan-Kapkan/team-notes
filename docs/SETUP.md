# Налаштування: ручні кроки власника

Ці кроки вимагають твого входу в Google та GitHub, тому їх робиш ти. Claude Code підкаже, коли який крок потрібен.
Орієнтовно: 30–45 хвилин один раз.

## 0. Вирішити, чий акаунт — власник

Таблиця, скрипт і проєкт Google Cloud належатимуть одному Google-акаунту.
- Корпоративний акаунт → дані належать компанії; при зміні роботи/домену доступ можна втратити.
- Окремий акаунт → більше незалежності, але узгодь це з відповідальним за ІТ-правила, якщо там будуть робочі дані.

Що б ти не вибрав, усе можна пізніше перенести: таблицю скопіювати/передати, код лежить у GitHub.

**Важливо для команди:** власник таблиці технічно бачить усі дані, включно з прихованими нотатками. Чесно скажи про це колегам.

## 1. Google Таблиця

1. Створи нову порожню Google Таблицю (наприклад, «Team Notes DB»).
2. Скопіюй її ID з адреси: `https://docs.google.com/spreadsheets/d/<ОСЬ_ЦЕ_ID>/edit`.
3. Нікому не давай до неї доступ — колеги працюють лише через сайт.
4. Аркуші створить функція `setupSheets()` (крок 4).

## 2. Google Cloud: вхід через Google

1. Відкрий https://console.cloud.google.com → створи новий проєкт (наприклад, `team-notes`).
2. **APIs & Services → OAuth consent screen** (або **Google Auth Platform → Branding/Audience**):
   - User type: **External** (не Internal — інакше увійдуть лише люди з вашого домену).
   - Назва застосунку, твоя пошта підтримки.
   - Scopes: нічого не додавай (достатньо базових `openid`, `email`, `profile`).
   - **Branding** (https://console.cloud.google.com/auth/branding): Application home page `https://<логін>.github.io/<назва-репо>/`, privacy policy `https://<логін>.github.io/<назва-репо>/privacy.html`, authorized domain `<логін>.github.io`. Логотип не додавай: він потребує перевірки бренду.
   - **Audience** (https://console.cloud.google.com/auth/audience): **Publish app** → статус **In production**. Сайт просить лише ім'я, пошту й фото профілю, тому перевірка Google не потрібна; без перевірки бренду у вікні входу видно домен сайту замість назви. Доступ до сайту й далі визначає аркуш Users.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Type: **Web application**.
   - Authorized JavaScript origins:
     - `https://<твій-github-логін>.github.io`
     - `http://localhost:8000` (для локальних тестів)
   - Redirect URIs — не потрібні.
4. Скопіюй **Client ID** (`....apps.googleusercontent.com`). Це публічне значення, його можна класти в код сайту.

## 3. Apps Script і clasp

1. Увімкни Apps Script API: https://script.google.com/home/usersettings → **On**.
2. Встанови clasp (потрібен Node.js): `npm install -g @google/clasp`
3. `clasp login` — увійди тим самим акаунтом-власником.
4. Далі Claude Code створить проєкт (`clasp create --type standalone --rootDir apps-script`) і завантажить код (`clasp push`).

## 4. Властивості скрипта та підготовка таблиці

1. Відкрий проєкт скрипта (`clasp open` або script.google.com).
2. **Project Settings → Script Properties** → додай:
   - `CLIENT_ID` = Client ID з кроку 2
   - `SPREADSHEET_ID` = ID таблиці з кроку 1
3. У редакторі вибери функцію `setupSheets` → **Run** → надай дозволи (доступ до таблиць і зовнішніх запитів).
4. В аркуші **Users** додай себе: `email` = твоя пошта, `name`, `role` = `admin`, `active` = `TRUE`.

## 5. Деплой API

1. У редакторі скрипта: **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
2. Скопіюй **Web app URL** (`https://script.google.com/macros/s/.../exec`) і **Deployment ID**.
3. Перевір: відкрий URL у браузері — має бути `{"ok":true,"service":"team-notes"}`.
4. Надалі оновлюй **той самий** деплой (URL не зміниться): `clasp deploy -i <DEPLOYMENT_ID> -d "опис"`.

«Anyone» означає, що до API може звернутися будь-хто, але без валідного входу й без рядка в Users він отримає лише відмову. Дані захищає перевірка в скрипті.

## 6. GitHub Pages

1. Створи репозиторій на GitHub (на безплатному плані Pages працює з **публічним** репо; секретів у коді немає).
2. Запуш код (це зробить Claude Code).
3. **Settings → Pages → Source: GitHub Actions**.
4. Після першого деплою сайт буде на `https://<логін>.github.io/<назва-репо>/`.

## 7. Підключити сайт до API

У `web/js/config.js` вкажи:
- `API_URL` — Web app URL з кроку 5
- `GOOGLE_CLIENT_ID` — Client ID з кроку 2

Закоміть і запуш — сайт оновиться автоматично.

## 8. Запросити колег

Додай рядок в аркуш **Users** для кожного колеги (пошта, ім'я, `member`, `TRUE`) і надішли посилання на сайт.
Щоб забрати доступ — постав `active` = `FALSE`: сервер відмовить уже на наступному запиті.

Кожен підтверджує пошту через Google один раз на пристрої, далі сайт пам'ятає вхід 90 днів від останнього відвідування.
Якщо хтось загубив ноутбук чи телефон, видали в аркуші **Sessions** рядки з його поштою: протягом 5 хвилин усі його пристрої попросять увійти знову. Копія нотаток, збережена в браузері загубленого пристрою, при цьому лишається на ньому, доки сайт там не відкриють.

## Локальна перевірка

З папки `web/`: `python3 -m http.server 8000` → відкрий `http://localhost:8000`.
