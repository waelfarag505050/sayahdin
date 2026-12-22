// خادم «سيهدين» المستقل — بيشتغل لوحده على Render (أو أي استضافة بتشغّل Bun/Docker).
//
// - بيقدّم الواجهة المبنية الجاهزة من مجلد ‎public/‎ (نفس ملفات التطبيق بالظبط).
// - بيستقبل طلبات الأفعال على ‎POST /actions‎ بنفس بروتوكول عميل التطبيق:
//   جسم الطلب ‎{ action, args }‎ والرد ‎{ data }‎ عند النجاح أو ‎{ error }‎ عند الفشل.
// - قاعدة البيانات SQLite في ‎DATA_DIR/app.db‎ وبتتجهّز تلقائيًا أول تشغيل
//   بتشغيل هجرات ‎drizzle/‎ بالترتيب على قاعدة فاضية بس.
// - الملفات المرفوعة (صور الحسابات والبصمات وصور الإدارة) بتتحفظ في
//   ‎DATA_DIR/blobs/‎ وبتتقدّم من ‎/blobs/<key>‎، وروابطها في ردود الأفعال
//   مطلقة بأصل الخادم نفسه (من مضيف كل طلب) عشان توصل من غلاف الـAPK اللي
//   أصله المحلي ‎https://localhost‎ — و‎/actions‎ بيبعت ترويسات CORS لنفس
//   السبب: الغلاف بينادي الأفعال من أصل مختلف فالمتصفح/الويب‌فيو بيطلب إذن
//   CORS صريح، والأفعال مصادقتها برموز في جسم الطلب مش بكوكيز فالسماح
//   بأي أصل آمن هنا.
// - ‎GET /health‎ بيرد ‎{ ok: true }‎ (مسار فحص الصحة في ‎render.yaml‎).
//
// متغيرات البيئة: ‎PORT‎ (المنفذ — Render بيحطه بنفسه)، ‎DATA_DIR‎ (مجلد البيانات
// الدائمة، الافتراضي ‎./data‎ محليًا و‎/var/data‎ في Docker/Render)،
// و‎VAPID_PRIVATE_KEY‎ (مفتاح إشعارات Web Push الخاص — سرّ خادمي اختياري
// هنا أو في إعدادات النشر جوه التطبيق، والأولوية لهذا المتغير)،
// و‎GEMINI_API_KEY‎ (مفتاح ذكاء جوجل لمساعد سيهدين على ‎POST /api/assistant‎ —
// سرّ خادمي بيتحط في متغيرات بيئة الاستضافة بس، وغيابه بيخلي المسار يرد
// ‎not_configured‎ من غير ما الخادم يقع)، و‎GEMINI_MODEL‎ (اسم النموذج
// اختياريًا، الافتراضي ‎gemini-3.1-flash-lite‎).
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { Actions } from "./actions";
import {
  handleAssistantFeedback,
  handleAssistantRequest,
  MAX_IMAGE_DECODED_BYTES,
  type AssistantRateLimiter,
} from "./assistant";
import * as schema from "./schema";
import type { Ctx } from "./sdk";

const PORT = Number(process.env.PORT ?? 10000);
const DATA_DIR = process.env.DATA_DIR ?? join(import.meta.dir, "..", "data");
const PUBLIC_DIR = join(import.meta.dir, "..", "public");
const DRIZZLE_DIR = join(import.meta.dir, "..", "drizzle");
const BLOBS_DIR = join(DATA_DIR, "blobs");

mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(BLOBS_DIR, { recursive: true });

// ---------- قاعدة البيانات + الهجرات (أول تشغيل على قاعدة فاضية بس) ----------
const sqlite = new Database(join(DATA_DIR, "app.db"), { create: true });
sqlite.exec("PRAGMA journal_mode = WAL;");
const db = drizzle(sqlite, { schema });

function tableExists(name: string): boolean {
  const row = sqlite
    .query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get(name) as { name: string } | null;
  return row !== null;
}

if (!tableExists("favorites")) {
  const files = readdirSync(DRIZZLE_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  sqlite.exec("BEGIN");
  try {
    for (const file of files) {
      const sql = await Bun.file(join(DRIZZLE_DIR, file)).text();
      for (const stmt of sql.split("--> statement-breakpoint")) {
        const trimmed = stmt.trim();
        if (trimmed) sqlite.exec(trimmed);
      }
    }
    sqlite.exec("COMMIT");
    console.log(`[sayahdin] migrations applied: ${files.length} files`);
  } catch (e) {
    sqlite.exec("ROLLBACK");
    throw e;
  }
}

// ترقيع أعمدة لقواعد قائمة أصلًا: الهجرات فوق بتشتغل على القواعد الفاضية بس،
// فأي عمود جديد بيتحط هنا بفحص وجوده الأول (idempotent — آمن كل تشغيل).
if (tableExists("publish_config")) {
  const cols = sqlite.query("PRAGMA table_info(publish_config)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "vapid_private_key")) {
    sqlite.exec("ALTER TABLE publish_config ADD COLUMN vapid_private_key text DEFAULT '' NOT NULL");
    console.log("[sayahdin] column patch applied: publish_config.vapid_private_key");
  }
  // أعمدة ربط Firebase/FCM (هجرة 0016 في نسخة الـSpace): نفس الترقيع الآمن
  // لقواعد قائمة — معرّف المشروع ومحتوى ملف حساب الخدمة (سرّ خادمي).
  if (!cols.some((c) => c.name === "fcm_project_id")) {
    sqlite.exec("ALTER TABLE publish_config ADD COLUMN fcm_project_id text DEFAULT '' NOT NULL");
    console.log("[sayahdin] column patch applied: publish_config.fcm_project_id");
  }
  if (!cols.some((c) => c.name === "fcm_service_account_json")) {
    sqlite.exec("ALTER TABLE publish_config ADD COLUMN fcm_service_account_json text DEFAULT '' NOT NULL");
    console.log("[sayahdin] column patch applied: publish_config.fcm_service_account_json");
  }

  // حقن مفاتيح VAPID من بيئة الاستضافة: لو VAPID_PRIVATE_KEY (أو العام)
  // محطوط في متغيرات بيئة الخدمة، بيتحفظ في صف إعدادات النشر وقت التشغيل
  // عشان الأفعال تقرأ المفاتيح من مصدر واحد (قاعدة البيانات) — والمفتاح
  // الخاص نفسه مش بيتلجّ ولا بيظهر في أي رد.
  const envVapidPrivate = (process.env.VAPID_PRIVATE_KEY ?? "").trim();
  const envVapidPublic = (process.env.VAPID_PUBLIC_KEY ?? "").trim();
  if (envVapidPrivate || envVapidPublic) {
    const now = Date.now();
    sqlite
      .query(
        `INSERT INTO publish_config (id, public_url, package_name, sha256_fingerprint, email_from, email_api_key, vapid_public_key, vapid_private_key, updated_at)
         VALUES (1, '', 'com.sayahdin.app', '', '', '', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           vapid_public_key = CASE WHEN excluded.vapid_public_key <> '' THEN excluded.vapid_public_key ELSE publish_config.vapid_public_key END,
           vapid_private_key = CASE WHEN excluded.vapid_private_key <> '' THEN excluded.vapid_private_key ELSE publish_config.vapid_private_key END,
           updated_at = excluded.updated_at`,
      )
      .run(envVapidPublic, envVapidPrivate, now);
    console.log("[sayahdin] VAPID keys seeded from environment");
  }

  // حقن ربط Firebase/FCM من بيئة الاستضافة: لو FCM_SERVICE_ACCOUNT_JSON
  // (محتوى ملف حساب الخدمة كاملًا) محطوط في متغيرات بيئة الخدمة، بيتحفظ في
  // صف إعدادات النشر وقت التشغيل — نفس نمط VAPID بالظبط — عشان الأفعال تقرأ
  // الربط من مصدر واحد (قاعدة البيانات). FCM_PROJECT_ID اختياري (المعرّف
  // بييجي من جوه الملف نفسه لو الخانة فاضية). المحتوى نفسه مش بيتلجّ ولا
  // بيظهر في أي رد أبدًا، ولو شكله مش JSON سليم بنتجاهله بدل ما نوقّع الخادم.
  const envFcmSa = (process.env.FCM_SERVICE_ACCOUNT_JSON ?? "").trim();
  const envFcmProject = (process.env.FCM_PROJECT_ID ?? "").trim();
  if (envFcmSa) {
    let envFcmValid = false;
    try {
      const parsedSa: unknown = JSON.parse(envFcmSa);
      envFcmValid =
        !!parsedSa &&
        typeof parsedSa === "object" &&
        !Array.isArray(parsedSa) &&
        typeof (parsedSa as Record<string, unknown>).private_key === "string" &&
        typeof (parsedSa as Record<string, unknown>).client_email === "string";
    } catch {
      envFcmValid = false;
    }
    if (envFcmValid) {
      const now = Date.now();
      sqlite
        .query(
          `INSERT INTO publish_config (id, public_url, package_name, sha256_fingerprint, email_from, email_api_key, vapid_public_key, vapid_private_key, fcm_project_id, fcm_service_account_json, updated_at)
           VALUES (1, '', 'com.sayahdin.app', '', '', '', '', '', ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             fcm_project_id = CASE WHEN excluded.fcm_project_id <> '' THEN excluded.fcm_project_id ELSE publish_config.fcm_project_id END,
             fcm_service_account_json = excluded.fcm_service_account_json,
             updated_at = excluded.updated_at`,
        )
        .run(envFcmProject, envFcmSa, now);
      console.log("[sayahdin] FCM service account seeded from environment");
    } else {
      console.log("[sayahdin] FCM_SERVICE_ACCOUNT_JSON present but not a valid service-account JSON — ignored");
    }
  }
}

// جدول توكنات أجهزة FCM (هجرة 0016): بيتعمل هنا لو مش موجود، لأن الهجرات
// فوق بتشتغل على القواعد الفاضية بس — والقواعد القائمة لازم تلاقي الجدول
// جاهزًا أول ما أفعال FCM تتنادى.
sqlite.exec(`CREATE TABLE IF NOT EXISTS fcm_tokens (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  account_id integer DEFAULT 0 NOT NULL,
  token text NOT NULL,
  platform text DEFAULT 'android' NOT NULL,
  app_version text DEFAULT '' NOT NULL,
  created_at integer NOT NULL,
  updated_at integer NOT NULL
)`);
sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS fcm_tokens_token_unique ON fcm_tokens (token)");
// عمود إصدار التطبيق (هجرة 0018): ترقيع آمن لقواعد قائمة — من غير ما نلمس
// الصفوف الموجودة، والصفوف القديمة بتفضل بإصدار فاضي، والخادم بيعتبرها قادرة على الفقاعة.
{
  const fcmCols = sqlite.query("PRAGMA table_info(fcm_tokens)").all() as { name: string }[];
  if (!fcmCols.some((c) => c.name === "app_version")) {
    sqlite.exec("ALTER TABLE fcm_tokens ADD COLUMN app_version text DEFAULT '' NOT NULL");
    console.log("[sayahdin] column patch applied: fcm_tokens.app_version");
  }
}

// جدول تقارير الأعطال (هجرة 0017): نفس الترقيع الآمن للقواعد القائمة —
// بيتعمل هنا لو مش موجود عشان أفعال reportCrash/listCrashReports تشتغل
// على قاعدة Cloady الحالية من غير إعادة إنشاء.
sqlite.exec(`CREATE TABLE IF NOT EXISTS crash_reports (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  account_id integer DEFAULT 0 NOT NULL,
  message text DEFAULT '' NOT NULL,
  stack text DEFAULT '' NOT NULL,
  app_version text DEFAULT '' NOT NULL,
  platform text DEFAULT '' NOT NULL,
  created_at integer NOT NULL
)`);

// أعمدة سؤال الأمان (هجرة 0019): ترقيع آمن لقواعد قائمة — الهجرات فوق
// بتشتغل على القواعد الفاضية بس، فقاعدة Cloady الحالية بحساباتها وبياناتها
// لازم تلاقي الأعمدة الأربعة جاهزة أول تشغيل للكود الجديد من غير ما نلمس
// أي صف موجود. الحسابات القديمة قيمتها فاضية (لسه ما حطّتش سؤال أمان)
// والتطبيق بيطلب منها تحطه أول دخول، والإجابة نفسها مش بتتخزن أبدًا —
// بصمتها بس في security_answer_hash.
if (tableExists("accounts")) {
  const accountCols = sqlite.query("PRAGMA table_info(accounts)").all() as { name: string }[];
  const securityColumns: [string, string][] = [
    ["security_question", "text DEFAULT '' NOT NULL"],
    ["security_answer_hash", "text DEFAULT '' NOT NULL"],
    ["security_answer_attempts", "integer DEFAULT 0 NOT NULL"],
    ["security_answer_locked_until", "integer"],
  ];
  for (const [name, definition] of securityColumns) {
    if (!accountCols.some((c) => c.name === name)) {
      sqlite.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${definition}`);
      console.log(`[sayahdin] column patch applied: accounts.${name}`);
    }
  }
}

// جدول لوحة صدارة المسابقات الأسبوعية (هجرة 0020): ترقيع آمن لقواعد قائمة —
// بيتعمل هنا لو مش موجود عشان أفعال syncQuizLeaderboard/getQuizLeaderboard
// تشتغل على قاعدة Cloady الحالية من غير لمس أي حساب أو بيانات موجودة.
sqlite.exec(`CREATE TABLE IF NOT EXISTS quiz_leaderboard (
  account_id integer PRIMARY KEY NOT NULL,
  week_key text NOT NULL,
  points integer DEFAULT 0 NOT NULL,
  visible integer DEFAULT 1 NOT NULL,
  updated_at integer NOT NULL
)`);

// جدول حدود المحاولات (هجرة 0021 rate_limits): ترقيع آمن لقواعد قائمة —
// بيتعمل هنا لو مش موجود قبل ما أي فعل يتنادى، عشان الخادم الجديد يشتغل
// على قاعدة Cloady القديمة من غير لمس أي حساب أو بيانات موجودة.
sqlite.exec(`CREATE TABLE IF NOT EXISTS rate_limits (
  key text PRIMARY KEY NOT NULL,
  attempts integer DEFAULT 0 NOT NULL,
  window_started_at integer NOT NULL,
  locked_until integer,
  lock_count integer DEFAULT 0 NOT NULL,
  updated_at integer NOT NULL
)`);

// جدولا مساعد «سيهدين» (هجرة 0022): بلاغات زر «الرد غلط» وحالة تشغيل/
// قفل المصادر الخارجية المعتمدة الـ١٣ من الإدارة — ترقيع آمن لقواعد
// قائمة زي اللي فوق، بيتعملوا هنا لو مش موجودين عشان مسار
// /api/assistant/feedback وأفعال الإدارة يشتغلوا على قاعدة Cloady
// الحالية من غير لمس أي بيانات موجودة. غياب صف مصدر = شغال.
sqlite.exec(`CREATE TABLE IF NOT EXISTS assistant_feedback (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  question text NOT NULL,
  answer text NOT NULL,
  sources text DEFAULT '[]' NOT NULL,
  client_at text DEFAULT '' NOT NULL,
  created_at integer NOT NULL
)`);
sqlite.exec(`CREATE TABLE IF NOT EXISTS assistant_source_settings (
  source_id text PRIMARY KEY NOT NULL,
  enabled integer DEFAULT 1 NOT NULL,
  updated_at integer NOT NULL
)`);

// حدّ معدل مساعد Gemini: نفس نمط consumeRateQuota في actions.ts (نافذة ثابتة
// في جملة SQL واحدة ذرّية على جدول rate_limits) بس متزامن على sqlite مباشرة،
// لأن مسار /api/assistant برّه نظام الأفعال. المفاتيح عالمية
// (assistant:global:minute/day) لأن عقد المساعد مفيهوش هوية مستخدم وحصة
// Gemini المجانية واحدة للكل.
const assistantRateLimiter: AssistantRateLimiter = {
  consume(key, max, windowMs) {
    const now = Date.now();
    const row = sqlite
      .query(
        `INSERT INTO rate_limits (key, attempts, window_started_at, locked_until, lock_count, updated_at)
         VALUES (?, 1, ?, NULL, 0, ?)
         ON CONFLICT(key) DO UPDATE SET
           attempts = CASE WHEN ? - window_started_at >= ? THEN 1 ELSE attempts + 1 END,
           window_started_at = CASE WHEN ? - window_started_at >= ? THEN ? ELSE window_started_at END,
           locked_until = NULL,
           lock_count = 0,
           updated_at = ?
         WHERE ? - window_started_at >= ? OR attempts < ?
         RETURNING window_started_at`,
      )
      .get(key, now, now, now, windowMs, now, windowMs, now, now, now, windowMs, max) as
      | { window_started_at: number }
      | null;
    if (row) return { allowed: true, retryAfterMs: 0, windowStartedAt: row.window_started_at };
    const existing = sqlite
      .query("SELECT window_started_at FROM rate_limits WHERE key = ?")
      .get(key) as { window_started_at: number } | null;
    const retryAfterMs = existing
      ? Math.max(0, existing.window_started_at + windowMs - now)
      : windowMs;
    return { allowed: false, retryAfterMs, windowStartedAt: 0 };
  },
  release(key, windowStartedAt) {
    if (!windowStartedAt) return;
    sqlite
      .query(
        "UPDATE rate_limits SET attempts = attempts - 1, updated_at = ? WHERE key = ? AND window_started_at = ? AND attempts > 0",
      )
      .run(Date.now(), key, windowStartedAt);
    sqlite
      .query("DELETE FROM rate_limits WHERE key = ? AND window_started_at = ? AND attempts = 0")
      .run(key, windowStartedAt);
  },
};

// ---------- مخزن الملفات (blobs) على القرص ----------
function blobPath(key: string): string {
  const safe = normalize(key).replace(/^(\.\.[/\\])+/, "");
  return join(BLOBS_DIR, safe);
}

function blobsFor(base: string): Ctx["blobs"] {
  return {
    async put(key, bytes, opts) {
      const path = blobPath(key);
      mkdirSync(dirname(path), { recursive: true });
      await Bun.write(path, bytes);
      await Bun.write(
        `${path}.type`,
        opts?.contentType || "application/octet-stream",
      );
    },
    async getUrl(key) {
      const encoded = key
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      return `${base}/blobs/${encoded}`;
    },
    async head(key) {
      const file = Bun.file(blobPath(key));
      if (!(await file.exists())) return null;
      const typeFile = Bun.file(`${blobPath(key)}.type`);
      const contentType = (await typeFile.exists())
        ? (await typeFile.text()).trim()
        : "application/octet-stream";
      return { contentType, size: file.size };
    },
    async delete(key) {
      // حذف فعلي لبايتات الملف وملف نوعه من القرص؛ غياب أيٍّ منهما مش خطأ
      // (الحذف idempotent — نفس عقد blobs.delete في منصة Space).
      for (const path of [blobPath(key), `${blobPath(key)}.type`]) {
        try {
          unlinkSync(path);
        } catch {
          // مش موجود أصلًا — تمام
        }
      }
    },
  };
}

// سياق كل طلب: أصل الروابط المطلقة بييجي من مضيف الطلب نفسه (الخادم خلف وسيط
// الاستضافة بيستقبل اسمه العام في ترويسات الطلب)، فالروابط بتطلع صح على أي
// استضافة من غير إعداد يدوي لعنوان الخادم.
function ctxFor(req: Request): Ctx {
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  return {
    db: () => db,
    blobs: blobsFor(`${proto}://${host}`),
    invalidateQueries: () => {},
  };
}

// ترويسات CORS لمسار الأفعال: غلاف الـAPK (أصله ‎https://localhost‎) بينادي
// الأفعال عبر الأصول، وعميل التطبيق بيبعت ‎Content-Type: application/json‎
// و‎x-request-id‎ فالاتنين لازم يتسمح بيهم في الرد على طلب التحقق المسبق.
const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Request-Id",
  "Access-Control-Max-Age": "86400",
};

// ---------- تقديم الملفات الثابتة مع دعم Range (لتنزيلات التطبيق الكبيرة) ----------
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".apk": "application/vnd.android.package-archive",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

function extOf(path: string): string {
  const i = path.lastIndexOf(".");
  return i >= 0 ? path.slice(i).toLowerCase() : "";
}

function serveFile(path: string, req: Request): Response {
  const file = Bun.file(path);
  const type = MIME[extOf(path)] ?? file.type ?? "application/octet-stream";
  const isIndex = path.endsWith("index.html");
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Cache-Control": isIndex
      ? "no-cache"
      : "public, max-age=86400, immutable",
    "Accept-Ranges": "bytes",
  };
  const range = req.headers.get("range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      const size = file.size;
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start <= end && start < size) {
        headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
        headers["Content-Length"] = String(end - start + 1);
        return new Response(file.slice(start, end + 1), {
          status: 206,
          headers,
        });
      }
    }
  }
  headers["Content-Length"] = String(file.size);
  return new Response(file, { headers });
}

// ---------- الـ Service Worker (بيتقدّم على ‎/sw.js‎ من جذر الدومين) ----------
const SERVICE_WORKER_SOURCE = `// Service Worker لتطبيق «سيهدين» — بيتحط في جذر دومين التطبيق (نفس مستوى الصفحة الرئيسية).
// شغلتين: (١) تخزين مؤقت يخلي التطبيق يفتح من غير نت بعد أول زيارة،
// (٢) استقبال إشعارات Push وعرضها والتطبيق مقفول، والدوسة عليها تفتح التطبيق.
const CACHE = "sayahdin-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      try {
        const fresh = await fetch(e.request);
        if (new URL(e.request.url).origin === location.origin) cache.put(e.request, fresh.clone());
        return fresh;
      } catch {
        const cached = await cache.match(e.request);
        if (cached) return cached;
        throw new Error("offline");
      }
    })
  );
});
self.addEventListener("push", (e) => {
  let data = { title: "سيهدين", body: "" };
  try { if (e.data) data = { ...data, ...e.data.json() }; } catch { /* نص عادي */ }
  e.waitUntil(self.registration.showNotification(data.title, {
    body: data.body, dir: "rtl", lang: "ar-EG", icon: "/icons/icon-192.png", badge: "/icons/badge-192.png",
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((list) => {
    if (list.length) return list[0].focus();
    return self.clients.openWindow("/");
  }));
});
`;

// ---------- خادم HTTP ----------
const server = Bun.serve({
  port: PORT,
  // ملفات التطبيق فيها طلبات أفعال بأجسام كبيرة نسبيًا (صور Base64) — Bun
  // بيستقبلها افتراضيًا من غير حدّ عملي هنا، والتحقق من الحدود بيتم في Zod.
  async fetch(req) {
    const url = new URL(req.url);
    const path = decodeURIComponent(url.pathname);

    if (path === "/health") {
      return Response.json({ ok: true, app: "sayahdin" });
    }

    // الـ Service Worker من الخادم نفسه على جذر الدومين: لازم يكون متاحًا على
    // ‎/sw.js‎ عشان اشتراك Web Push يشتغل على نسخة الويب العامة حتى لو حزمة
    // الويب المرفوعة ما فيهاش الملف — ومصدره مطابق لملف sw.js اللي بيولّده
    // مركز النشر جوه التطبيق.
    if (path === "/sw.js" && req.method === "GET") {
      return new Response(SERVICE_WORKER_SOURCE, {
        headers: {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
          "Service-Worker-Allowed": "/",
        },
      });
    }

    // مساعد سيهدين بذكاء جوجل: ‎POST /api/assistant‎ — العقد والحماية كلها في
    // assistant.ts، وهنا بس قراءة الجسم بحدّ حجم وترويسات CORS (غلاف الـAPK
    // بينادي من أصل مختلف زي /actions بالظبط، ومفيش كوكيز فالسماح بأي أصل
    // آمن). سؤال المستخدم وصورته ما بيتلجّوش هنا ولا هناك، والصورة ما
    // بتتحفظش: بتتمرر لـGemini في الطلب نفسه وبس.
    if (
      (path === "/api/assistant" || path === "/api/assistant/" ||
        path === "/api/assistant/feedback" || path === "/api/assistant/feedback/") &&
      req.method === "OPTIONS"
    ) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (req.method === "POST" && (path === "/api/assistant" || path === "/api/assistant/")) {
      const respond = (body: unknown, status = 200): Response => {
        const res = Response.json(body, { status });
        for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v);
        return res;
      };
      // سقف جسم الطلب بطبقتين صريحتين: من غير صورة أقصى عقد صالح (سؤال
      // ٥٠٠ + تاريخ ٦×١٠٠٠ + مصادر ٨٠٠٠ حرف عربي) أقل من ٦٤ كيلوبايت
      // بكتير. ومع صورة الحد بيتوسع للصورة بس: ١٫٥ ميجابايت مفكوكة
      // ≈ ٢٬٠٩٧٬١٥٢ حرف Base64 + نفس الـ٦٤ كيلوبايت لباقي العقد.
      const TEXT_BODY_MAX_BYTES = 64 * 1024;
      const IMAGE_BODY_MAX_BYTES =
        Math.ceil(MAX_IMAGE_DECODED_BYTES / 3) * 4 + TEXT_BODY_MAX_BYTES;
      const raw = await req.text();
      const rawBytes = new TextEncoder().encode(raw).length;
      if (rawBytes > IMAGE_BODY_MAX_BYTES) {
        return respond(
          { ok: false, error: "الطلب كبير زيادة عن اللزوم", code: "payload_too_large" },
          413,
        );
      }
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return respond(
          { ok: false, error: "طلب غير صالح، راجع صيغة السؤال وحاول مرة أخرى", code: "invalid_request" },
          400,
        );
      }
      const hasImage =
        !!body && typeof body === "object" && !Array.isArray(body) &&
        (body as Record<string, unknown>).image !== undefined;
      if (rawBytes > TEXT_BODY_MAX_BYTES && !hasImage) {
        return respond(
          { ok: false, error: "الطلب كبير زيادة عن اللزوم", code: "payload_too_large" },
          413,
        );
      }
      const result = await handleAssistantRequest(body, {
        rateLimiter: assistantRateLimiter,
        // حالة قفل المصادر بتتقرأ طازجة كل طلب من جدول الإدارة
        disabledSourceIds: () => {
          const rows = sqlite
            .query("SELECT source_id FROM assistant_source_settings WHERE enabled = 0")
            .all() as { source_id: string }[];
          return new Set(rows.map((r) => r.source_id));
        },
      });
      return respond(result.body, result.status);
    }

    // زر «الرد غلط»: ‎POST /api/assistant/feedback‎ — العقد والحدود في
    // assistant.ts، وهنا التخزين في assistant_feedback (سؤال ورد ومصادر
    // ووقت بس، من غير IP ولا حساب) وسقف جسم صريح: أقصى عقد صالح (سؤال
    // ١٠٠٠ + رد ٦٠٠٠ حرف عربي + ١٦ مصدرًا) أقل من ٣٢ كيلوبايت.
    if (
      req.method === "POST" &&
      (path === "/api/assistant/feedback" || path === "/api/assistant/feedback/")
    ) {
      const respond = (body: unknown, status = 200): Response => {
        const res = Response.json(body, { status });
        for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v);
        return res;
      };
      const raw = await req.text();
      if (new TextEncoder().encode(raw).length > 32 * 1024) {
        return respond(
          { ok: false, error: "الطلب كبير زيادة عن اللزوم", code: "payload_too_large" },
          413,
        );
      }
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return respond(
          { ok: false, error: "طلب غير صالح، راجع صيغة السؤال وحاول مرة أخرى", code: "invalid_request" },
          400,
        );
      }
      const result = await handleAssistantFeedback(body, {
        rateLimiter: assistantRateLimiter,
        store: (record) => {
          sqlite
            .query(
              `INSERT INTO assistant_feedback (question, answer, sources, client_at, created_at)
               VALUES (?, ?, ?, ?, ?)`,
            )
            .run(
              record.question,
              record.answer,
              JSON.stringify(record.sources),
              record.at,
              Date.now(),
            );
        },
      });
      return respond(result.body, result.status);
    }

    // أفعال التطبيق: ‎POST /actions‎ (وكمان ‎/actions/‎ بأي شرطة أخيرة)
    // طلب التحقق المسبق من غلاف الـAPK (CORS) بييجي ‎OPTIONS‎ على نفس المسار.
    if ((path === "/actions" || path === "/actions/") && req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (req.method === "POST" && (path === "/actions" || path === "/actions/")) {
      const respond = (body: unknown, status = 200): Response => {
        const res = Response.json(body, { status });
        for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v);
        return res;
      };
      let body: { action?: unknown; args?: unknown };
      try {
        body = (await req.json()) as { action?: unknown; args?: unknown };
      } catch {
        return respond({ error: "invalid JSON body" }, 400);
      }
      const name = typeof body.action === "string" ? body.action : "";
      const def = (Actions as Record<string, (typeof Actions)[keyof typeof Actions]>)[name];
      if (!def) {
        return respond({ error: `unknown action: ${name || "(empty)"}` }, 404);
      }
      // التحقق من مدخلات الطلب بنفس مخططات Zod بتاعة الأفعال (بتطبّق القيم
      // الافتراضية وحدود الحقول زي خادم Muse بالظبط)
      let args: unknown;
      try {
        args = def.request.parse(body.args ?? {});
      } catch (e) {
        const issues =
          e && typeof e === "object" && "issues" in e
            ? (e as { issues: unknown }).issues
            : undefined;
        return respond({ error: "invalid args", issues }, 400);
      }
      try {
        const result = await def.handler(ctxFor(req), args);
        const checked = def.response.safeParse(result);
        return respond({ data: checked.success ? checked.data : result });
      } catch (e) {
        const message =
          e instanceof Error ? e.message : "تعذّرت معالجة الطلب، حاول مرة أخرى";
        return respond({ error: message }, 400);
      }
    }

    // الملفات المرفوعة
    if (req.method === "GET" && path.startsWith("/blobs/")) {
      const key = path.slice("/blobs/".length);
      const filePath = blobPath(key);
      const file = Bun.file(filePath);
      if (!(await file.exists())) {
        return new Response("not found", { status: 404 });
      }
      const typeFile = Bun.file(`${filePath}.type`);
      const contentType = (await typeFile.exists())
        ? (await typeFile.text()).trim()
        : file.type || "application/octet-stream";
      return new Response(file, {
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      return new Response("method not allowed", { status: 405 });
    }

    // ملف ثابت من ‎public/‎ — مع حماية من الخروج برّه المجلد
    const rel = path === "/" ? "/index.html" : path;
    const filePath = normalize(join(PUBLIC_DIR, rel));
    if (filePath.startsWith(PUBLIC_DIR) && existsSync(filePath)) {
      const st = await import("node:fs").then((m) => m.statSync(filePath));
      if (st.isFile()) return serveFile(filePath, req);
    }
    // أي مسار تاني بيرجع لصفحة التطبيق الواحدة (التطبيق بيبدّل عروضه داخليًا)
    const indexPath = join(PUBLIC_DIR, "index.html");
    if (existsSync(indexPath)) return serveFile(indexPath, req);
    return new Response("not found", { status: 404 });
  },
});

console.log(`[sayahdin] server listening on http://localhost:${server.port} (DATA_DIR=${DATA_DIR})`);
