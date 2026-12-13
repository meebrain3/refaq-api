# refaq-api — باك اند تطبيق براعم / Baraem backend

باك اند مستقل لتطبيق براعم (واجهة الأطفال): المحتوى العام على Cloudflare D1، تسجيل الدخول بجوجل،
بيانات كل حساب في سكيما خاصة به على Neon، والوسائط (فيديو/صور) على Cloudinary مع حفظ الرابط في D1.

A standalone backend for the Baraem kids app: public content in Cloudflare D1, Google sign-in,
one Neon schema per account for that child's own data, and media on Cloudinary whose URL is stored back in D1.

- Live: https://refaq-api.meebrain3.workers.dev
- Worker + D1 + Google + Neon + Cloudinary. لا خطوة بناء، ولا مكتبات. / No build step, no dependencies.

---

## العربية

### إيه اللي بيحصل فين

| الحاجة | المكان |
| --- | --- |
| المحتوى العام (المراحل والفئات والبطاقات) | Cloudflare D1 |
| رابط كل صورة أو فيديو + بياناته | Cloudflare D1 (جدول `media`) |
| بيانات الطفل ونصوصه | Neon، سكيما منفصلة لكل حساب (`u_<معرّف جوجل>`) |
| الملفات نفسها | Cloudinary |
| تسجيل الدخول | جوجل (ID token أو تحويل OAuth) |

### التشغيل السريع

```bash
npm run seed      # يبني dist/seed.sql من content/*.json
npm run deploy    # ينشئ D1، يطبق المخطط والبذرة، يرفع الـWorker، ويضع الأسرار
npm run smoke     # اختبار شامل من 13 نقطة على النسخة المنشورة
```

المتغيرات المطلوبة قبل النشر (تُوضع كأسرار على الـWorker، ولا تُرفع للريبو أبدًا):

```
CF_API_TOKEN, CF_ACCOUNT_ID
GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
SESSION_SECRET
NEON_DATABASE_URL
CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
APP_ORIGINS, SIGNIN_REDIRECT
```

### أمثلة استدعاء

```bash
# المحتوى العام
curl https://refaq-api.meebrain3.workers.dev/api/stages
curl https://refaq-api.meebrain3.workers.dev/api/categories/1

# تسجيل الدخول من الويب (تحويل): افتح الرابط في المتصفح
#   https://refaq-api.meebrain3.workers.dev/auth/google
# بيرجع للتطبيق ومعاه توكن الجلسة في العنوان:  #/auth?token=...

# تسجيل الدخول من تطبيق فيه Google Identity Services
curl -X POST https://refaq-api.meebrain3.workers.dev/api/auth/google \
  -H 'content-type: application/json' \
  -d '{"credential":"<google id_token>"}'

# بيانات الحساب (أول استخدام بينشئ سكيما نيون تلقائيًا)
curl https://refaq-api.meebrain3.workers.dev/api/me -H "authorization: Bearer $TOKEN"

# إضافة طفل ثم ملاحظة
curl -X POST https://refaq-api.meebrain3.workers.dev/api/me/children \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"سندس","birth_year":2021}'

# رفع صورة أو فيديو (بيروح Cloudinary وبيرجع محفوظ في D1)
curl -X POST https://refaq-api.meebrain3.workers.dev/api/media \
  -H "authorization: Bearer $TOKEN" -F 'file=@photo.png' -F 'category_id=1'
```

### إزاي تضيف حاجة جديدة

- **فئة أو بطاقة جديدة**: عدّل `content/stage-*.json` ثم `npm run seed && npm run deploy`.
- **نقطة نهاية جديدة**: ضيف مسار في `route()` داخل `src/index.js`، واكتب الدالة تحته، وبعدين `npm run deploy`.
- **جدول جديد لبيانات الطفل**: ضيفه في بلوك `provisionAccountSchema` (بيتنفذ مرة واحدة لكل حساب بشكل آمن).
- **جدول جديد للمحتوى العام**: ضيفه في `schema/0001_init.sql` واعمل نشر.

### الأمان

- كل الأسرار على الـWorker كـ secrets، و`.dev.vars` مستثنى من git.
- جلسة الحساب توكن موقّع HMAC-SHA256، صلاحيتها 30 يوم.
- كل حساب معزول في سكيما نيون خاصة به، والاستعلامات مربوطة بمعرّف الحساب من التوكن.

---

## English

### Where things live

| What | Where |
| --- | --- |
| Public content (stages, categories, cards) | Cloudflare D1 |
| Media URL and metadata | Cloudflare D1 (`media` table) |
| Each child's own data (text) | Neon, one schema per account (`u_<google sub>`) |
| The media files | Cloudinary |
| Sign-in | Google (ID token or OAuth redirect) |

### Endpoints

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| GET | `/health` | none | liveness + version |
| GET | `/api/stages` | none | all stages with their categories, from D1 |
| GET | `/api/stages/:id` | none | one stage |
| GET | `/api/categories/:id` | none | one category plus its card and media |
| POST | `/api/auth/google` | none | verify a Google ID token, upsert the account, provision its Neon schema, return a session |
| GET | `/auth/google` | none | start the Google redirect flow |
| GET | `/auth/google/callback` | none | finish it, then redirect to `SIGNIN_REDIRECT` with `?token=...` appended to its hash route, e.g. `#/auth?token=...` |
| GET | `/api/me` | bearer | account row + counts from Neon |
| GET/POST | `/api/me/children` | bearer | list / create children in that account's Neon schema |
| GET/POST | `/api/me/records` | bearer | list / create text records |
| POST | `/api/media` | bearer | multipart upload to Cloudinary, stores the URL in D1 |
| POST | `/api/media/sign` | bearer | signed params for a direct browser upload |
| GET | `/api/media/:id` | none | one media row |

### Quick start

```bash
npm run seed      # build dist/seed.sql from content/*.json
npm run deploy    # create D1, apply schema + seed, upload the Worker, set secrets
npm run smoke     # 13 end-to-end checks against the deployed URL
```

`npm run deploy` needs `CF_API_TOKEN`, `CF_ACCOUNT_ID`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`SESSION_SECRET`, `NEON_DATABASE_URL`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`,
`CLOUDINARY_API_SECRET`, `APP_ORIGINS`, `SIGNIN_REDIRECT` in the environment. With wrangler instead:
`npx wrangler deploy` plus `npx wrangler secret put <NAME>` for each.

For a Worker-only production upload from GitHub Actions, run the manual `Deploy Cloudflare Worker`
workflow. It requires the repository Actions secret `CF_API_TOKEN`, preserves existing `secret_text`
bindings, and does not seed or migrate D1 or replace any secret values.

To publish the public admin panel to the existing Cloudflare Pages project, run the manual
`Deploy refaq-admin Pages` workflow. It fetches `meebrain3/refaq-admin` main, builds the Vite app, and
uploads `dist/` to `refaq-admin.pages.dev`; it uses the same `CF_API_TOKEN` secret, which must include
Account → Cloudflare Pages → Edit. It does not change Worker bindings or secrets.

### How the per-account schema is created

`ensureAccount()` runs on every authenticated request. It inserts the `users` row with
`INSERT OR IGNORE` (so concurrent first requests cannot duplicate it) and then runs one PL/pgSQL
block in Neon that creates the schema, both tables and the index. Postgres runs that block as a
single transaction, so a crash or a concurrent request cannot leave half a schema behind; every
statement is `IF NOT EXISTS`, so repeats cost nothing.

### Adding things

- New category or card: edit `content/stage-*.json`, then `npm run seed && npm run deploy`.
- New endpoint: add a branch in `route()` in `src/index.js`, add the function below it, redeploy.
- New per-child table: add it inside `provisionAccountSchema` (runs once per account, safely).
- New public table: add it to `schema/0001_init.sql` and deploy.

### Security

- Secrets live in Worker secrets; `.dev.vars` and `.env` are git-ignored.
- Sessions are HMAC-SHA256 tokens valid for 30 days; the account id inside the token scopes every Neon query.
- Media uploads are signed with the Cloudinary API secret on the Worker; the secret never reaches a client.

### Licence

MIT.

## ربط الواجهة / Frontend integration

بعد ما جوجل ترجع للـ Worker، بيرجع المتصفح على `SIGNIN_REDIRECT` ومعاه التوكن في الهاش:

```
https://refaq.pages.dev/#/auth?token=<session>&state=<state>
```

الواجهة لازم تلتقط التوكن قبل ما الـ router يشتغل، لأن أي route مش معروف بيروح على `/` والتوكن بيضيع:

```jsx
// main.jsx — before <HashRouter> mounts
const q = new URLSearchParams(location.hash.split('?')[1] || '');
const token = q.get('token');
if (token) {
  localStorage.setItem('refaq_token', token);        // 30-day session
  history.replaceState(null, '', '#/auth');
}
```

بعد كده كل طلب للـ API: `Authorization: Bearer <refaq_token>`.

After Google sends the browser back, the Worker redirects to `SIGNIN_REDIRECT` with the session in the hash
(`#/auth?token=...&state=...`). The SPA has to read that token before its router mounts, because an unknown
hash route is redirected to `/` and the fragment is lost. Store it (30-day session) and send it as
`Authorization: Bearer <token>` on every `/api/me/*` call.

## مساحة كل حساب / Per-account schema

كل حساب ليه schema مستقل في Neon، واسمه بيبان صاحبه:

```
acct_<local part of the email>_<آخر ٨ أرقام من Google sub>     مثال: acct_meebrain3_10605279
```

- lowercase، حروف وأرقام وشرطة سفلية بس، وأقصى طول 24 حرف من الإيميل عشان يفضل جوّه حدود Postgres.
- الربط بين الحساب والـ schema متسجل في D1 في `users.neon_schema`، ومفيش أي حساب بيقرا schema حساب تاني.
- الـ schema بتتعمل أول مرة الحساب يدخل، في بلوك PL/pgSQL واحد (transaction واحد) وكل جواه `IF NOT EXISTS`،
  فلو طلبين وصلوا في نفس اللحظة مش ممكن تسيب schema نصها متعمل. و`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`
  بيطوّر أي schema قديمة في مكانها من غير ما يتعمل حساب جديد.

الشكل اللي بيتخزن (مقروء لأي AI بعدين):

| جدول | الأعمدة |
| --- | --- |
| `children` | `id`, `name`, `birth_year`, `age_years`, `stage`, `gender`, `notes`, `created_at`, `updated_at` |
| `records` | `id`, `child_id`, `kind`, `body`, `tags[]`, `occurred_at`, `created_at` |
| `ai_context` (view) | صف لكل طفل: بياناته + كل ملاحظاته كـ JSON مرتّب بالوقت |

`stage` بيتحسب من سنة الميلاد على نفس تقسيم التطبيق (`0-2`, `3-5`, `6-8`, `9-11`, `12-14`, `15-18`)،
و`kind` بيقول نوع الملاحظة (note / behavior / win / concern …)، و`occurred_at` وقت الحاجة نفسها مش وقت الكتابة.

```
GET /api/me/context        -> [{ child_id, name, birth_year, age_years, stage, gender, notes, records: [{kind, at, text, tags}] }]
```

Each account gets its own Neon schema named after the account, e.g. `acct_meebrain3_10605279` (email local part
plus the last 8 digits of the Google sub, lowercased). The mapping lives in D1 (`users.neon_schema`). Provisioning
runs as a single PL/pgSQL block of `IF NOT EXISTS` statements, so two simultaneous first requests cannot leave a
half-built schema, and existing schemas upgrade in place with `ADD COLUMN IF NOT EXISTS`. Child data is stored
structured rather than as free text: a `children` row carrying age and stage, `records` rows carrying a type, a
timestamp and the text, and an `ai_context` view that returns one child with all their records as JSON, which
`GET /api/me/context` exposes for a later AI call.

## لوحة الإدارة / Admin API

كل مسارات `/api/admin/*` بتحتاج جلسة (`Authorization: Bearer <session>`) لحساب الـ Google sub بتاعه موجود في
جدول `admins` في D1. اللي مش في الجدول بياخد 403 `not_an_admin`، ومفيش أي بيانات بتوصل له.

| Method | Path | Note |
| --- | --- | --- |
| GET | `/api/admin/me` | هل الحساب أدمن |
| GET | `/api/admin/overview` | المراحل والفئات والإجماليات |
| GET | `/api/admin/site-content` | كل مفاتيح محتوى الموقع المسموح بها |
| PATCH | `/api/admin/site-content/:key` | حفظ `{ content: <JSON> }` لمفتاح مسموح |
| PATCH | `/api/admin/stages/:id` | تعديل `title`, `sort`, `cases` دون تغيير المعرّف |
| GET/POST | `/api/admin/categories` | قراءة/إضافة فئة |
| GET/PATCH/DELETE | `/api/admin/categories/:id` | تعديل النصوص والميديا أو حذف الفئة |
| GET | `/api/admin/accounts` | الحسابات + عدّادات أطفال/ملاحظات بس (مفيش محتوى) |
| GET | `/api/cards/:stageId/:name` | البطاقة العامة اللي التطبيق بيقراها من D1 |
| POST | `/api/media` | رفع ميديا (multipart + `category_id`) |

`PATCH` بياخد `card_normal`, `card_say`, `card_avoid`, `media_id`, `name`, `rank`, `cases`, `pct`. القيمة الفاضية
بترجّع العمود NULL، فالفئة ترجع "من غير بطاقة" زي ما كانت بدل ما تبقى بطاقة بنص فاضي.
ويقبل أيضًا `assistantContent` ككائن JSON؛ يظهر في `category.assistantContent` في رد الإدارة.
عند إعادة تسمية الفئة يحتفظ النظام بمفتاح المحتوى القديم ويضيف نسخة للمفتاح الجديد إن لم يكن موجودًا.

المسار العام `GET /api/site-content/:key` يرجع `{ key, content }` لمفاتيح الملفات المعتمدة (`index`, `food-weight`,
`stage-0-2` إلى `stage-15-18`). عند غياب صف D1 يرجع نسخة defaults ثابتة مولدة من ملفات المحتوى. تحديثات CMS تقبل
JSON صالحًا بحد أقصى 256 KiB؛ مفاتيح أخرى أو بنية غير مناسبة تُرفض.

`GET /api/stages` يحافظ على `cases` ويضيف alias باسم `count` داخل كل فئة للتوافق مع الواجهة.

Admin routes require a session whose Google sub is listed in the D1 `admins` table; everyone else gets
`403 not_an_admin`. The panel edits public content only. `GET /api/cards/:stageId/:name` is the public read the
app uses, so an edit in the panel shows up in the app immediately.

## المساعد الذكي ومحادثة المرحلة

- `GET /api/assistant/content?stage=<id>&category=<name>` يعيد محتوى الفئة من `assistant_content`.
- `GET /api/categories/:id/assistant-content` يعيد المحتوى المرتبط بمعرّف الفئة؛ ويظل مسار الاسم القديم مدعومًا للتوافق.
- `POST /api/assistant/ask` يقبل `{ stage, category, age, question }` ويظل متاحًا للتوافق مع تطبيق Android الأصلي.
- `POST /api/chat` يتطلب `Authorization: Bearer <session>`، ويقبل `{ stage, category, question }`، ثم يبحث في فهرس FTS5 داخل قاعدة D1 الخاصة بالمرحلة ويعيد الرد ومصادر المقاطع ذات الصلة.
- بوابات المخاطر الطبية والأزمات والأسئلة الشرعية تعمل قبل أي استدعاء للنموذج. Groq هو المزود الأساسي، وWorkers AI احتياطي. يقتصر السياق المرسل على نص السؤال والمقاطع المسترجعة؛ لا تُرسل بيانات الطفل الشخصية أو بيانات الحساب.
- لا تُحفظ نصوص الأسئلة أو الردود. جدول `provider_usage` يحفظ عدادات إجمالية يومية للمزود والموديل فقط. يعمل `POST /api/assistant/ask` القديم كما كان، وتستخدم واجهة React `/api/chat` للفئات المناسبة.
- الربط: `[ai] binding = "AI"`، ومفاتيح D1 للمراحل الست في `wrangler.toml`. مفتاح `GROQ_API_KEY` موجود كسرّ Worker ولا يُخزّن في المستودع.

## محتوى فئات المرحلة 0-2

كل فئة في المرحلة الأولى ليها صفحة بنفس شكل «الأكل والوزن» (تبويبات: الرئيسية / الدروس / المحاكاة / النمو / المساعد).
المحتوى في `content/assistant/0-2/<slug>.json`، وكل ملف بيتسجل في D1 كصف واحد في `assistant_content` بمفتاح `0-2|<اسم الفئة>`:

```bash
npm run seed   # dist/*.sql + src/site-content-defaults.js
```

تُطبّق ملفات `schema/NNNN_*.sql` بترتيبها مع تسجيلها في `schema_migrations`. كلا seed builders يستخدمان
`ON CONFLICT DO NOTHING` حتى لا تمحو إعادة التهيئة تغييرات الإدارة. مقسّم SQL يتجاهل الفواصل المنقوطة داخل
النصوص المقتبسة. لا تشغّل `scripts/deploy.mjs` إلا ضمن نشر مصرح به؛ اختبارات `npm test` محلية فقط.

نفس الملفات منسوخة في تطبيق الواجهة على `public/data/assistant/0-2/<slug>.json` (الصفحة بتقراها من الموقع مباشرة).
