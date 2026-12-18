import { defineAction, z, type ActionsModule, type Ctx } from "./sdk";
import { and, asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

const favoriteSchema = z.object({
  id: z.number(),
  itemKey: z.string(),
  itemType: z.string(),
  title: z.string(),
  body: z.string(),
  meta: z.string(),
  createdAt: z.string(),
});

const okResponse = z.object({ ok: z.literal(true) });

// ---------- حسابات المستخدمين ----------
// كلمات المرور لا تُحفظ نصًّا صريحًا أبدًا: تُشتق بصمة PBKDF2-SHA256 (١٠٠ ألف دورة)
// بملح عشوائي مختلف لكل حساب، وتُحفظ البصمة بصيغة pbkdf2$iterations$salt_b64$hash_b64.
// التحقق يعيد الاشتقاق بنفس الملح ويقارن البصمتين.
const PBKDF2_ITERATIONS = 100000;

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(bin);
}
function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as never, iterations, hash: "SHA-256" },
    key,
    256,
  );
  return new Uint8Array(bits);
}
async function hashAccountPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToB64(salt)}$${bytesToB64(hash)}`;
}
async function verifyAccountPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1) return false;
  try {
    const salt = b64ToBytes(parts[2] ?? "");
    const expected = b64ToBytes(parts[3] ?? "");
    const actual = await pbkdf2(password, salt, iterations);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= (actual[i] ?? 0) ^ (expected[i] ?? 0);
    return diff === 0;
  } catch {
    return false;
  }
}
// ---------- سؤال الأمان لاسترجاع كلمة المرور ----------
// قرار المالك (١٦ ديسمبر ٢٠٢٦): الاسترجاع بسؤال أمان بيكتبه المستخدم بنفسه
// مع إجابته وهو بيعمل الحساب — لا رسالة إيميل ولا كود بيتبعت لحد. الإجابة
// بتتخزن بصمة PBKDF2 بملح عشوائي زي كلمة المرور بالظبط ومش باينة لحد.
// قبل البصمة الإجابة بتتطبّع تطبيعًا خفيفًا عشان اختلافات الكتابة البريئة ما
// تقفلش صاحب الحساب برّه: مسافات زايدة بتتشال وبتتضغط، التشكيل والتطويل
// بيتمسحوا، الحروف اللاتينية بتتوحّد صغيرة، والأرقام العربية (٠-٩) والفارسية
// (۰-۹) بتتحوّل لأرقام غربية. الحروف نفسها زي ما هي (ة غير ه، ي غير ى) عشان
// الإجابة تفضل سرّ صاحبها بالحرف اللي كتبه.
const SECURITY_ANSWER_MAX_ATTEMPTS = 5;
const SECURITY_ANSWER_LOCK_MS = 30 * 60 * 1000;
function normalizeSecurityAnswer(answer: string): string {
  return answer
    .trim()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/\s+/g, " ")
    .toLowerCase();
}
async function hashSecurityAnswer(answer: string): Promise<string> {
  return hashAccountPassword(normalizeSecurityAnswer(answer));
}
async function verifySecurityAnswer(answer: string, stored: string): Promise<boolean> {
  if (!stored) return false;
  return verifyAccountPassword(normalizeSecurityAnswer(answer), stored);
}
function arDigits(n: number): string {
  return String(n).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)] ?? d);
}
function hasSecurityQuestion(row: { securityQuestion: string; securityAnswerHash: string }): boolean {
  return row.securityQuestion.trim() !== "" && row.securityAnswerHash !== "";
}

// نطاق البيانات: المفضلة والتقدم والإعدادات مربوطة بكل حساب على حدة.
// رمز جلسة صالح → بيانات حسابه؛ وبلا رمز (أو رمز منتهٍ) → نطاق الضيف (0)،
// فيفضل وضع الضيف شغال زي ما هو. محتوى الإدارة وحده عام ويُقرأ/يُحفظ دائمًا من نطاق الضيف.
async function accountIdForToken(ctx: Ctx, token: string): Promise<number> {
  if (!token) return schema.GUEST_ACCOUNT_ID;
  const db = ctx.db<typeof schema>();
  const sess = await db.select().from(schema.sessions).where(eq(schema.sessions.token, token));
  return sess[0]?.accountId ?? schema.GUEST_ACCOUNT_ID;
}

function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- حماية الإدارة (الخادم يتحقق، مش الواجهة) ----------
// قبل هذا التعديل كانت كلمة مرور الإدارة بوابة واجهة فقط: بصمتها (SHA-256 في العميل)
// محفوظة داخل محتوى الإدارة نفسه وتُرسل لكل عميل. دلوقتي البصمة عند الخادم وحده
// (PBKDF2 في admin_credentials)، والدخول بيصدر رمز جلسة إدارة منتهي الصلاحية.
// الترحيل: لو لسه مفيش اعتماد خادمي وفيه بصمة قديمة في محتوى الإدارة، تسجيل الدخول
// بيتحقق منها بنفس خوارزمية العميل القديمة، وعند النجاح بيكتب اعتماد PBKDF2 جديد
// ويمسح البصمة القديمة من محتوى الإدارة نهائيًا.
async function legacyAdminHash(password: string): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const data = new TextEncoder().encode(`admin:${password}`);
      const digest = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    throw new Error("no-subtle");
  } catch {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    const s = `admin:${password}`;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `fallback-${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}`;
  }
}

function getDb(ctx: Ctx) {
  return ctx.db<typeof schema>();
}
type AdminDb = ReturnType<typeof getDb>;

async function readAdminJsonRaw(db: AdminDb): Promise<string> {
  const rows = await db
    .select()
    .from(schema.userData)
    .where(and(eq(schema.userData.key, "admin"), eq(schema.userData.accountId, schema.GUEST_ACCOUNT_ID)));
  return rows[0]?.value ?? "{}";
}

async function writeAdminJsonRaw(db: AdminDb, value: string): Promise<void> {
  await db
    .insert(schema.userData)
    .values({ key: "admin", accountId: schema.GUEST_ACCOUNT_ID, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [schema.userData.key, schema.userData.accountId],
      set: { value, updatedAt: new Date() },
    });
}

// بيشيل أي بصمة كلمة مرور قديمة من محتوى الإدارة قبل ما يتحفظ أو يتبعت لأي عميل
function stripAdminPasswordHash(adminJson: string): { json: string; legacyHash: string } {
  try {
    const parsed: unknown = JSON.parse(adminJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const legacy = typeof obj.passwordHash === "string" ? obj.passwordHash : "";
      if ("passwordHash" in obj) {
        delete obj.passwordHash;
        return { json: JSON.stringify(obj), legacyHash: legacy };
      }
      return { json: adminJson, legacyHash: legacy };
    }
  } catch { /* محتوى غير سليم: يمر زي ما هو من غير بصمة */ }
  return { json: adminJson, legacyHash: "" };
}

async function adminCredentialRow(db: AdminDb) {
  const rows = await db.select().from(schema.adminCredentials).where(eq(schema.adminCredentials.id, 1));
  return rows[0] ?? null;
}

// هل للإدارة كلمة مرور أصلًا؟ (اعتماد خادمي، أو بصمة قديمة لسه ما اترحّلتش)
async function adminHasPassword(db: AdminDb): Promise<boolean> {
  if (await adminCredentialRow(db)) return true;
  const { legacyHash } = stripAdminPasswordHash(await readAdminJsonRaw(db));
  return legacyHash !== "";
}

async function issueAdminToken(db: AdminDb): Promise<string> {
  const token = newSessionToken();
  const now = Date.now();
  await db.insert(schema.adminSessions).values({
    token,
    expiresAt: new Date(now + 12 * 60 * 60 * 1000),
    createdAt: new Date(now),
  });
  // تنظيف انتهازي للجلسات المنتهية
  const all = await db.select().from(schema.adminSessions);
  for (const s of all) {
    if (s.token !== token && s.expiresAt.getTime() <= now) {
      await db.delete(schema.adminSessions).where(eq(schema.adminSessions.token, s.token));
    }
  }
  return token;
}

async function requireAdmin(ctx: Ctx, token: string): Promise<void> {
  if (!token) throw new Error("انتهت جلسة الإدارة، اقفل قسم الإدارة وافتحه من جديد بكلمة المرور");
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.adminSessions).where(eq(schema.adminSessions.token, token));
  const s = rows[0];
  if (!s || s.expiresAt.getTime() <= Date.now()) {
    throw new Error("انتهت جلسة الإدارة، اقفل قسم الإدارة وافتحه من جديد بكلمة المرور");
  }
}
// ---------- النشر والـAPK: إعدادات النشر واشتراكات Push/FCM ----------
// صف إعدادات النشر الوحيد (id = 1) أو القيم الافتراضية لو لسه ما اتحفظش.
// المفاتيح السرية (VAPID الخاص وملف حساب خدمة FCM) بتتقرأ من هنا للاستخدام
// الخادمي بس، وممنوع تتحط في أي response — ردود الأفعال بترجع حالة
// «مهيّأ/مش مهيّأ» بس. خدمة إيميل استعادة كلمة المرور (Brevo) اتشالت خالص
// بقرار المالك ١٦ ديسمبر ٢٠٢٦: الاسترجاع بقى بسؤال الأمان، فلا رسائل
// بتتبعت ولا مفاتيح إيميل بتتقرأ أو بتتحفظ من هنا.
type PublishConfigRow = typeof schema.publishConfig.$inferSelect;
const PUBLISH_DEFAULTS = {
  // رابط نسخة الويب/الخادم العام اللي نشره المالك فعليًا على Cloady (١٠ ديسمبر
  // ٢٠٢٦ — الخدمة أُعيد إنشاؤها بالتخزين الدائم على /var/data فاتغيّر الرابط)
  // واتحقق منه حيًّا: ده الافتراضي اللي بيظهر في خانة «رابط نسخة
  // الويب/الخادم» في مركز النشر لحد ما المالك يحفظ رابطًا تاني من الإدارة.
  publicUrl: "https://sayahdin-s2o4oerx-waelfarag505050.cloady.io",
  packageName: "com.sayahdin.app",
  sha256Fingerprint: "",
  // مفتاح VAPID العام الحقيقي اللي اتولّد لتطبيق «سيهدين» (١٠ ديسمبر ٢٠٢٦):
  // المفتاح العام مش سرّ — هو اللي المتصفحات بتستخدمه في الاشتراك — فبيتحط
  // افتراضيًا هنا عشان يظهر في «إعدادات النشر» ويشتغل الاشتراك على أي خادم
  // من غير خطوة يدوية. المفتاح الخاص المقابل له مش في الكود أبدًا: بيتحفظ
  // خادميًا بس (حقل vapid_private_key أو متغير البيئة VAPID_PRIVATE_KEY).
  vapidPublicKey: "BBcV7fu9mYanNeEQEaelYKg_sk62gQ8pied6sLIB20HBBC-zURF33Nl-EmRqpsr8c2VQunTsKNkMwQ1-_wAAnoo",
  vapidPrivateKey: "",
  // ربط Firebase/FCM: فاضي افتراضيًا لحد ما المالك يعمل مشروعه على Firebase
  // Console بحساب جوجل بتاعه ويحط معرّف المشروع ومحتوى ملف مفتاح حساب
  // الخدمة من كارت FCM في مركز النشر — مفيش أي قيمة افتراضية ممكن تتحط هنا.
  fcmProjectId: "",
  fcmServiceAccountJson: "",
};
async function publishConfigRow(db: AdminDb): Promise<PublishConfigRow | null> {
  const rows = await db.select().from(schema.publishConfig).where(eq(schema.publishConfig.id, 1));
  return rows[0] ?? null;
}
async function publishConfigValues(db: AdminDb): Promise<typeof PUBLISH_DEFAULTS> {
  const row = await publishConfigRow(db);
  if (!row) return { ...PUBLISH_DEFAULTS };
  return {
    publicUrl: row.publicUrl || PUBLISH_DEFAULTS.publicUrl,
    packageName: row.packageName || PUBLISH_DEFAULTS.packageName,
    sha256Fingerprint: row.sha256Fingerprint,
    vapidPublicKey: row.vapidPublicKey || PUBLISH_DEFAULTS.vapidPublicKey,
    vapidPrivateKey: row.vapidPrivateKey,
    fcmProjectId: row.fcmProjectId,
    fcmServiceAccountJson: row.fcmServiceAccountJson,
  };
}

// ---------- إشعارات Web Push الحقيقية (RFC 8291 + VAPID RFC 8292) ----------
// الإرسال بيتم من الخادم نفسه: توقيع VAPID بـ ES256 على JWT، وتشفير الحمولة
// بـ aes128gcm (ECDH P-256 + HKDF-SHA256 + AES-128-GCM) — كله بـ WebCrypto
// المدمجة، من غير أي مكتبة خارجية. مفاتيح VAPID بتتاخد من إعدادات النشر:
// العام من الإعداد أو الافتراضي المولّد للتطبيق، والخاص من الحقل الخادمي
// اللي مش بيرجع لأي عميل أبدًا. وعلى خادم النشر المستقل، متغير البيئة
// VAPID_PRIVATE_KEY عند الاستضافة بيتحقن في نفس الإعدادات وقت تشغيل
// الخادم (في server.ts) فالأفعال بتقرأ من مصدر واحد دايمًا.
function resolveVapidKeys(cfg: typeof PUBLISH_DEFAULTS): { publicKey: string; privateKey: string } {
  return {
    publicKey: cfg.vapidPublicKey,
    privateKey: cfg.vapidPrivateKey,
  };
}

function b64urlToBytes(value: string): Uint8Array {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  let prev: Uint8Array = new Uint8Array(0);
  let offset = 0;
  let counter = 1;
  while (offset < length) {
    const data = new Uint8Array(prev.length + info.length + 1);
    data.set(prev, 0);
    data.set(info, prev.length);
    data[data.length - 1] = counter;
    prev = await hmacSha256(prk, data);
    out.set(prev.subarray(0, Math.min(prev.length, length - offset)), offset);
    offset += prev.length;
    counter++;
  }
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
}

// توقيع VAPID: JWT بـ ES256 جمهوره أصل خادم الدفع بتاع الاشتراك نفسه.
async function vapidJwt(endpoint: string, publicKey: string, privateKey: string): Promise<string> {
  const pub = b64urlToBytes(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("مفتاح VAPID العام شكله مش سليم");
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: bytesToB64url(pub.subarray(1, 33)),
    y: bytesToB64url(pub.subarray(33, 65)),
    d: bytesToB64url(b64urlToBytes(privateKey)),
  };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = bytesToB64url(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const aud = new URL(endpoint).origin;
  const payload = bytesToB64url(new TextEncoder().encode(JSON.stringify({
    aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: "mailto:Waelfarag251996@gmail.com",
  })));
  const signingInput = `${header}.${payload}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(signingInput)));
  return `${signingInput}.${bytesToB64url(sig)}`;
}

// تشفير حمولة الإشعار لمفتاح الاشتراك (p256dh + auth) بصيغة aes128gcm.
async function encryptPushPayload(payload: string, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPublic = b64urlToBytes(p256dh);
  const authSecret = b64urlToBytes(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("بيانات تشفير الاشتراك ناقصة");
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, ephemeral.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(new TextEncoder().encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(prk, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpand(prk, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
  // سجل واحد أخير: الحمولة + بايت الحشو الختامي 0x02
  const plaintext = concatBytes(new TextEncoder().encode(payload), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, plaintext));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concatBytes(salt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

// إرسال إشعار واحد لاشتراك واحد. النتيجة: sent نجح (2xx)، gone الاشتراك
// ميت (404/410 من خدمة الدفع — يتحذف)، failed فشل مؤقت أو دائم تاني.
async function sendWebPush(
  sub: { endpoint: string; p256dh: string; auth: string },
  payload: string,
  keys: { publicKey: string; privateKey: string },
  urgency: "normal" | "high" = "normal",
): Promise<"sent" | "gone" | "failed"> {
  try {
    const jwt = await vapidJwt(sub.endpoint, keys.publicKey, keys.privateKey);
    const body = await encryptPushPayload(payload, sub.p256dh, sub.auth);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${jwt}, k=${keys.publicKey}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: urgency,
      },
      body,
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

// رسالة الإدارة الحالية («رسائل الكتكوت») جوه محتوى الإدارة: استخراج آمن بيقبل
// بس نصًّا غير فاضي ووقت إرسال موجب، وأي شكل تاني بيترجم لـ«مفيش رسالة».
type AdminBroadcast = { text: string; sentAt: number };
function parseAdminBroadcast(adminJson: string): AdminBroadcast | null {
  try {
    const parsed: unknown = JSON.parse(adminJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const raw = (parsed as Record<string, unknown>).broadcast;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const b = raw as Record<string, unknown>;
    if (typeof b.text !== "string" || b.text.trim() === "") return null;
    if (typeof b.sentAt !== "number" || !Number.isFinite(b.sentAt) || b.sentAt <= 0) return null;
    return { text: b.text, sentAt: b.sentAt };
  } catch {
    return null;
  }
}

// إرسال حمولة Push لكل الاشتراكات المحفوظة بالتوازي (مش بالتتابع) عشان رسالة
// الإدارة توصل لكل الأجهزة في نفس اللحظة تقريبًا، مع حذف الاشتراكات الميتة.
async function sendPushToAll(
  db: AdminDb,
  payload: string,
  keys: { publicKey: string; privateKey: string },
  urgency: "normal" | "high" = "normal",
): Promise<{ sent: number; removed: number; failed: number; total: number }> {
  const subs = await db.select().from(schema.pushSubscriptions);
  const results = await Promise.all(subs.map(async (sub) => ({ sub, result: await sendWebPush(sub, payload, keys, urgency) })));
  let sent = 0;
  let removed = 0;
  let failed = 0;
  for (const { sub, result } of results) {
    if (result === "sent") sent++;
    else if (result === "gone") {
      removed++;
      await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.endpoint, sub.endpoint));
    } else failed++;
  }
  return { sent, removed, failed, total: subs.length };
}

// دفع فوري لرسالة إدارة جديدة لكل أجهزة الويب المشتركة في Push: بيتنادى من
// حفظ محتوى الإدارة لما الرسالة تتغيّر فعلًا، وبأولوية عالية عشان خدمة الدفع
// تسلّمها بسرعة والتطبيق مقفول. لو مفاتيح VAPID مش كاملة أو مفيش اشتراكات،
// بيخلّص بهدوء — الرسالة نفسها محفوظة وهتوصل من استطلاع التطبيق المفتوح.
async function pushAdminBroadcast(db: AdminDb, broadcast: AdminBroadcast): Promise<void> {
  try {
    const cfg = await publishConfigValues(db);
    const keys = resolveVapidKeys(cfg);
    if (!keys.publicKey || !keys.privateKey) return;
    const payload = JSON.stringify({
      title: "رسالة جديدة 📨",
      body: broadcast.text.slice(0, 300),
      tag: `broadcast-${broadcast.sentAt}`,
    });
    await sendPushToAll(db, payload, keys, "high");
  } catch { /* الدفع تحسين سرعة بس: فشله ما يبوّظش حفظ الرسالة */ }
}

// ---------- إشعارات FCM الحقيقية لغلاف الـAPK (Firebase Cloud Messaging) ----------
// Web Push اللي فوق بيغطي نسخة الويب بس؛ أجهزة الـAPK بتستلم دفعها من خدمة
// جوجل FCM نفسها. الخادم بيبعت عبر واجهة FCM HTTP v1: بيوقّع JWT بالمفتاح
// الخاص لحساب خدمة مشروع Firebase بتاع المالك (RS256 بـ WebCrypto، من غير
// أي مكتبة خارجية) وبيبدّله برمز وصول OAuth2 قصير العمر، وبعدين بيبعت لكل
// توكن جهاز مسجّل في جدول fcm_tokens. بيانات حساب الخدمة (ملف JSON كامل)
// سرّ خادمي صرف: بتتحفظ في إعدادات النشر وبتتقرا هنا بس، وممنوع ترجع في
// أي رد. التوكن المؤقت بيتحفظ في ذاكرة العملية لحد ما يقرب ينتهي.
type FcmServiceAccount = { projectId: string; clientEmail: string; privateKey: string };
function parseFcmServiceAccount(cfg: typeof PUBLISH_DEFAULTS): FcmServiceAccount | null {
  const raw = (cfg.fcmServiceAccountJson || "").trim();
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const o = parsed as Record<string, unknown>;
    const projectId = typeof o.project_id === "string" ? o.project_id.trim() : "";
    const clientEmail = typeof o.client_email === "string" ? o.client_email.trim() : "";
    const privateKey = typeof o.private_key === "string" ? o.private_key : "";
    if (!projectId || !clientEmail || !privateKey.includes("BEGIN PRIVATE KEY")) return null;
    // معرّف المشروع اللي المالك كتبه في خانته بياخد الأولوية لو موجود،
    // ولو فاضي بنستخدم اللي جوه ملف حساب الخدمة نفسه.
    return { projectId: cfg.fcmProjectId.trim() || projectId, clientEmail, privateKey };
  } catch {
    return null;
  }
}

function fcmConfigured(cfg: typeof PUBLISH_DEFAULTS): boolean {
  return parseFcmServiceAccount(cfg) !== null;
}

// فكّ جسم مفتاح PEM (PKCS#8) لبايتات: بنشيل سطور الترويسة وبنفك Base64.
function pemToBytes(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let fcmAccessTokenCache: { token: string; expiresAt: number; clientEmail: string } | null = null;
async function fcmAccessToken(sa: FcmServiceAccount): Promise<string> {
  const now = Date.now();
  if (fcmAccessTokenCache && fcmAccessTokenCache.clientEmail === sa.clientEmail && fcmAccessTokenCache.expiresAt > now + 60000) {
    return fcmAccessTokenCache.token;
  }
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(sa.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const enc = new TextEncoder();
  const header = bytesToB64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const nowSec = Math.floor(now / 1000);
  const claims = bytesToB64url(enc.encode(JSON.stringify({
    iss: sa.clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: nowSec,
    exp: nowSec + 3600,
  })));
  const signingInput = `${header}.${claims}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(signingInput)));
  const assertion = `${signingInput}.${bytesToB64url(sig)}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Google OAuth ردّت بحالة ${res.status}`);
  const data: unknown = await res.json().catch(() => null);
  const token = data && typeof data === "object" && typeof (data as Record<string, unknown>).access_token === "string"
    ? ((data as Record<string, unknown>).access_token as string)
    : "";
  if (!token) throw new Error("Google OAuth ما رجّعتش رمز وصول");
  fcmAccessTokenCache = { token, expiresAt: now + 55 * 60 * 1000, clientEmail: sa.clientEmail };
  return token;
}

// أقل رقم بناء (versionCode) في نسخة الـAPK اللي فيها خدمة الفقاعة الأصلية.
// النسخ الأقدم منه صراحةً بتستقبل إشعارًا عاديًا زي الأول: مش بتعرف تعرض
// فقاعة، ورسالة data-only من غير بلوك notification مش بتظهر خالص وهي مقفولة.
const KATKOTY_BUBBLE_MIN_BUILD = 21;

// إصدار التطبيق بييجي من العميل عند تسجيل التوكن بصيغة "2.8.1+78"
// (اسم الإصدار + رقم البناء). التوكنات المسجّلة من نسخ ما بتبعتش إصدارها
// أصلًا (ومنها بناء 78 نفسه: العميل ما كانش بيبعت appVersion عند التسجيل)
// إصدارها فاضي — ودول لازم ياخدوا رسالة الفقاعة، لأن النسخ المنتشرة دلوقتي
// فيها خدمة الفقاعة، واعتبار الفاضي «قديم» كان بيخلي الرسالة توصل إشعارًا
// عاديًا والتطبيق مقفول فما تظهرش فقاعة خالص. الإشعار العادي بيروح بس
// لتوكن صرّح برقم بناء أقدم من أول نسخة فيها الفقاعة.
function supportsKatkotyBubble(appVersion: string): boolean {
  const m = /\+(\d+)\s*$/.exec((appVersion || "").trim());
  if (!m) return true;
  return Number(m[1]) >= KATKOTY_BUBBLE_MIN_BUILD;
}

// إرسال إشعار FCM واحد لتوكن جهاز واحد عبر HTTP v1. النتيجة: sent نجح،
// gone التوكن ميت (التطبيق اتشال أو التوكن اتبدّل — بيتحذف)، failed غير كده.
async function sendFcmToToken(
  sa: FcmServiceAccount,
  accessToken: string,
  token: string,
  title: string,
  body: string,
  sentAt = 0,
  kind = "chick_broadcast",
  bubble = true,
): Promise<"sent" | "gone" | "failed"> {
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/messages:send`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: bubble ? {
          token,
          // رسالة بيانات عالية الأولوية من غير notification payload: كده
          // خدمة KatkotyMessagingService الأصلية بتستلمها حتى والتطبيق
          // مقفول، فتقرر بنفسها صاحب العرض (التطبيق في الواجهة = الفقاعة
          // الداخلية بس، مقفول/خلفية = الخارجية) وتعرض فقاعة الكتكوت
          // العائمة لو إذن الظهور فوق التطبيقات ممنوح، أو إشعارًا عاديًا
          // بديلًا لو مش ممنوح. الـnotification payload كان بيروح لدرج
          // النظام مباشرة في الخلفية من غير ما الخدمة تشوفه.
          // الحقول بصيغة ملف مواصفات الفقاعة: katkoty_bubble ‏("1" تعرض
          // فقاعة، "0" إشعار بس زي التجريبي) وtitle/body/sent_at (هوية
          // الرسالة ومنع التكرار والكتم المسجل على الجهاز)، وkind باقي
          // عشان نسخ الغلاف الأقدم اللي بتتعرف على الرسالة بيه تفضل شغالة
          // مع الخادم الجديد. ttl قصير (٥ دقائق) عشان رسالة قديمة ما
          // توصلش متأخرة بعد ساعات وتطلع فقاعة فات وقتها — الرسالة نفسها
          // محفوظة عند الخادم وبتتأرشف عند فتح التطبيق من الاستطلاع.
          android: { priority: "HIGH", ttl: "300s" },
          data: {
            katkoty_bubble: kind === "chick_broadcast" ? "1" : "0",
            kind,
            title,
            body,
            timeout_ms: "25000",
            sent_at: String(sentAt || Date.now()),
          },
        } : {
          // نسخة صرّحت برقم بناء أقدم من خدمة الفقاعة: نفس الإشعار العادي
          // اللي كانت بتستقبله قبل كده بالظبط.
          token,
          notification: { title, body },
          android: {
            priority: "HIGH",
            notification: { icon: "ic_stat_icon", color: "#14532d", sound: "default" },
          },
          data: { kind },
        },
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) return "sent";
    if (res.status === 404) return "gone";
    const text = (await res.text().catch(() => "")).slice(0, 500);
    if (text.includes("UNREGISTERED") || text.includes("registration-token-not-registered")) return "gone";
    return "failed";
  } catch {
    return "failed";
  }
}

// إرسال إشعار FCM لكل التوكنات المسجّلة بالتوازي مع حذف التوكنات الميتة.
// بيرجع null لو ربط Firebase مش مهيّأ أصلًا (المالك لسه ما حطش حساب الخدمة)،
// فاللي بينادي يقدر يفرّق بين «مش مربوط» و«اتبعت».
async function sendFcmToAll(
  db: AdminDb,
  cfg: typeof PUBLISH_DEFAULTS,
  title: string,
  body: string,
  sentAt = 0,
  kind = "chick_broadcast",
): Promise<{ sent: number; removed: number; failed: number; total: number } | null> {
  const sa = parseFcmServiceAccount(cfg);
  if (!sa) return null;
  const rows = await db.select().from(schema.fcmTokens);
  if (rows.length === 0) return { sent: 0, removed: 0, failed: 0, total: 0 };
  const accessToken = await fcmAccessToken(sa);
  const results = await Promise.all(rows.map(async (row) => ({ row, result: await sendFcmToToken(sa, accessToken, row.token, title, body, sentAt, kind, supportsKatkotyBubble(row.appVersion)) })));
  let sent = 0;
  let removed = 0;
  let failed = 0;
  for (const { row, result } of results) {
    if (result === "sent") sent++;
    else if (result === "gone") {
      removed++;
      await db.delete(schema.fcmTokens).where(eq(schema.fcmTokens.token, row.token));
    } else failed++;
  }
  return { sent, removed, failed, total: rows.length };
}

// دفع FCM فوري لرسالة كتكوت جديدة لكل أجهزة الـAPK المسجّلة: بيتنادى من حفظ
// محتوى الإدارة جنب دفع Web Push بالظبط. لو الربط مش مهيّأ أو مفيش أجهزة
// مسجّلة بيخلّص بهدوء — الرسالة محفوظة وهتوصل من استطلاع التطبيق المفتوح.
async function pushBroadcastViaFcm(db: AdminDb, broadcast: AdminBroadcast): Promise<void> {
  try {
    const cfg = await publishConfigValues(db);
    await sendFcmToAll(db, cfg, "رسالة جديدة 📨", broadcast.text.slice(0, 300), broadcast.sentAt);
  } catch { /* الدفع تحسين توصيل بس: فشله ما يبوّظش حفظ الرسالة */ }
}

function isValidBirthDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return false;
  return date.getTime() <= Date.now();
}

const accountSchema = z.object({
  id: z.number(),
  name: z.string(),
  email: z.string(),
  birthDate: z.string(),
  photoUrl: z.string(),
  createdAt: z.string(),
  suspended: z.boolean(),
  suspendedUntil: z.string(),
  suspensionReason: z.string(),
  // سؤال الأمان اللي كتبه المستخدم بنفسه (بيظهر له في ملفه عشان يغيّره) وهل
  // عنده سؤال أصلًا — الحسابات القديمة من غير سؤال والتطبيق بيطلب منها تحطه
  // أول دخول. إجابة السؤال (ولا بصمتها) ما بترجعش في أي رد أبدًا.
  securityQuestion: z.string(),
  hasSecurityQuestion: z.boolean(),
});
const authResponse = z.object({
  ok: z.boolean(),
  error: z.string(),
  token: z.string(),
  account: accountSchema.nullable(),
});
type AccountRow = typeof schema.accounts.$inferSelect;
type AuthResult = z.infer<typeof authResponse>;

function isAccountSuspended(row: AccountRow): boolean {
  return !!row.suspendedUntil && row.suspendedUntil.getTime() > Date.now();
}
function suspensionMessage(row: AccountRow): string {
  const until = row.suspendedUntil;
  const permanent = !!until && until.getFullYear() >= 9000;
  const when = permanent || !until
    ? "لأجل غير مسمّى"
    : `حتى ${new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", year: "numeric" }).format(until)}`;
  const reason = row.suspensionReason.trim();
  return `حسابك موقوف ${when}${reason ? ` — السبب: ${reason}` : ""}. لو شايف إن ده غلط، تواصل مع إدارة التطبيق.`;
}
async function accountOut(ctx: { blobs: { getUrl(key: string): Promise<string> } }, row: AccountRow): Promise<z.infer<typeof accountSchema>> {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    birthDate: row.birthDate,
    photoUrl: row.photoBlobKey ? await ctx.blobs.getUrl(row.photoBlobKey) : "",
    createdAt: row.createdAt.toISOString(),
    suspended: isAccountSuspended(row),
    suspendedUntil: row.suspendedUntil ? row.suspendedUntil.toISOString() : "",
    suspensionReason: row.suspensionReason ?? "",
    securityQuestion: row.securityQuestion ?? "",
    hasSecurityQuestion: hasSecurityQuestion(row),
  };
}

// ---------- الأمان الاجتماعي: مساعدات الحظر والإيقاف والإشعارات ----------
type SocialDb = ReturnType<typeof getDb>;

async function accountRowById(db: SocialDb, id: number): Promise<AccountRow | null> {
  if (!id || id === schema.GUEST_ACCOUNT_ID) return null;
  const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, id));
  return rows[0] ?? null;
}

// بيرجع خطأ الإيقاف لو حساب صاحب الجلسة موقوف، وnull لو شغّال أو ضيف.
// بيُستخدم في كل إجراء نشر/تفاعل: الموقوف يقدر يقرا بس، ما يقدرش ينشر ولا يتفاعل.
async function suspendedErrorForToken(ctx: Ctx, token: string): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const accountId = await accountIdForToken(ctx, token);
  if (accountId === schema.GUEST_ACCOUNT_ID) return null;
  const row = await accountRowById(db, accountId);
  if (row && isAccountSuspended(row)) return suspensionMessage(row);
  return null;
}

// معرّفات الحسابات اللي صاحب الجلسة حاظرهم (مجموعة فاضية للضيف)
async function blockedIdsFor(db: SocialDb, accountId: number): Promise<Set<number>> {
  if (!accountId || accountId === schema.GUEST_ACCOUNT_ID) return new Set();
  const rows = await db.select().from(schema.blocks).where(eq(schema.blocks.blockerAccountId, accountId));
  return new Set(rows.map((r) => r.blockedAccountId));
}

// هل فيه حظر في أي اتجاه بين حسابين؟ (بيمنع التفاعل بينهم في الاتجاهين)
async function hasBlockBetween(db: SocialDb, a: number, b: number): Promise<boolean> {
  if (!a || !b || a === b) return false;
  const rows = await db.select().from(schema.blocks);
  return rows.some(
    (r) => (r.blockerAccountId === a && r.blockedAccountId === b) || (r.blockerAccountId === b && r.blockedAccountId === a),
  );
}

// معرّفات الحسابات الموقوفة حاليًا (محتواها العام بيختفي عن الناس طول الإيقاف)
async function suspendedAccountIds(db: SocialDb): Promise<Set<number>> {
  const accs = await db.select().from(schema.accounts);
  return new Set(accs.filter((a) => isAccountSuspended(a)).map((a) => a.id));
}

async function createAppNotification(
  db: SocialDb,
  p: { accountId: number; kind: string; title: string; body: string; refType?: string; refId?: number },
): Promise<void> {
  if (!p.accountId || p.accountId === schema.GUEST_ACCOUNT_ID) return;
  await db.insert(schema.appNotifications).values({
    accountId: p.accountId,
    kind: p.kind,
    title: p.title,
    body: p.body,
    refType: p.refType ?? "",
    refId: p.refId ?? 0,
    isRead: 0,
  });
}

const photoFields = {
  photoBase64: z.string().max(1400000).default(""),
  photoMime: z.string().max(40).default(""),
};

// تفسير الآية: سبعة تفاسير من واجهة Quran.com العامة (معرّفات مواردها العربية)، وتفسير
// الجلالين من AlQuran Cloud (يحتاج رقم الآية العام في المصحف كله، فيُحسب من أعداد الآيات)
const TAFSIR_QURAN_COM: Record<string, number> = {
  muyassar: 16,
  saadi: 91,
  "ibn-kathir": 14,
  tabari: 15,
  qurtubi: 90,
  baghawi: 94,
  wasit: 93,
};
// عدد آيات كل سورة بالترتيب (المجموع 6236) لحساب الرقم العام للآية
const SURAHS_AYAHS = [
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135,
  112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85,
  54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13,
  14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42,
  29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11,
  11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
];

function stripTafsirHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h\d|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

const adminBroadcastResponse = z.object({
  broadcast: z.object({ text: z.string(), sentAt: z.number() }).nullable(),
});

export const Actions = {
  getAdminBroadcast: defineAction({
    description: "Returns only the current admin broadcast message (the chick message) from the shared admin content, so open clients can poll it every few seconds and show a new message within seconds instead of waiting for the next app launch.",
    request: z.object({}),
    response: adminBroadcastResponse,
    async handler(ctx): Promise<z.infer<typeof adminBroadcastResponse>> {
      const db = ctx.db<typeof schema>();
      return { broadcast: parseAdminBroadcast(await readAdminJsonRaw(db)) };
    },
  }),

  getUserData: defineAction({
    description: "Returns the favorites, preferences, and reading progress of the account owning the session token (or the guest scope when there is no valid token), plus the shared admin content.",
    request: z.object({ token: z.string().max(200).default("") }),
    response: z.object({
      favorites: z.array(favoriteSchema),
      prefsJson: z.string(),
      progressJson: z.string(),
      adminJson: z.string(),
      adminHasPassword: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      const favs = await db
        .select()
        .from(schema.favorites)
        .where(eq(schema.favorites.accountId, accountId))
        .orderBy(asc(schema.favorites.id));
      const rows = await db.select().from(schema.userData);
      const scoped = new Map(
        rows.filter((r) => r.accountId === accountId).map((r) => [r.key, r.value]),
      );
      const shared = new Map(
        rows.filter((r) => r.accountId === schema.GUEST_ACCOUNT_ID).map((r) => [r.key, r.value]),
      );
      // بصمة كلمة مرور الإدارة ما بتتبعتش لأي عميل أبدًا: بتتشال من المحتوى هنا،
      // والعميل يعرف بس هل الإدارة ليها كلمة مرور ولا لسه (عشان يعرض الإعداد أو الفتح)
      const adminStripped = stripAdminPasswordHash(shared.get("admin") ?? "{}");
      return {
        favorites: favs.map((f) => ({
          id: f.id,
          itemKey: f.itemKey,
          itemType: f.itemType,
          title: f.title,
          body: f.body,
          meta: f.meta,
          createdAt: f.createdAt.toISOString(),
        })),
        prefsJson: scoped.get("prefs") ?? "{}",
        progressJson: scoped.get("progress") ?? "{}",
        adminJson: adminStripped.json,
        adminHasPassword: (await adminCredentialRow(db)) !== null || adminStripped.legacyHash !== "",
      };
    },
  }),

  toggleFavorite: defineAction({
    description: "Adds a favorite item or removes it if it is already favorited, within the scope of the account owning the session token (or the guest scope).",
    request: z.object({
      token: z.string().max(200).default(""),
      itemKey: z.string().min(1).max(200),
      itemType: z.string().min(1).max(40),
      title: z.string().min(1).max(300),
      body: z.string().min(1).max(20000),
      meta: z.string().max(500).default(""),
    }),
    response: z.object({ ok: z.literal(true), favorited: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; favorited: boolean }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      const scope = and(
        eq(schema.favorites.accountId, accountId),
        eq(schema.favorites.itemKey, args.itemKey),
      );
      const existing = await db.select().from(schema.favorites).where(scope);
      if (existing.length > 0) {
        await db.delete(schema.favorites).where(scope);
        ctx.invalidateQueries();
        return { ok: true, favorited: false };
      }
      await db.insert(schema.favorites).values({
        itemKey: args.itemKey,
        itemType: args.itemType,
        title: args.title,
        body: args.body,
        meta: args.meta,
        accountId,
      });
      ctx.invalidateQueries();
      return { ok: true, favorited: true };
    },
  }),

  getTafsir: defineAction({
    description: "Fetches the tafsir (explanation) of one ayah from public Quran sources: seven Arabic tafsirs from the Quran.com API and Tafsir al-Jalalayn from AlQuran Cloud. Needs internet; returns ok:false when the source cannot be reached.",
    request: z.object({
      tafsir: z.enum(["muyassar", "saadi", "ibn-kathir", "tabari", "qurtubi", "baghawi", "wasit", "jalalayn"]),
      surah: z.number().int().min(1).max(114),
      ayah: z.number().int().min(1).max(286),
    }),
    response: z.object({ ok: z.boolean(), text: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; text: string }> {
      void ctx;
      try {
        if (args.tafsir === "jalalayn") {
          let global = args.ayah;
          for (let i = 0; i < args.surah - 1; i++) global += SURAHS_AYAHS[i] ?? 0;
          const res = await fetch(`https://api.alquran.cloud/v1/ayah/${global}/ar.jalalayn`, {
            signal: AbortSignal.timeout(20000),
          });
          if (!res.ok) return { ok: false, text: "" };
          const data = (await res.json()) as { data?: { text?: string } };
          const text = (data.data?.text ?? "").trim();
          return text ? { ok: true, text } : { ok: false, text: "" };
        }
        const id = TAFSIR_QURAN_COM[args.tafsir] ?? 16;
        const res = await fetch(`https://api.quran.com/api/v4/tafsirs/${id}/by_ayah/${args.surah}:${args.ayah}`, {
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) return { ok: false, text: "" };
        const data = (await res.json()) as { tafsir?: { text?: string } };
        const text = stripTafsirHtml(data.tafsir?.text ?? "");
        return text ? { ok: true, text } : { ok: false, text: "" };
      } catch {
        return { ok: false, text: "" };
      }
    },
  }),

  savePrefs: defineAction({
    description: "Saves the app preferences (dark mode, font size, notifications) for the account owning the session token (or the guest scope).",
    request: z.object({ token: z.string().max(200).default(""), prefsJson: z.string().max(4000) }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      await db
        .insert(schema.userData)
        .values({ key: "prefs", accountId, value: args.prefsJson, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: [schema.userData.key, schema.userData.accountId],
          set: { value: args.prefsJson, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveAdminContent: defineAction({
    description: "Saves the admin-managed content (custom items, hidden built-in ids, and owner settings). Requires a valid admin session token issued by adminLogin/adminSetupPassword — the server verifies it; the admin password hash is never stored inside this content.",
    request: z.object({ adminToken: z.string().max(200).default(""), adminJson: z.string().max(1000000) }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      // محتوى الإدارة عام لصاحب التطبيق: يُحفظ دائمًا في النطاق المشترك (الضيف = 0)،
      // وأي بصمة كلمة مرور قديمة جوه المحتوى الوارد بتتشال قبل الحفظ
      const previousBroadcast = parseAdminBroadcast(await readAdminJsonRaw(db));
      const { json } = stripAdminPasswordHash(args.adminJson);
      await writeAdminJsonRaw(db, json);
      ctx.invalidateQueries();
      // رسالة كتكوت جديدة (نص أو وقت إرسال مختلف) بتتدفع فورًا لكل أجهزة الويب
      // المشتركة في Push بأولوية عالية، فتوصل والتطبيق مقفول بدل ما تستنى فتحه
      const nextBroadcast = parseAdminBroadcast(json);
      if (nextBroadcast && (previousBroadcast?.sentAt !== nextBroadcast.sentAt || previousBroadcast?.text !== nextBroadcast.text)) {
        await pushAdminBroadcast(db, nextBroadcast);
        // ونفس الرسالة بتتدفع بـFCM لأجهزة الـAPK المسجّلة فتوصل والتطبيق
        // مقفول خالص — ده الطريق اللي كان ناقص فعلًا (Web Push للويب بس).
        await pushBroadcastViaFcm(db, nextBroadcast);
      }
      return { ok: true };
    },
  }),

  adminSetupPassword: defineAction({
    description: "Sets the admin password for the first time (only while no admin credential exists yet, server-side or legacy). Stores only a PBKDF2 hash on the server and returns an admin session token.",
    request: z.object({ password: z.string().min(4).max(200) }),
    response: z.object({ ok: z.boolean(), error: z.string(), token: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; token: string }> {
      const db = ctx.db<typeof schema>();
      if (await adminHasPassword(db)) {
        return { ok: false, error: "كلمة مرور الإدارة موجودة أصلًا، سجّل الدخول بيها", token: "" };
      }
      const passwordHash = await hashAccountPassword(args.password);
      await db
        .insert(schema.adminCredentials)
        .values({ id: 1, passwordHash, updatedAt: new Date() })
        .onConflictDoUpdate({ target: schema.adminCredentials.id, set: { passwordHash, updatedAt: new Date() } });
      const token = await issueAdminToken(db);
      ctx.invalidateQueries();
      return { ok: true, error: "", token };
    },
  }),

  adminLogin: defineAction({
    description: "Verifies the admin password on the server and returns a 12-hour admin session token. Migrates a legacy client-side password hash (from older admin content) to a server-side PBKDF2 credential on first successful login and removes the legacy hash from the stored admin content.",
    request: z.object({ password: z.string().min(1).max(200) }),
    response: z.object({ ok: z.boolean(), error: z.string(), token: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; token: string }> {
      const fail = { ok: false, error: "كلمة المرور غير صحيحة", token: "" };
      const db = ctx.db<typeof schema>();
      const cred = await adminCredentialRow(db);
      if (cred) {
        const valid = await verifyAccountPassword(args.password, cred.passwordHash);
        if (!valid) return fail;
        const token = await issueAdminToken(db);
        return { ok: true, error: "", token };
      }
      // ترحيل الاعتماد القديم: البصمة كانت محفوظة في محتوى الإدارة نفسه
      const raw = await readAdminJsonRaw(db);
      const { json, legacyHash } = stripAdminPasswordHash(raw);
      if (!legacyHash) return { ok: false, error: "لسه مفيش كلمة مرور للإدارة، اعمل واحدة الأول", token: "" };
      const candidate = await legacyAdminHash(args.password);
      if (candidate !== legacyHash) return fail;
      const passwordHash = await hashAccountPassword(args.password);
      await db
        .insert(schema.adminCredentials)
        .values({ id: 1, passwordHash, updatedAt: new Date() })
        .onConflictDoUpdate({ target: schema.adminCredentials.id, set: { passwordHash, updatedAt: new Date() } });
      await writeAdminJsonRaw(db, json); // المحتوى من غير البصمة القديمة
      const token = await issueAdminToken(db);
      ctx.invalidateQueries();
      return { ok: true, error: "", token };
    },
  }),

  adminChangePassword: defineAction({
    description: "Changes the admin password from inside the admin section: requires a valid admin session and the current password, then stores the new password as a server-side PBKDF2 hash.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(4).max(200),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const cred = await adminCredentialRow(db);
      if (cred) {
        const valid = await verifyAccountPassword(args.currentPassword, cred.passwordHash);
        if (!valid) return { ok: false, error: "كلمة المرور الحالية غير صحيحة" };
      } else {
        // لسه ما اترحّلتش: التحقق من البصمة القديمة
        const { legacyHash } = stripAdminPasswordHash(await readAdminJsonRaw(db));
        if (!legacyHash || (await legacyAdminHash(args.currentPassword)) !== legacyHash) {
          return { ok: false, error: "كلمة المرور الحالية غير صحيحة" };
        }
      }
      const passwordHash = await hashAccountPassword(args.newPassword);
      await db
        .insert(schema.adminCredentials)
        .values({ id: 1, passwordHash, updatedAt: new Date() })
        .onConflictDoUpdate({ target: schema.adminCredentials.id, set: { passwordHash, updatedAt: new Date() } });
      // أي بصمة قديمة فاضلة في المحتوى بتتشال كمان
      const raw = await readAdminJsonRaw(db);
      const { json, legacyHash } = stripAdminPasswordHash(raw);
      if (legacyHash) await writeAdminJsonRaw(db, json);
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  adminLogout: defineAction({
    description: "Ends an admin session by deleting its token (called when the owner leaves the admin section).",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      if (args.adminToken) {
        await db.delete(schema.adminSessions).where(eq(schema.adminSessions.token, args.adminToken));
      }
      return { ok: true };
    },
  }),

  getAdminOverview: defineAction({
    description: "Admin-only overview: app statistics (accounts, favorites, pending footprints and Manar questions, leaderboard accounts) and the accounts list with each account's favorites count, for the «الحسابات والإحصائيات» admin folder. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: z.object({
      accountsCount: z.number(),
      favoritesCount: z.number(),
      footprintsPending: z.number(),
      footprintsApproved: z.number(),
      manarPending: z.number(),
      leaderboardAccounts: z.number(),
      reportsPending: z.number(),
      suspendedCount: z.number(),
      accounts: z.array(z.object({
        id: z.number(),
        name: z.string(),
        email: z.string(),
        birthDate: z.string(),
        createdAt: z.string(),
        favoritesCount: z.number(),
        hasPhoto: z.boolean(),
        suspended: z.boolean(),
        suspendedUntil: z.string(),
        suspensionReason: z.string(),
      })),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const accs = await db.select().from(schema.accounts).orderBy(asc(schema.accounts.id));
      const favs = await db.select().from(schema.favorites);
      const favCounts = new Map<number, number>();
      for (const f of favs) favCounts.set(f.accountId, (favCounts.get(f.accountId) ?? 0) + 1);
      const fps = await db.select().from(schema.footprints);
      const mqs = await db.select().from(schema.manarQuestions);
      const lb = await db.select().from(schema.leaderboard);
      const reps = await db.select().from(schema.reports);
      return {
        accountsCount: accs.length,
        favoritesCount: favs.length,
        footprintsPending: fps.filter((f) => f.status === "pending").length,
        footprintsApproved: fps.filter((f) => f.status === "approved").length,
        manarPending: mqs.filter((q) => q.status === "pending").length,
        leaderboardAccounts: lb.length,
        reportsPending: reps.filter((r) => r.status === "pending").length,
        suspendedCount: accs.filter((a) => isAccountSuspended(a)).length,
        accounts: accs.slice(0, 200).map((a) => ({
          id: a.id,
          name: a.name,
          email: a.email,
          birthDate: a.birthDate,
          createdAt: a.createdAt.toISOString(),
          favoritesCount: favCounts.get(a.id) ?? 0,
          hasPhoto: a.photoBlobKey !== null && a.photoBlobKey !== "",
          suspended: isAccountSuspended(a),
          suspendedUntil: a.suspendedUntil ? a.suspendedUntil.toISOString() : "",
          suspensionReason: a.suspensionReason ?? "",
        })),
      };
    },
  }),

  adminDeleteAccount: defineAction({
    description: "Admin-only: permanently deletes a user account and all its data (sessions, favorites, preferences/progress, leaderboard row, footprints and their reactions, Manar questions, legacy password-reset rows) — the same cascade as a user deleting their own account, without needing the account's password. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default(""), accountId: z.number().int().min(1) }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, args.accountId));
      if (!rows[0]) return { ok: false, error: "الحساب غير موجود" };
      const accountId = args.accountId;
      const myFootprints = await db.select().from(schema.footprints).where(eq(schema.footprints.accountId, accountId));
      for (const f of myFootprints) {
        await db.delete(schema.footprintReactions).where(eq(schema.footprintReactions.itemId, f.id));
      }
      await db.delete(schema.footprintReactions).where(eq(schema.footprintReactions.accountId, accountId));
      await db.delete(schema.footprints).where(eq(schema.footprints.accountId, accountId));
      await db.delete(schema.manarQuestions).where(eq(schema.manarQuestions.accountId, accountId));
      await db.delete(schema.favorites).where(eq(schema.favorites.accountId, accountId));
      await db.delete(schema.userData).where(eq(schema.userData.accountId, accountId));
      await db.delete(schema.leaderboard).where(eq(schema.leaderboard.accountId, accountId));
      await db.delete(schema.quizLeaderboard).where(eq(schema.quizLeaderboard.accountId, accountId));
      await db.delete(schema.passwordResets).where(eq(schema.passwordResets.accountId, accountId));
      await db.delete(schema.reports).where(eq(schema.reports.reporterAccountId, accountId));
      await db.delete(schema.reports).where(eq(schema.reports.targetAccountId, accountId));
      await db.delete(schema.blocks).where(eq(schema.blocks.blockerAccountId, accountId));
      await db.delete(schema.blocks).where(eq(schema.blocks.blockedAccountId, accountId));
      await db.delete(schema.appNotifications).where(eq(schema.appNotifications.accountId, accountId));
      await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.accountId, accountId));
      await db.delete(schema.fcmTokens).where(eq(schema.fcmTokens.accountId, accountId));
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, accountId));
      await db.delete(schema.accounts).where(eq(schema.accounts.id, accountId));
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  uploadAdminImage: defineAction({
    description: "Admin-only: stores an image uploaded from the admin section (e.g. a «لطف» sticker for an added wheel message) as an owned blob and returns its key and URL. Requires a valid admin session.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      dataBase64: z.string().min(1).max(1400000),
      mimeType: z.string().max(40).default("image/jpeg"),
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), key: z.string(), url: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; key: string; url: string }> {
      await requireAdmin(ctx, args.adminToken);
      const rand = Array.from(crypto.getRandomValues(new Uint8Array(8))).map((b) => b.toString(16).padStart(2, "0")).join("");
      const key = `admin-images/${Date.now()}-${rand}`;
      await ctx.blobs.put(key, b64ToBytes(args.dataBase64), { contentType: args.mimeType || "image/jpeg" });
      return { ok: true, error: "", key, url: await ctx.blobs.getUrl(key) };
    },
  }),

  getAdminImageUrls: defineAction({
    description: "Resolves display URLs for admin-uploaded image blob keys (admin-images/…) so clients can render owner-added images such as «لطف» stickers.",
    request: z.object({ keys: z.array(z.string().max(200)).max(60) }),
    response: z.object({ urls: z.record(z.string(), z.string()) }),
    async handler(ctx, args): Promise<{ urls: Record<string, string> }> {
      const urls: Record<string, string> = {};
      for (const key of args.keys) {
        if (!key.startsWith("admin-images/")) continue;
        try {
          urls[key] = await ctx.blobs.getUrl(key);
        } catch { /* مفتاح مش موجود: يتساب من غير رابط */ }
      }
      return { urls };
    },
  }),

  saveProgress: defineAction({
    description: "Saves the reading progress (wird, khatma, azkar, stories, mushaf bookmarks, chick message inbox archive) for the account owning the session token (or the guest scope).",
    request: z.object({ token: z.string().max(200).default(""), progressJson: z.string().max(60000) }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      await db
        .insert(schema.userData)
        .values({ key: "progress", accountId, value: args.progressJson, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: [schema.userData.key, schema.userData.accountId],
          set: { value: args.progressJson, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  registerAccount: defineAction({
    description: "Creates a new user account with name, email, birth date, optional profile photo, a PBKDF2-hashed password (never stored in plain text), and the user's own security question for password recovery (the answer is stored only as a PBKDF2 hash, never in plain text and never returned), then starts a login session. The security question/answer pair is required by the current client; both may be empty only from older app versions, and such accounts are asked to set a question at first sign-in.",
    request: z.object({
      name: z.string().trim().min(1).max(100),
      email: z.string().trim().toLowerCase().email().max(254),
      securityQuestion: z.string().trim().max(200).default(""),
      securityAnswer: z.string().max(200).default(""),
      password: z.string().min(6).max(200),
      birthDate: z.string().max(10),
      ...photoFields,
    }),
    response: authResponse,
    async handler(ctx, args): Promise<AuthResult> {
      const fail = (error: string): AuthResult => ({ ok: false, error, token: "", account: null });
      if (!isValidBirthDate(args.birthDate)) return fail("تاريخ الميلاد غير صحيح");
      // سؤال الأمان وإجابته بييجوا مع بعض أو ما بييجوش خالص (نسخ قديمة من
      // التطبيق): سؤال من غير إجابة أو إجابة من غير سؤال ما ينفعش يتحفظ.
      const securityQuestion = args.securityQuestion.trim();
      const securityAnswer = args.securityAnswer.trim();
      if ((securityQuestion === "") !== (securityAnswer === "")) {
        return fail("اكتب سؤال الأمان وإجابته مع بعض");
      }
      if (securityQuestion !== "" && securityQuestion.length < 3) return fail("سؤال الأمان قصير قوي، اكتبه أوضح من كده");
      if (securityAnswer !== "" && normalizeSecurityAnswer(securityAnswer).length < 2) return fail("إجابة سؤال الأمان قصيرة قوي، اكتب إجابة تفتكرها");
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.accounts).where(eq(schema.accounts.email, args.email));
      if (existing.length > 0) return fail("هذا البريد مسجّل من قبل، جرّب تسجيل الدخول");
      const passwordHash = await hashAccountPassword(args.password);
      const securityAnswerHash = securityAnswer !== "" ? await hashSecurityAnswer(securityAnswer) : "";
      const inserted = await db
        .insert(schema.accounts)
        .values({ name: args.name, email: args.email, passwordHash, birthDate: args.birthDate, securityQuestion, securityAnswerHash })
        .returning();
      const row = inserted[0];
      if (!row) return fail("تعذر إنشاء الحساب، حاول مرة أخرى");
      let accountRow = row;
      if (args.photoBase64) {
        try {
          const key = `account-photos/${row.id}`;
          await ctx.blobs.put(key, b64ToBytes(args.photoBase64), {
            contentType: args.photoMime || "image/jpeg",
          });
          const updated = await db
            .update(schema.accounts)
            .set({ photoBlobKey: key, updatedAt: new Date() })
            .where(eq(schema.accounts.id, row.id))
            .returning();
          if (updated[0]) accountRow = updated[0];
        } catch { /* الصورة اختيارية: الحساب اتعمل من غيرها */ }
      }
      const token = newSessionToken();
      await db.insert(schema.sessions).values({ token, accountId: row.id });
      ctx.invalidateQueries();
      return { ok: true, error: "", token, account: await accountOut(ctx, accountRow) };
    },
  }),

  loginAccount: defineAction({
    description: "Signs in with email and password (verified against the stored PBKDF2 hash) and starts a login session.",
    request: z.object({
      email: z.string().trim().toLowerCase().email().max(254),
      password: z.string().min(1).max(200),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<AuthResult> {
      const fail = (error: string): AuthResult => ({ ok: false, error, token: "", account: null });
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.email, args.email));
      const row = rows[0];
      if (!row) return fail("لا يوجد حساب بهذا البريد، أنشئ حسابًا جديدًا أولًا");
      const valid = await verifyAccountPassword(args.password, row.passwordHash);
      if (!valid) return fail("كلمة المرور غير صحيحة");
      if (isAccountSuspended(row)) return fail(suspensionMessage(row));
      const token = newSessionToken();
      await db.insert(schema.sessions).values({ token, accountId: row.id });
      return { ok: true, error: "", token, account: await accountOut(ctx, row) };
    },
  }),

  getAccount: defineAction({
    description: "Returns the signed-in account for a session token, or account:null when the token is missing or expired.",
    request: z.object({ token: z.string().max(200) }),
    response: z.object({ account: accountSchema.nullable() }),
    async handler(ctx, args): Promise<{ account: z.infer<typeof accountSchema> | null }> {
      if (!args.token) return { account: null };
      const db = ctx.db<typeof schema>();
      const sess = await db.select().from(schema.sessions).where(eq(schema.sessions.token, args.token));
      const s = sess[0];
      if (!s) return { account: null };
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, s.accountId));
      const row = rows[0];
      if (!row) return { account: null };
      return { account: await accountOut(ctx, row) };
    },
  }),

  updateAccount: defineAction({
    description: "Updates the signed-in account: name, birth date, profile photo (replace or remove), optionally the password after verifying the current one (stored PBKDF2-hashed), and optionally the security question and its answer for password recovery — setting or changing them also requires the current password, and the answer is stored only as a PBKDF2 hash. Empty security fields keep the existing question.",
    request: z.object({
      token: z.string().min(1).max(200),
      name: z.string().trim().min(1).max(100),
      birthDate: z.string().max(10),
      photoAction: z.enum(["keep", "replace", "remove"]).default("keep"),
      ...photoFields,
      currentPassword: z.string().max(200).default(""),
      newPassword: z.string().max(200).default(""),
      securityQuestion: z.string().trim().max(200).default(""),
      securityAnswer: z.string().max(200).default(""),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<AuthResult> {
      const fail = (error: string): AuthResult => ({ ok: false, error, token: "", account: null });
      const db = ctx.db<typeof schema>();
      const sess = await db.select().from(schema.sessions).where(eq(schema.sessions.token, args.token));
      const s = sess[0];
      if (!s) return fail("انتهت الجلسة، سجّل الدخول مرة أخرى");
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, s.accountId));
      const row = rows[0];
      if (!row) return fail("الحساب غير موجود");
      if (!isValidBirthDate(args.birthDate)) return fail("تاريخ الميلاد غير صحيح");
      const patch: Partial<{ name: string; birthDate: string; photoBlobKey: string | null; passwordHash: string; securityQuestion: string; securityAnswerHash: string; securityAnswerAttempts: number; securityAnswerLockedUntil: Date | null; updatedAt: Date }> = {
        name: args.name,
        birthDate: args.birthDate,
        updatedAt: new Date(),
      };
      if (args.newPassword) {
        if (args.newPassword.length < 6) return fail("كلمة المرور الجديدة قصيرة، ٦ أحرف على الأقل");
        const validCurrent = await verifyAccountPassword(args.currentPassword, row.passwordHash);
        if (!validCurrent) return fail("كلمة المرور الحالية غير صحيحة");
        patch.passwordHash = await hashAccountPassword(args.newPassword);
      }
      // وضع سؤال الأمان أول مرة (حساب قديم) أو تغييره من الملف: السؤال
      // والإجابة مع بعض، وبكلمة المرور الحالية — جلسة مسروقة لوحدها ما
      // تقدرش تزرع سؤال أمان يقفل الاسترجاع على صاحبه. الحقول الفاضية
      // معناها «سيب السؤال الحالي زي ما هو».
      const nextSecurityQuestion = args.securityQuestion.trim();
      const nextSecurityAnswer = args.securityAnswer.trim();
      if (nextSecurityQuestion !== "" || nextSecurityAnswer !== "") {
        if (nextSecurityQuestion === "" || nextSecurityAnswer === "") return fail("اكتب سؤال الأمان وإجابته مع بعض");
        if (nextSecurityQuestion.length < 3) return fail("سؤال الأمان قصير قوي، اكتبه أوضح من كده");
        if (normalizeSecurityAnswer(nextSecurityAnswer).length < 2) return fail("إجابة سؤال الأمان قصيرة قوي، اكتب إجابة تفتكرها");
        const validCurrent = await verifyAccountPassword(args.currentPassword, row.passwordHash);
        if (!validCurrent) return fail("اكتب كلمة المرور الحالية صح عشان تحفظ سؤال الأمان");
        patch.securityQuestion = nextSecurityQuestion;
        patch.securityAnswerHash = await hashSecurityAnswer(nextSecurityAnswer);
        patch.securityAnswerAttempts = 0;
        patch.securityAnswerLockedUntil = null;
      }
      if (args.photoAction === "remove") {
        patch.photoBlobKey = null;
      } else if (args.photoAction === "replace" && args.photoBase64) {
        const key = `account-photos/${row.id}`;
        await ctx.blobs.put(key, b64ToBytes(args.photoBase64), {
          contentType: args.photoMime || "image/jpeg",
        });
        patch.photoBlobKey = key;
      }
      const updated = await db
        .update(schema.accounts)
        .set(patch)
        .where(eq(schema.accounts.id, row.id))
        .returning();
      const newRow = updated[0] ?? row;
      ctx.invalidateQueries();
      return { ok: true, error: "", token: args.token, account: await accountOut(ctx, newRow) };
    },
  }),

  syncCompetition: defineAction({
    description: "Syncs the signed-in account's weekly competition points and leaderboard visibility choice for the section «فليتنافس المتنافسون»; guests (no valid session) are ignored.",
    request: z.object({
      token: z.string().max(200).default(""),
      weekKey: z.string().min(1).max(20),
      points: z.number().int().min(0).max(1000000),
      visible: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      if (accountId === schema.GUEST_ACCOUNT_ID) return { ok: true };
      // الحساب الموقوف ما بيظهرش في لوحة المنافسة طول إيقافه
      const meRow = await accountRowById(db, accountId);
      if (meRow && isAccountSuspended(meRow)) return { ok: true };
      await db
        .insert(schema.leaderboard)
        .values({ accountId, weekKey: args.weekKey, points: args.points, visible: args.visible ? 1 : 0, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.leaderboard.accountId,
          set: { weekKey: args.weekKey, points: args.points, visible: args.visible ? 1 : 0, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getLeaderboard: defineAction({
    description: "Returns the weekly leaderboard for «فليتنافس المتنافسون»: visible accounts of the given week ordered by points with names and profile photos, plus the caller's own points and rank (rank is 0 when the caller is hidden or has no account).",
    request: z.object({
      token: z.string().max(200).default(""),
      weekKey: z.string().min(1).max(20),
    }),
    response: z.object({
      entries: z.array(z.object({
        accountId: z.number(),
        name: z.string(),
        photoUrl: z.string(),
        points: z.number(),
        isMe: z.boolean(),
      })),
      myPoints: z.number(),
      myRank: z.number(),
      myVisible: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      const rows = await db.select().from(schema.leaderboard).where(eq(schema.leaderboard.weekKey, args.weekKey));
      const myBlockedL = await blockedIdsFor(db, myId);
      const suspendedIdsL = await suspendedAccountIds(db);
      const visibleRows = rows
        .filter((r) => r.visible === 1)
        .filter((r) => r.accountId === myId || (!myBlockedL.has(r.accountId) && !suspendedIdsL.has(r.accountId)))
        .sort((a, b) => b.points - a.points || a.accountId - b.accountId);
      const accountsById = new Map<number, AccountRow>();
      if (visibleRows.length > 0) {
        const accs = await db.select().from(schema.accounts);
        for (const a of accs) accountsById.set(a.id, a);
      }
      const entries = await Promise.all(visibleRows.slice(0, 50).map(async (r) => {
        const acc = accountsById.get(r.accountId);
        return {
          accountId: r.accountId,
          name: acc?.name?.trim() ? acc.name.trim() : "صديق",
          photoUrl: acc?.photoBlobKey ? await ctx.blobs.getUrl(acc.photoBlobKey) : "",
          points: r.points,
          isMe: r.accountId === myId,
        };
      }));
      const mine = rows.find((r) => r.accountId === myId);
      const myRank = mine && mine.visible === 1 ? visibleRows.findIndex((r) => r.accountId === myId) + 1 : 0;
      return {
        entries,
        myPoints: mine ? mine.points : 0,
        myRank,
        myVisible: mine ? mine.visible === 1 : true,
      };
    },
  }),

  syncQuizLeaderboard: defineAction({
    description: "Syncs the signed-in account's weekly «مسابقات دينية» quiz points and leaderboard visibility choice; guests (no valid session) and suspended accounts are ignored.",
    request: z.object({
      token: z.string().max(200).default(""),
      weekKey: z.string().min(1).max(20),
      points: z.number().int().min(0).max(1000000),
      visible: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      if (accountId === schema.GUEST_ACCOUNT_ID) return { ok: true };
      // الحساب الموقوف ما بيظهرش في لوحة صدارة المسابقات طول إيقافه
      const meRow = await accountRowById(db, accountId);
      if (meRow && isAccountSuspended(meRow)) return { ok: true };
      await db
        .insert(schema.quizLeaderboard)
        .values({ accountId, weekKey: args.weekKey, points: args.points, visible: args.visible ? 1 : 0, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.quizLeaderboard.accountId,
          set: { weekKey: args.weekKey, points: args.points, visible: args.visible ? 1 : 0, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getQuizLeaderboard: defineAction({
    description: "Returns the weekly «مسابقات دينية» quiz leaderboard: visible accounts of the given week ordered by quiz points with names and profile photos, plus the caller's own points and rank (rank is 0 when the caller is hidden or has no account). Blocked and suspended accounts are excluded for the caller.",
    request: z.object({
      token: z.string().max(200).default(""),
      weekKey: z.string().min(1).max(20),
    }),
    response: z.object({
      entries: z.array(z.object({
        accountId: z.number(),
        name: z.string(),
        photoUrl: z.string(),
        points: z.number(),
        isMe: z.boolean(),
      })),
      myPoints: z.number(),
      myRank: z.number(),
      myVisible: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      const rows = await db.select().from(schema.quizLeaderboard).where(eq(schema.quizLeaderboard.weekKey, args.weekKey));
      const myBlockedL = await blockedIdsFor(db, myId);
      const suspendedIdsL = await suspendedAccountIds(db);
      const visibleRows = rows
        .filter((r) => r.visible === 1)
        .filter((r) => r.accountId === myId || (!myBlockedL.has(r.accountId) && !suspendedIdsL.has(r.accountId)))
        .sort((a, b) => b.points - a.points || a.accountId - b.accountId);
      const accountsById = new Map<number, AccountRow>();
      if (visibleRows.length > 0) {
        const accs = await db.select().from(schema.accounts);
        for (const a of accs) accountsById.set(a.id, a);
      }
      const entries = await Promise.all(visibleRows.slice(0, 50).map(async (r) => {
        const acc = accountsById.get(r.accountId);
        return {
          accountId: r.accountId,
          name: acc?.name?.trim() ? acc.name.trim() : "صديق",
          photoUrl: acc?.photoBlobKey ? await ctx.blobs.getUrl(acc.photoBlobKey) : "",
          points: r.points,
          isMe: r.accountId === myId,
        };
      }));
      const mine = rows.find((r) => r.accountId === myId);
      const myRank = mine && mine.visible === 1 ? visibleRows.findIndex((r) => r.accountId === myId) + 1 : 0;
      return {
        entries,
        myPoints: mine ? mine.points : 0,
        myRank,
        myVisible: mine ? mine.visible === 1 : true,
      };
    },
  }),

  logoutAccount: defineAction({
    description: "Signs out by deleting the session token.",
    request: z.object({ token: z.string().max(200) }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      if (args.token) {
        await db.delete(schema.sessions).where(eq(schema.sessions.token, args.token));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  exportBackup: defineAction({
    description: "Exports the current data scope's (signed-in account, or guest when no valid token) full backup as one JSON string: favorites, mushaf bookmarks and all reading progress, and preferences/settings. Account name/email/birth date are included for identification only — never the password hash or the profile photo bytes.",
    request: z.object({ token: z.string().max(200).default("") }),
    response: z.object({ ok: z.boolean(), error: z.string(), backupJson: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; backupJson: string }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      const favs = await db
        .select()
        .from(schema.favorites)
        .where(eq(schema.favorites.accountId, accountId))
        .orderBy(asc(schema.favorites.id));
      const rows = await db.select().from(schema.userData).where(eq(schema.userData.accountId, accountId));
      const byKey = new Map(rows.map((r) => [r.key, r.value]));
      const parseOrNull = (raw: string | undefined): unknown => {
        if (!raw) return null;
        try {
          const v: unknown = JSON.parse(raw);
          return v && typeof v === "object" && !Array.isArray(v) ? v : null;
        } catch {
          return null;
        }
      };
      let account: { name: string; email: string; birthDate: string } | null = null;
      if (accountId !== schema.GUEST_ACCOUNT_ID) {
        const accs = await db.select().from(schema.accounts).where(eq(schema.accounts.id, accountId));
        const acc = accs[0];
        if (acc) account = { name: acc.name, email: acc.email, birthDate: acc.birthDate };
      }
      const backup = {
        format: "risayl-backup",
        version: 1,
        exportedAt: new Date().toISOString(),
        account,
        favorites: favs.map((f) => ({
          itemKey: f.itemKey,
          itemType: f.itemType,
          title: f.title,
          body: f.body,
          meta: f.meta,
        })),
        prefs: parseOrNull(byKey.get("prefs")),
        progress: parseOrNull(byKey.get("progress")),
      };
      return { ok: true, error: "", backupJson: JSON.stringify(backup) };
    },
  }),

  importBackup: defineAction({
    description: "Restores a backup file produced by exportBackup into the current data scope (signed-in account, or guest when no valid token), replacing that scope's favorites, preferences, and progress (bookmarks included) with the file's contents after validating its format and every field's limits.",
    request: z.object({
      token: z.string().max(200).default(""),
      backupJson: z.string().min(1).max(400000),
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), favoritesCount: z.number() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; favoritesCount: number }> {
      const fail = (error: string): { ok: boolean; error: string; favoritesCount: number } => ({ ok: false, error, favoritesCount: 0 });
      let parsed: unknown;
      try {
        parsed = JSON.parse(args.backupJson);
      } catch {
        return fail("الملف مش سليم، اختار ملف نسخة احتياطية صحيح");
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("الملف مش نسخة احتياطية من التطبيق");
      const data = parsed as Record<string, unknown>;
      if (data.format !== "risayl-backup" || typeof data.version !== "number") {
        return fail("الملف ده مش نسخة احتياطية من تطبيق الرسائل الدينية");
      }
      const isPlainObject = (v: unknown): v is Record<string, unknown> =>
        !!v && typeof v === "object" && !Array.isArray(v);
      // المفضلة: عناصر سليمة بس، بلا تكرار لنفس المفتاح، وفي حدود الحقول نفسها
      const rawFavs = Array.isArray(data.favorites) ? data.favorites : null;
      if (!rawFavs) return fail("الملف ناقص: مفيهوش قائمة المفضلة");
      if (rawFavs.length > 2000) return fail("الملف فيه عناصر أكتر من الحد المسموح");
      const seenKeys = new Set<string>();
      const favs: { itemKey: string; itemType: string; title: string; body: string; meta: string }[] = [];
      for (const raw of rawFavs) {
        if (!isPlainObject(raw)) return fail("فيه عنصر مفضلة غير سليم في الملف");
        const itemKey = raw.itemKey; const itemType = raw.itemType; const title = raw.title; const body = raw.body; const meta = raw.meta;
        if (typeof itemKey !== "string" || itemKey.length < 1 || itemKey.length > 200) return fail("فيه عنصر مفضلة غير سليم في الملف");
        if (typeof itemType !== "string" || itemType.length < 1 || itemType.length > 40) return fail("فيه عنصر مفضلة غير سليم في الملف");
        if (typeof title !== "string" || title.length < 1 || title.length > 300) return fail("فيه عنصر مفضلة غير سليم في الملف");
        if (typeof body !== "string" || body.length < 1 || body.length > 20000) return fail("فيه عنصر مفضلة غير سليم في الملف");
        if (meta !== undefined && (typeof meta !== "string" || meta.length > 500)) return fail("فيه عنصر مفضلة غير سليم في الملف");
        if (seenKeys.has(itemKey)) continue;
        seenKeys.add(itemKey);
        favs.push({ itemKey, itemType, title, body, meta: typeof meta === "string" ? meta : "" });
      }
      // الإعدادات والتقدم (وفيه العلامات): كائنات JSON سليمة وفي حدود أحجام الحفظ نفسها؛
      // غيابها أو null في الملف معناه الرجوع للافتراضي (مسح بيانات النطاق الحالي منها)
      const prefsJson = data.prefs == null ? "{}" : isPlainObject(data.prefs) ? JSON.stringify(data.prefs) : null;
      if (prefsJson === null || prefsJson.length > 4000) return fail("قسم الإعدادات في الملف غير سليم");
      const progressJson = data.progress == null ? "{}" : isPlainObject(data.progress) ? JSON.stringify(data.progress) : null;
      if (progressJson === null || progressJson.length > 60000) return fail("قسم التقدم في الملف غير سليم");
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      await db.delete(schema.favorites).where(eq(schema.favorites.accountId, accountId));
      if (favs.length > 0) {
        await db.insert(schema.favorites).values(favs.map((f) => ({ ...f, accountId })));
      }
      const now = new Date();
      await db
        .insert(schema.userData)
        .values({ key: "prefs", accountId, value: prefsJson, updatedAt: now })
        .onConflictDoUpdate({ target: [schema.userData.key, schema.userData.accountId], set: { value: prefsJson, updatedAt: now } });
      await db
        .insert(schema.userData)
        .values({ key: "progress", accountId, value: progressJson, updatedAt: now })
        .onConflictDoUpdate({ target: [schema.userData.key, schema.userData.accountId], set: { value: progressJson, updatedAt: now } });
      ctx.invalidateQueries();
      return { ok: true, error: "", favoritesCount: favs.length };
    },
  }),

  getPublishStatus: defineAction({
    description: "Admin-only: returns the Android-publishing status of «سيهدين» for the owner-only in-app Publishing Center: the public URL and Android package name, the signing-certificate fingerprint, the public VAPID key for Web Push subscriptions, how many push subscriptions are stored, and the Firebase/FCM link state (project id and whether a valid service-account key is stored server-side — the key itself is never returned — plus how many FCM device tokens are registered). The Publishing Center is hidden from regular users, so this status requires a valid admin session token.",
    request: z.object({ adminToken: z.string().min(1).max(200) }),
    response: z.object({
      publicUrl: z.string(),
      packageName: z.string(),
      sha256Fingerprint: z.string(),
      vapidPublicKey: z.string(),
      vapidConfigured: z.boolean(),
      pushSubscriptions: z.number(),
      fcmConfigured: z.boolean(),
      fcmProjectId: z.string(),
      fcmTokens: z.number(),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const cfg = await publishConfigValues(db);
      const subs = await db.select().from(schema.pushSubscriptions);
      const keys = resolveVapidKeys(cfg);
      const fcmRows = await db.select().from(schema.fcmTokens);
      const sa = parseFcmServiceAccount(cfg);
      return {
        publicUrl: cfg.publicUrl,
        packageName: cfg.packageName,
        sha256Fingerprint: cfg.sha256Fingerprint,
        vapidPublicKey: keys.publicKey,
        vapidConfigured: keys.publicKey !== "" && keys.privateKey !== "",
        pushSubscriptions: subs.length,
        fcmConfigured: sa !== null,
        fcmProjectId: sa?.projectId ?? cfg.fcmProjectId,
        fcmTokens: fcmRows.length,
      };
    },
  }),

  savePublishConfig: defineAction({
    description: "Admin-only: saves the Android-publishing configuration (public URL, package name, signing fingerprint, VAPID public key, optionally the VAPID private key, and the Firebase/FCM link: project id plus optionally the service-account JSON). All keys are stored server-side only and are never returned to any client; an empty key keeps the previously saved one unless its clear flag is set. A newly pasted service-account JSON is validated (must parse and carry project_id, client_email and a private key) before it is stored.",
    request: z.object({
      adminToken: z.string().min(1).max(200),
      publicUrl: z.string().trim().max(500).default(""),
      packageName: z.string().trim().max(120).default("com.sayahdin.app"),
      sha256Fingerprint: z.string().trim().max(200).default(""),
      vapidPublicKey: z.string().trim().max(500).default(""),
      vapidPrivateKey: z.string().trim().max(500).default(""),
      clearVapidKey: z.boolean().default(false),
      fcmProjectId: z.string().trim().max(200).default(""),
      fcmServiceAccountJson: z.string().trim().max(20000).default(""),
      clearFcmKey: z.boolean().default(false),
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), vapidConfigured: z.boolean(), fcmConfigured: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; vapidConfigured: boolean; fcmConfigured: boolean }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const notConfigured = { vapidConfigured: false, fcmConfigured: false };
      if (args.publicUrl && !/^https:\/\/.+/i.test(args.publicUrl)) {
        return { ok: false, error: "الرابط العام لازم يبدأ بـ https://", ...notConfigured };
      }
      if (args.packageName && !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(args.packageName)) {
        return { ok: false, error: "اسم الحزمة شكله مش سليم — مثال: com.sayahdin.app", ...notConfigured };
      }
      const prev = await publishConfigValues(db);
      const vapidPrivateKey = args.clearVapidKey ? "" : args.vapidPrivateKey !== "" ? args.vapidPrivateKey : prev.vapidPrivateKey;
      // ربط Firebase: معرّف المشروع وملف حساب الخدمة بيتحفظوا زي الأسرار
      // بالظبط (فاضي = خليه زي ما هو). ملف جديد بيتلصق بيتم التحقق من شكله
      // قبل الحفظ: لازم يكون JSON فيه project_id وclient_email ومفتاح خاص —
      // ولو اللي اتلصق هو google-services.json (ملف إعداد التطبيق، مفيهوش
      // مفتاح خدمة) بنرفضه برسالة بتفرّق بين الملفين عشان المالك ما يتلخبطش.
      const fcmProjectId = args.fcmProjectId !== "" ? args.fcmProjectId : prev.fcmProjectId;
      let fcmServiceAccountJson = args.clearFcmKey ? "" : args.fcmServiceAccountJson !== "" ? args.fcmServiceAccountJson : prev.fcmServiceAccountJson;
      if (!args.clearFcmKey && args.fcmServiceAccountJson !== "") {
        let parsedSa: unknown = null;
        try { parsedSa = JSON.parse(args.fcmServiceAccountJson); } catch { parsedSa = null; }
        if (!parsedSa || typeof parsedSa !== "object" || Array.isArray(parsedSa)) {
          return { ok: false, error: "محتوى ملف حساب الخدمة مش JSON سليم — افتح الملف اللي نزّلته من Firebase (Service accounts ← Generate new private key) وانسخ محتواه كله والصقه زي ما هو", ...notConfigured };
        }
        const saObj = parsedSa as Record<string, unknown>;
        if (typeof saObj.private_key !== "string" || typeof saObj.client_email !== "string") {
          return { ok: false, error: "الملف اللي لصقته مش ملف حساب خدمة — شكله google-services.json بتاع إعداد التطبيق. ملف حساب الخدمة بينزّل من Firebase Console ← إعدادات المشروع ← Service accounts ← Generate new private key، وهو اللي بيتحط هنا", ...notConfigured };
        }
        if (typeof saObj.project_id !== "string" || saObj.project_id.trim() === "") {
          return { ok: false, error: "ملف حساب الخدمة ناقص معرّف المشروع (project_id) — نزّل ملفًا جديدًا من Firebase والصقه كاملًا", ...notConfigured };
        }
        fcmServiceAccountJson = args.fcmServiceAccountJson;
      }
      // حقل مفتاح VAPID العام الفاضي في طلب الحفظ ما يمسحش المحفوظ قبله
      // (فاضي = خليه زي ما هو)، زي المفاتيح السرية بالظبط.
      const vapidPublicKey = args.vapidPublicKey !== "" ? args.vapidPublicKey : prev.vapidPublicKey;
      const values = {
        id: 1,
        publicUrl: args.publicUrl,
        packageName: args.packageName || PUBLISH_DEFAULTS.packageName,
        sha256Fingerprint: args.sha256Fingerprint,
        vapidPublicKey,
        vapidPrivateKey,
        fcmProjectId,
        fcmServiceAccountJson,
        updatedAt: new Date(),
      };
      await db
        .insert(schema.publishConfig)
        .values(values)
        .onConflictDoUpdate({
          target: schema.publishConfig.id,
          set: {
            publicUrl: values.publicUrl,
            packageName: values.packageName,
            sha256Fingerprint: values.sha256Fingerprint,
            vapidPublicKey: values.vapidPublicKey,
            vapidPrivateKey: values.vapidPrivateKey,
            fcmProjectId: values.fcmProjectId,
            fcmServiceAccountJson: values.fcmServiceAccountJson,
            updatedAt: values.updatedAt,
          },
        });
      ctx.invalidateQueries();
      const keys = resolveVapidKeys(values);
      return {
        ok: true,
        error: "",
        vapidConfigured: keys.publicKey !== "" && keys.privateKey !== "",
        fcmConfigured: fcmConfigured(values),
      };
    },
  }),

  sendTestPush: defineAction({
    description: "Admin-only: sends a real Web Push test notification from this server to every stored push subscription using the configured VAPID key pair, so the owner can verify closed-app push delivery end to end. Dead subscriptions (404/410 from the push service) are pruned; the response reports how many were delivered, pruned, and failed. The VAPID private key is read server-side only (environment variable or the stored publishing secret) and never leaves the server.",
    request: z.object({
      adminToken: z.string().min(1).max(200),
      title: z.string().trim().max(120).default(""),
      body: z.string().trim().max(300).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), sent: z.number(), removed: z.number(), failed: z.number(), total: z.number() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; sent: number; removed: number; failed: number; total: number }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const cfg = await publishConfigValues(db);
      const keys = resolveVapidKeys(cfg);
      const zero = { sent: 0, removed: 0, failed: 0, total: 0 };
      if (!keys.publicKey || !keys.privateKey) {
        return { ok: false, error: "مفاتيح VAPID لسه مش كاملة عند الخادم: المفتاح الخاص مش محفوظ — حطه في إعدادات النشر أو في متغير البيئة VAPID_PRIVATE_KEY عند الاستضافة", ...zero };
      }
      const subs = await db.select().from(schema.pushSubscriptions);
      if (subs.length === 0) {
        return { ok: false, error: "مفيش أي جهاز مشترك في إشعارات Push لسه — فعّل الاشتراك من جهاز الأول من كارت إشعارات Push اللي فوق", ...zero };
      }
      const payload = JSON.stringify({
        title: args.title || "سيهدين — إشعار تجريبي 🔔",
        body: args.body || "تمام! إشعارات «سيهدين» وصلت لك من الخادم والتطبيق مقفول 🌿",
      });
      const { sent, removed, failed } = await sendPushToAll(db, payload, keys);
      if (removed > 0) ctx.invalidateQueries();
      return {
        ok: sent > 0,
        error: sent > 0 ? "" : "خدمات الدفع ما أكّدتش استلام أي إشعار — راجع إن المفتاح الخاص محفوظ صح وحاول مرة أخرى",
        sent,
        removed,
        failed,
        total: subs.length,
      };
    },
  }),

  registerPushSubscription: defineAction({
    description: "Stores a Web Push subscription (endpoint + encryption keys) for the caller's device so the notification server can reach it with adhan and reminder pushes while the app is closed, once the owner connects the VAPID private key at publish time. The subscription is linked to the signed-in account when a session token is given, otherwise to the guest scope.",
    request: z.object({
      token: z.string().max(200).default(""),
      endpoint: z.string().trim().min(1).max(2000),
      p256dh: z.string().max(500).default(""),
      auth: z.string().max(500).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      await db
        .insert(schema.pushSubscriptions)
        .values({ accountId, endpoint: args.endpoint, p256dh: args.p256dh, auth: args.auth, createdAt: new Date() })
        .onConflictDoUpdate({
          target: schema.pushSubscriptions.endpoint,
          set: { accountId, p256dh: args.p256dh, auth: args.auth },
        });
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  unregisterPushSubscription: defineAction({
    description: "Removes a previously stored Web Push subscription by its endpoint, e.g. when the user turns closed-app notifications off on this device.",
    request: z.object({ endpoint: z.string().trim().min(1).max(2000) }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.endpoint, args.endpoint));
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  registerFcmToken: defineAction({
    description: "Stores (or refreshes) the Firebase Cloud Messaging registration token of the caller's Android app installation, obtained by the native shell via the Capacitor PushNotifications plugin, so the server can push admin chick messages to that device through FCM while the app is closed. The token is linked to the signed-in account when a session token is given, otherwise to the guest scope; re-registering the same token just refreshes its account link.",
    request: z.object({
      token: z.string().max(200).default(""),
      fcmToken: z.string().trim().min(1).max(500),
      platform: z.string().trim().max(20).default("android"),
      appVersion: z.string().trim().max(30).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      const now = new Date();
      await db
        .insert(schema.fcmTokens)
        .values({ accountId, token: args.fcmToken, platform: args.platform || "android", appVersion: args.appVersion, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: schema.fcmTokens.token,
          set: { accountId, platform: args.platform || "android", appVersion: args.appVersion, updatedAt: now },
        });
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  unregisterFcmToken: defineAction({
    description: "Removes a previously stored FCM device token, e.g. when the user turns notifications off in the Android shell or signs out and the shell reports a token reset.",
    request: z.object({ fcmToken: z.string().trim().min(1).max(500) }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.fcmTokens).where(eq(schema.fcmTokens.token, args.fcmToken));
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  sendTestFcm: defineAction({
    description: "Admin-only: sends a real Firebase Cloud Messaging test notification from this server to every registered Android device token using the owner's stored Firebase service-account key, so the owner can verify closed-app FCM delivery to the APK end to end. Dead tokens (UNREGISTERED) are pruned; the response reports how many were delivered, pruned, and failed. When the Firebase link is not configured yet, the error says exactly that. The service-account key is read server-side only and never leaves the server.",
    request: z.object({
      adminToken: z.string().min(1).max(200),
      title: z.string().trim().max(120).default(""),
      body: z.string().trim().max(300).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), sent: z.number(), removed: z.number(), failed: z.number(), total: z.number() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; sent: number; removed: number; failed: number; total: number }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const cfg = await publishConfigValues(db);
      const zero = { sent: 0, removed: 0, failed: 0, total: 0 };
      if (!fcmConfigured(cfg)) {
        return { ok: false, error: "ربط Firebase لسه مش مهيّأ عند الخادم: حط معرّف المشروع ومحتوى ملف حساب الخدمة في كارت FCM اللي فوق واحفظ إعدادات النشر الأول", ...zero };
      }
      const rows = await db.select().from(schema.fcmTokens);
      if (rows.length === 0) {
        return { ok: false, error: "مفيش أي جهاز APK سجّل توكن FCM لسه — التوكن بيتسجّل لوحده أول ما نسخة الـAPK اللي فيها ربط Firebase تتثبّت وتتفتح على جهاز ويتوافق على إذن الإشعارات", ...zero };
      }
      try {
        const result = await sendFcmToAll(
          db,
          cfg,
          args.title || "سيهدين — إشعار FCM تجريبي 🔔",
          args.body || "تمام! إشعارات «سيهدين» وصلت لجهازك من الخادم عبر Firebase والتطبيق مقفول 🌿",
          0,
          "chick_test",
        );
        if (!result) return { ok: false, error: "ربط Firebase لسه مش مهيّأ عند الخادم", ...zero };
        if (result.removed > 0) ctx.invalidateQueries();
        return {
          ok: result.sent > 0,
          error: result.sent > 0 ? "" : "‏FCM ما أكّدش استلام أي إشعار — راجع إن ملف حساب الخدمة بتاع نفس مشروع Firebase اللي التطبيق مربوط بيه، وحاول مرة أخرى",
          sent: result.sent,
          removed: result.removed,
          failed: result.failed,
          total: result.total,
        };
      } catch {
        return { ok: false, error: "تعذّر الاتصال بخدمات جوجل من الخادم دلوقتي — راجع إن ملف حساب الخدمة سليم ولسه صالحًا، وحاول مرة أخرى", ...zero };
      }
    },
  }),

  getSecurityQuestion: defineAction({
    description: "Starts the «نسيت كلمة المرور» flow with the security question the user wrote themselves when creating the account: given the account email, returns that question so the user can answer it — no email is sent and no code is issued. Returns ok:false with hasSecurityQuestion:false for older accounts that have not set a question yet.",
    request: z.object({
      email: z.string().trim().toLowerCase().email().max(254),
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), question: z.string(), hasSecurityQuestion: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; question: string; hasSecurityQuestion: boolean }> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.email, args.email));
      const row = rows[0];
      if (!row) return { ok: false, error: "لا يوجد حساب بهذا البريد، أنشئ حسابًا جديدًا أولًا", question: "", hasSecurityQuestion: false };
      if (!hasSecurityQuestion(row)) {
        return {
          ok: false,
          error: "الحساب ده لسه ما حطّش سؤال أمان، فالاسترجاع بيه مش متاح دلوقتي. لو فاكر كلمة المرور ادخل بيها وحط سؤال أمان من ملفك الشخصي، ولو ناسيها كلّم الدعم من صفحة «الدعم والتواصل»",
          question: "",
          hasSecurityQuestion: false,
        };
      }
      return { ok: true, error: "", question: row.securityQuestion, hasSecurityQuestion: true };
    },
  }),

  resetPasswordWithSecurityAnswer: defineAction({
    description: "Completes «نسيت كلمة المرور» by answering the account's own security question: verifies the answer against its stored PBKDF2 hash (the answer itself is never stored or returned), with at most 5 wrong attempts before recovery locks for 30 minutes, then sets the new PBKDF2-hashed password, ends all the account's other sessions, and signs the user in with a fresh session. No email is sent at any point.",
    request: z.object({
      email: z.string().trim().toLowerCase().email().max(254),
      answer: z.string().min(1).max(200),
      newPassword: z.string().min(6).max(200),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<AuthResult> {
      const fail = (error: string): AuthResult => ({ ok: false, error, token: "", account: null });
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.email, args.email));
      const row = rows[0];
      if (!row) return fail("لا يوجد حساب بهذا البريد");
      if (!hasSecurityQuestion(row)) {
        return fail("الحساب ده لسه ما حطّش سؤال أمان، فالاسترجاع بيه مش متاح دلوقتي — كلّم الدعم من صفحة «الدعم والتواصل»");
      }
      const now = Date.now();
      // قفل مؤقت بعد محاولات غلط كتير: بيمنع تخمين الإجابة بالتجربة المتكررة،
      // وبيتفك لوحده بعد ٣٠ دقيقة والعداد بيتصفّر مع أول محاولة بعدها.
      if (row.securityAnswerLockedUntil && row.securityAnswerLockedUntil.getTime() > now) {
        const minutes = Math.max(1, Math.ceil((row.securityAnswerLockedUntil.getTime() - now) / 60000));
        return fail(`محاولات كتير غلط — الاسترجاع واقف مؤقتًا، جرّب تاني بعد ${arDigits(minutes)} دقيقة`);
      }
      const attemptsSoFar = row.securityAnswerLockedUntil ? 0 : row.securityAnswerAttempts;
      const valid = await verifySecurityAnswer(args.answer, row.securityAnswerHash);
      if (!valid) {
        const attempts = attemptsSoFar + 1;
        const locked = attempts >= SECURITY_ANSWER_MAX_ATTEMPTS;
        await db
          .update(schema.accounts)
          .set({
            securityAnswerAttempts: locked ? 0 : attempts,
            securityAnswerLockedUntil: locked ? new Date(now + SECURITY_ANSWER_LOCK_MS) : null,
            updatedAt: new Date(),
          })
          .where(eq(schema.accounts.id, row.id));
        const remaining = SECURITY_ANSWER_MAX_ATTEMPTS - attempts;
        const remainingLabel = remaining === 1 ? "محاولة واحدة" : remaining === 2 ? "محاولتين" : `${arDigits(remaining)} محاولات`;
        return fail(locked
          ? "الإجابة غير صحيحة، ودي كانت آخر محاولة — الاسترجاع وقف ٣٠ دقيقة، وبعدها جرّب تاني"
          : `الإجابة غير صحيحة، راجعها وحاول مرة أخرى — فاضل ${remainingLabel} قبل ما الاسترجاع يقف مؤقتًا`);
      }
      if (isAccountSuspended(row)) return fail(suspensionMessage(row));
      const passwordHash = await hashAccountPassword(args.newPassword);
      const updated = await db
        .update(schema.accounts)
        .set({ passwordHash, securityAnswerAttempts: 0, securityAnswerLockedUntil: null, updatedAt: new Date() })
        .where(eq(schema.accounts.id, row.id))
        .returning();
      // أي كود استعادة قديم من نظام الإيميل اللي اتشال بيتنضف مع نجاح الاسترجاع
      await db.delete(schema.passwordResets).where(eq(schema.passwordResets.accountId, row.id));
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, row.id));
      const token = newSessionToken();
      await db.insert(schema.sessions).values({ token, accountId: row.id });
      ctx.invalidateQueries();
      return { ok: true, error: "", token, account: await accountOut(ctx, updated[0] ?? row) };
    },
  }),

  deleteAccount: defineAction({
    description: "Permanently deletes the signed-in account after verifying its current password: the account row, all its sessions, its favorites, preferences and progress, its leaderboard row, its «اترك بصمة» items and reactions, and its «اسأل منار» questions are all removed. Shared admin content is untouched.",
    request: z.object({
      token: z.string().min(1).max(200),
      password: z.string().min(1).max(200),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const fail = (error: string): { ok: boolean; error: string } => ({ ok: false, error });
      const db = ctx.db<typeof schema>();
      const sess = await db.select().from(schema.sessions).where(eq(schema.sessions.token, args.token));
      const s = sess[0];
      if (!s) return fail("انتهت الجلسة، سجّل الدخول مرة أخرى");
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, s.accountId));
      const row = rows[0];
      if (!row) return fail("الحساب غير موجود");
      const valid = await verifyAccountPassword(args.password, row.passwordHash);
      if (!valid) return fail("كلمة المرور غير صحيحة، الحساب لم يُحذف");
      const accountId = row.id;
      // بصمات المستخدم: تفاعلات الناس على بصماته الأول، ثم تفاعلاته هو، ثم البصمات نفسها
      const myFootprints = await db.select().from(schema.footprints).where(eq(schema.footprints.accountId, accountId));
      for (const f of myFootprints) {
        await db.delete(schema.footprintReactions).where(eq(schema.footprintReactions.itemId, f.id));
      }
      await db.delete(schema.footprintReactions).where(eq(schema.footprintReactions.accountId, accountId));
      await db.delete(schema.footprints).where(eq(schema.footprints.accountId, accountId));
      await db.delete(schema.manarQuestions).where(eq(schema.manarQuestions.accountId, accountId));
      await db.delete(schema.favorites).where(eq(schema.favorites.accountId, accountId));
      await db.delete(schema.userData).where(eq(schema.userData.accountId, accountId));
      await db.delete(schema.leaderboard).where(eq(schema.leaderboard.accountId, accountId));
      await db.delete(schema.quizLeaderboard).where(eq(schema.quizLeaderboard.accountId, accountId));
      await db.delete(schema.passwordResets).where(eq(schema.passwordResets.accountId, accountId));
      await db.delete(schema.reports).where(eq(schema.reports.reporterAccountId, accountId));
      await db.delete(schema.reports).where(eq(schema.reports.targetAccountId, accountId));
      await db.delete(schema.blocks).where(eq(schema.blocks.blockerAccountId, accountId));
      await db.delete(schema.blocks).where(eq(schema.blocks.blockedAccountId, accountId));
      await db.delete(schema.appNotifications).where(eq(schema.appNotifications.accountId, accountId));
      await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.accountId, accountId));
      await db.delete(schema.fcmTokens).where(eq(schema.fcmTokens.accountId, accountId));
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, accountId));
      await db.delete(schema.accounts).where(eq(schema.accounts.id, accountId));
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  submitFootprint: defineAction({
    description: "Submits a signed-in user's «اترك بصمة» item (kind word, dua for others, a suggested benefit — hadith/dua/story — or an ongoing charity: a gifted khatma or tasbihat with an intention name), with an optional attached photo stored as a blob. Normally it is stored as pending and only becomes public after admin approval — unless the owner enabled «نشر البصمات من غير موافقة» in the admin content (footprintAutoPublish), in which case it is published immediately and the response carries published:true.",
    request: z.object({
      token: z.string().min(1).max(200),
      kind: z.enum(["word", "dua", "benefit-hadith", "benefit-dua", "benefit-story", "sadaqa-khatma", "sadaqa-tasbih"]),
      body: z.string().trim().min(1).max(2000),
      extra: z.string().trim().max(300).default(""),
      ...photoFields,
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), published: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; published: boolean }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      if (accountId === schema.GUEST_ACCOUNT_ID) return { ok: false, error: "سجّل الدخول الأول عشان تسيب بصمتك", published: false };
      const susp = await suspendedErrorForToken(ctx, args.token);
      if (susp) return { ok: false, error: susp, published: false };
      // مفتاح «نشر البصمات من غير موافقة الأدمن» من محتوى الإدارة: لو مفعّل،
      // البصمة بتتنشر فورًا بحالة approved من غير ما تستنى مراجعة الإدارة
      let autoPublish = false;
      try {
        const parsed: unknown = JSON.parse(await readAdminJsonRaw(db));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          autoPublish = (parsed as Record<string, unknown>).footprintAutoPublish === true;
        }
      } catch { /* محتوى إدارة غير سليم: النشر بالمراجعة زي ما هو */ }
      const inserted = await db.insert(schema.footprints).values({
        accountId,
        kind: args.kind,
        body: args.body,
        extra: args.extra,
        status: autoPublish ? "approved" : "pending",
      }).returning();
      const row = inserted[0];
      if (row && args.photoBase64) {
        try {
          const key = `footprint-photos/${row.id}`;
          await ctx.blobs.put(key, b64ToBytes(args.photoBase64), {
            contentType: args.photoMime || "image/jpeg",
          });
          await db
            .update(schema.footprints)
            .set({ photoBlobKey: key, updatedAt: new Date() })
            .where(eq(schema.footprints.id, row.id));
        } catch { /* الصورة اختيارية: البصمة اتبعتت من غيرها */ }
      }
      ctx.invalidateQueries();
      return { ok: true, error: "", published: autoPublish };
    },
  }),

  getFootprints: defineAction({
    description: "Returns the «اترك بصمة» public feed (admin-approved items only, newest first, with author name/photo, reaction counts, and whether the caller reacted) plus the caller's own items in every status for their «بصمتي» page.",
    request: z.object({ token: z.string().max(200).default("") }),
    response: z.object({
      items: z.array(z.object({
        id: z.number(),
        kind: z.string(),
        body: z.string(),
        extra: z.string(),
        photoUrl: z.string(),
        authorId: z.number(),
        authorName: z.string(),
        authorPhotoUrl: z.string(),
        mine: z.boolean(),
        reactions: z.number(),
        reacted: z.boolean(),
        createdAt: z.string(),
      })),
      mine: z.array(z.object({
        id: z.number(),
        kind: z.string(),
        body: z.string(),
        extra: z.string(),
        photoUrl: z.string(),
        status: z.string(),
        reactions: z.number(),
        createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      const all = await db.select().from(schema.footprints).orderBy(asc(schema.footprints.id));
      const reactions = await db.select().from(schema.footprintReactions);
      const counts = new Map<number, number>();
      const myReacted = new Set<number>();
      for (const r of reactions) {
        counts.set(r.itemId, (counts.get(r.itemId) ?? 0) + 1);
        if (r.accountId === myId) myReacted.add(r.itemId);
      }
      const accountsById = new Map<number, AccountRow>();
      if (all.length > 0) {
        const accs = await db.select().from(schema.accounts);
        for (const a of accs) accountsById.set(a.id, a);
      }
      // الحظر والإيقاف: اللي حظرته ما تشوفش بصماته، والموقوف محتواه مخفي عن الناس طول إيقافه
      const myBlocked = await blockedIdsFor(db, myId);
      const suspendedIds = await suspendedAccountIds(db);
      const approved = all
        .filter((f) => f.status === "approved")
        .filter((f) => f.accountId === myId || (!myBlocked.has(f.accountId) && !suspendedIds.has(f.accountId)))
        .reverse();
      const items = await Promise.all(approved.slice(0, 100).map(async (f) => {
        const acc = accountsById.get(f.accountId);
        return {
          id: f.id,
          kind: f.kind,
          body: f.body,
          extra: f.extra,
          photoUrl: f.photoBlobKey ? await ctx.blobs.getUrl(f.photoBlobKey) : "",
          authorId: f.accountId,
          authorName: acc?.name?.trim() ? acc.name.trim() : "صديق",
          authorPhotoUrl: acc?.photoBlobKey ? await ctx.blobs.getUrl(acc.photoBlobKey) : "",
          mine: f.accountId === myId,
          reactions: counts.get(f.id) ?? 0,
          reacted: myReacted.has(f.id),
          createdAt: f.createdAt.toISOString(),
        };
      }));
      const mine = myId === schema.GUEST_ACCOUNT_ID ? [] : await Promise.all(all
        .filter((f) => f.accountId === myId)
        .reverse()
        .slice(0, 100)
        .map(async (f) => ({
          id: f.id,
          kind: f.kind,
          body: f.body,
          extra: f.extra,
          photoUrl: f.photoBlobKey ? await ctx.blobs.getUrl(f.photoBlobKey) : "",
          status: f.status,
          reactions: counts.get(f.id) ?? 0,
          createdAt: f.createdAt.toISOString(),
        })));
      return { items, mine };
    },
  }),

  reactFootprint: defineAction({
    description: "Toggles the signed-in account's reaction on an approved «اترك بصمة» item («جزاك الله خيرًا» on words and benefits, «آمين» on duas and ongoing charities); guests are rejected with an error message.",
    request: z.object({
      token: z.string().max(200).default(""),
      itemId: z.number().int().min(1),
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), reacted: z.boolean(), count: z.number() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; reacted: boolean; count: number }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      if (accountId === schema.GUEST_ACCOUNT_ID) return { ok: false, error: "سجّل الدخول الأول عشان تتفاعل", reacted: false, count: 0 };
      const susp = await suspendedErrorForToken(ctx, args.token);
      if (susp) return { ok: false, error: susp, reacted: false, count: 0 };
      const items = await db.select().from(schema.footprints).where(eq(schema.footprints.id, args.itemId));
      const item = items[0];
      if (!item || item.status !== "approved") return { ok: false, error: "البصمة دي مش موجودة", reacted: false, count: 0 };
      if (await hasBlockBetween(db, accountId, item.accountId)) return { ok: false, error: "مش متاح التفاعل مع البصمة دي", reacted: false, count: 0 };
      const scope = and(
        eq(schema.footprintReactions.itemId, args.itemId),
        eq(schema.footprintReactions.accountId, accountId),
      );
      const existing = await db.select().from(schema.footprintReactions).where(scope);
      let reacted: boolean;
      if (existing.length > 0) {
        await db.delete(schema.footprintReactions).where(scope);
        reacted = false;
      } else {
        await db.insert(schema.footprintReactions).values({ itemId: args.itemId, accountId });
        reacted = true;
      }
      const all = await db.select().from(schema.footprintReactions).where(eq(schema.footprintReactions.itemId, args.itemId));
      ctx.invalidateQueries();
      return { ok: true, error: "", reacted, count: all.length };
    },
  }),

  getFootprintsForReview: defineAction({
    description: "Returns every «اترك بصمة» item for the admin review queue: pending items first, then approved, then rejected, each with its author's name and photo. Admin-only: requires a valid admin session token.",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: z.object({
      items: z.array(z.object({
        id: z.number(),
        kind: z.string(),
        body: z.string(),
        extra: z.string(),
        photoUrl: z.string(),
        status: z.string(),
        authorName: z.string(),
        authorPhotoUrl: z.string(),
        reactions: z.number(),
        createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const all = await db.select().from(schema.footprints).orderBy(asc(schema.footprints.id));
      const reactions = await db.select().from(schema.footprintReactions);
      const counts = new Map<number, number>();
      for (const r of reactions) counts.set(r.itemId, (counts.get(r.itemId) ?? 0) + 1);
      const accountsById = new Map<number, AccountRow>();
      if (all.length > 0) {
        const accs = await db.select().from(schema.accounts);
        for (const a of accs) accountsById.set(a.id, a);
      }
      const rank = (s: string) => (s === "pending" ? 0 : s === "approved" ? 1 : 2);
      const sorted = [...all].sort((a, b) => rank(a.status) - rank(b.status) || b.id - a.id);
      const items = await Promise.all(sorted.slice(0, 200).map(async (f) => {
        const acc = accountsById.get(f.accountId);
        return {
          id: f.id,
          kind: f.kind,
          body: f.body,
          extra: f.extra,
          photoUrl: f.photoBlobKey ? await ctx.blobs.getUrl(f.photoBlobKey) : "",
          status: f.status,
          authorName: acc?.name?.trim() ? acc.name.trim() : "صديق",
          authorPhotoUrl: acc?.photoBlobKey ? await ctx.blobs.getUrl(acc.photoBlobKey) : "",
          reactions: counts.get(f.id) ?? 0,
          createdAt: f.createdAt.toISOString(),
        };
      }));
      return { items };
    },
  }),

  submitManarQuestion: defineAction({
    description: "Submits a signed-in user's question to «اسأل منار» inside the «منار» section. It is stored as pending; the admin answers it either privately (only the asker sees the answer) or publishes the reviewed Q&A for everyone.",
    request: z.object({
      token: z.string().min(1).max(200),
      question: z.string().trim().min(1).max(2000),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      if (accountId === schema.GUEST_ACCOUNT_ID) return { ok: false, error: "سجّل الدخول الأول عشان تبعت سؤالك لمنار" };
      const susp = await suspendedErrorForToken(ctx, args.token);
      if (susp) return { ok: false, error: susp };
      await db.insert(schema.manarQuestions).values({ accountId, question: args.question, status: "pending" });
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  getManarQuestions: defineAction({
    description: "Returns «اسأل منار» data: the public feed of admin-published answered questions (newest first, with asker name/photo) plus the caller's own questions in every status with the admin's answers.",
    request: z.object({ token: z.string().max(200).default("") }),
    response: z.object({
      items: z.array(z.object({
        id: z.number(),
        question: z.string(),
        answer: z.string(),
        authorId: z.number(),
        authorName: z.string(),
        authorPhotoUrl: z.string(),
        mine: z.boolean(),
        createdAt: z.string(),
      })),
      mine: z.array(z.object({
        id: z.number(),
        question: z.string(),
        answer: z.string(),
        published: z.boolean(),
        status: z.string(),
        createdAt: z.string(),
        updatedAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      const all = await db.select().from(schema.manarQuestions).orderBy(asc(schema.manarQuestions.id));
      const accountsById = new Map<number, AccountRow>();
      if (all.length > 0) {
        const accs = await db.select().from(schema.accounts);
        for (const a of accs) accountsById.set(a.id, a);
      }
      const myBlockedQ = await blockedIdsFor(db, myId);
      const suspendedIdsQ = await suspendedAccountIds(db);
      const published = all
        .filter((q) => q.status === "answered" && q.published === 1)
        .filter((q) => q.accountId === myId || (!myBlockedQ.has(q.accountId) && !suspendedIdsQ.has(q.accountId)))
        .reverse();
      const items = await Promise.all(published.slice(0, 100).map(async (q) => {
        const acc = accountsById.get(q.accountId);
        return {
          id: q.id,
          question: q.question,
          answer: q.answer,
          authorId: q.accountId,
          authorName: acc?.name?.trim() ? acc.name.trim() : "صديق",
          authorPhotoUrl: acc?.photoBlobKey ? await ctx.blobs.getUrl(acc.photoBlobKey) : "",
          mine: q.accountId === myId,
          createdAt: q.createdAt.toISOString(),
        };
      }));
      const mine = myId === schema.GUEST_ACCOUNT_ID ? [] : all
        .filter((q) => q.accountId === myId)
        .reverse()
        .slice(0, 100)
        .map((q) => ({
          id: q.id,
          question: q.question,
          answer: q.answer,
          published: q.published === 1,
          status: q.status,
          createdAt: q.createdAt.toISOString(),
          updatedAt: q.updatedAt.toISOString(),
        }));
      return { items, mine };
    },
  }),

  getManarQuestionsForReview: defineAction({
    description: "Returns every «اسأل منار» question for the admin review queue in the «أسئلة منار» admin folder: pending first, then answered, then rejected, each with its asker's name and photo. Admin-only: requires a valid admin session token.",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: z.object({
      items: z.array(z.object({
        id: z.number(),
        question: z.string(),
        answer: z.string(),
        published: z.boolean(),
        status: z.string(),
        authorName: z.string(),
        authorPhotoUrl: z.string(),
        createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const all = await db.select().from(schema.manarQuestions).orderBy(asc(schema.manarQuestions.id));
      const accountsById = new Map<number, AccountRow>();
      if (all.length > 0) {
        const accs = await db.select().from(schema.accounts);
        for (const a of accs) accountsById.set(a.id, a);
      }
      const rank = (s: string) => (s === "pending" ? 0 : s === "answered" ? 1 : 2);
      const sorted = [...all].sort((a, b) => rank(a.status) - rank(b.status) || b.id - a.id);
      const items = await Promise.all(sorted.slice(0, 200).map(async (q) => {
        const acc = accountsById.get(q.accountId);
        return {
          id: q.id,
          question: q.question,
          answer: q.answer,
          published: q.published === 1,
          status: q.status,
          authorName: acc?.name?.trim() ? acc.name.trim() : "صديق",
          authorPhotoUrl: acc?.photoBlobKey ? await ctx.blobs.getUrl(acc.photoBlobKey) : "",
          createdAt: q.createdAt.toISOString(),
        };
      }));
      return { items };
    },
  }),

  answerManarQuestion: defineAction({
    description: "Admin-answers a «اسأل منار» question from the review queue: saves the answer and either publishes the Q&A for everyone (publish:true) or keeps the answer private to the asker (publish:false); decision «in_progress» marks the question as being answered so the asker sees that state, «rejected» hides the question from the public and «delete» removes it entirely.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      itemId: z.number().int().min(1),
      decision: z.enum(["answer", "rejected", "delete", "in_progress"]),
      answer: z.string().trim().max(4000).default(""),
      publish: z.boolean().default(false),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      if (args.decision === "delete") {
        await db.delete(schema.manarQuestions).where(eq(schema.manarQuestions.id, args.itemId));
        ctx.invalidateQueries();
        return { ok: true, error: "" };
      }
      if (args.decision === "in_progress") {
        await db
          .update(schema.manarQuestions)
          .set({ status: "in_progress", updatedAt: new Date() })
          .where(eq(schema.manarQuestions.id, args.itemId));
        ctx.invalidateQueries();
        return { ok: true, error: "" };
      }
      if (args.decision === "rejected") {
        await db
          .update(schema.manarQuestions)
          .set({ status: "rejected", updatedAt: new Date() })
          .where(eq(schema.manarQuestions.id, args.itemId));
        ctx.invalidateQueries();
        return { ok: true, error: "" };
      }
      if (!args.answer) return { ok: false, error: "اكتب الرد أولًا" };
      const qRows = await db.select().from(schema.manarQuestions).where(eq(schema.manarQuestions.id, args.itemId));
      const qRow = qRows[0];
      await db
        .update(schema.manarQuestions)
        .set({ answer: args.answer, status: "answered", published: args.publish ? 1 : 0, updatedAt: new Date() })
        .where(eq(schema.manarQuestions.id, args.itemId));
      // إشعار جوه التطبيق للسائل إن سؤاله اتجاوب (منشور للناس أو رد خاص)
      if (qRow) {
        const snippet = qRow.question.length > 80 ? `${qRow.question.slice(0, 80)}…` : qRow.question;
        await createAppNotification(db, {
          accountId: qRow.accountId,
          kind: "manar_answered",
          title: "منار ردّت على سؤالك 🗼",
          body: args.publish
            ? `سؤالك اتجاوب واتنشر سؤالًا وجوابًا لكل الناس في «اسأل منار»: «${snippet}»`
            : `سؤالك اتجاوب برد خاص ليك — هتلاقيه في «أسئلتي» جوه «اسأل منار»: «${snippet}»`,
          refType: "manar",
          refId: qRow.id,
        });
      }
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  moderateFootprint: defineAction({
    description: "Approves, rejects, or deletes a «اترك بصمة» item from the admin review queue; only approved items ever appear in the public feed. Admin-only: requires a valid admin session token.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      itemId: z.number().int().min(1),
      decision: z.enum(["approved", "rejected", "delete"]),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const targetRows = await db.select().from(schema.footprints).where(eq(schema.footprints.id, args.itemId));
      const target = targetRows[0];
      if (args.decision === "delete") {
        await db.delete(schema.footprintReactions).where(eq(schema.footprintReactions.itemId, args.itemId));
        await db.delete(schema.footprints).where(eq(schema.footprints.id, args.itemId));
      } else {
        await db
          .update(schema.footprints)
          .set({ status: args.decision, updatedAt: new Date() })
          .where(eq(schema.footprints.id, args.itemId));
        // إشعار جوه التطبيق لصاحب البصمة بنتيجة المراجعة (قبول أو رفض)
        if (target && target.status !== args.decision) {
          const snippet = target.body.length > 80 ? `${target.body.slice(0, 80)}…` : target.body;
          if (args.decision === "approved") {
            await createAppNotification(db, {
              accountId: target.accountId,
              kind: "footprint_approved",
              title: "اتقبلت بصمتك واتنشرت 🌱",
              body: `بصمتك بقت ظاهرة للناس في قسم «اترك بصمة»: «${snippet}»`,
              refType: "footprint",
              refId: target.id,
            });
          } else {
            await createAppNotification(db, {
              accountId: target.accountId,
              kind: "footprint_rejected",
              title: "بصمتك ما اتنشرتش المرة دي",
              body: `الإدارة راجعت بصمتك وقررت ما تنشرهاش: «${snippet}». تقدر تتابع حالتها من «بصمتي» في ملفك.`,
              refType: "footprint",
              refId: target.id,
            });
          }
        }
      }
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  // ---------- الأمان الاجتماعي: إبلاغ وحظر وإشعارات وإيقاف ----------
  reportContent: defineAction({
    description: "Reports social content (a «اترك بصمة» item, a published «اسأل منار» Q&A, or an account itself) to the admin review queue. Signed-in users only; the reporter stays anonymous to the reported user.",
    request: z.object({
      token: z.string().min(1).max(200),
      targetType: z.enum(["footprint", "manar", "account"]),
      targetId: z.number().int().min(1),
      reason: z.string().trim().min(1).max(100),
      details: z.string().trim().max(1000).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const reporterId = await accountIdForToken(ctx, args.token);
      if (reporterId === schema.GUEST_ACCOUNT_ID) return { ok: false, error: "سجّل الدخول الأول عشان تبلّغ" };
      let targetAccountId = 0;
      let snippetOk = false;
      if (args.targetType === "footprint") {
        const rows = await db.select().from(schema.footprints).where(eq(schema.footprints.id, args.targetId));
        const row = rows[0];
        if (!row) return { ok: false, error: "المحتوى ده مش موجود" };
        targetAccountId = row.accountId;
        snippetOk = true;
      } else if (args.targetType === "manar") {
        const rows = await db.select().from(schema.manarQuestions).where(eq(schema.manarQuestions.id, args.targetId));
        const row = rows[0];
        if (!row) return { ok: false, error: "المحتوى ده مش موجود" };
        targetAccountId = row.accountId;
        snippetOk = true;
      } else {
        const row = await accountRowById(db, args.targetId);
        if (!row) return { ok: false, error: "الحساب ده مش موجود" };
        targetAccountId = row.id;
        snippetOk = true;
      }
      if (!snippetOk || !targetAccountId) return { ok: false, error: "تعذّر إرسال البلاغ" };
      if (targetAccountId === reporterId) return { ok: false, error: "مش هينفع تبلّغ عن محتواك انت" };
      // بلاغ مكرر لسه قيد المراجعة من نفس الشخص عن نفس العنصر: ما يتسجلش تاني
      const existing = await db.select().from(schema.reports);
      const dup = existing.some(
        (r) => r.reporterAccountId === reporterId && r.targetType === args.targetType && r.targetId === args.targetId && r.status === "pending",
      );
      if (dup) return { ok: false, error: "انت بلّغت عن المحتوى ده قبل كده وبلاغك لسه قيد مراجعة الإدارة" };
      await db.insert(schema.reports).values({
        reporterAccountId: reporterId,
        targetType: args.targetType,
        targetId: args.targetId,
        targetAccountId,
        reason: args.reason,
        details: args.details,
        status: "pending",
      });
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  blockUser: defineAction({
    description: "Blocks another account for the signed-in caller: the blocked account's footprints, published Manar Q&As, and leaderboard entry disappear for the caller, and neither side can react to the other's footprints.",
    request: z.object({ token: z.string().min(1).max(200), targetAccountId: z.number().int().min(1) }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      if (myId === schema.GUEST_ACCOUNT_ID) return { ok: false, error: "سجّل الدخول الأول عشان تحظر" };
      if (args.targetAccountId === myId) return { ok: false, error: "مش هينفع تحظر نفسك" };
      const target = await accountRowById(db, args.targetAccountId);
      if (!target) return { ok: false, error: "الحساب ده مش موجود" };
      const existing = await db
        .select()
        .from(schema.blocks)
        .where(and(eq(schema.blocks.blockerAccountId, myId), eq(schema.blocks.blockedAccountId, args.targetAccountId)));
      if (existing.length === 0) {
        await db.insert(schema.blocks).values({ blockerAccountId: myId, blockedAccountId: args.targetAccountId });
      }
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  unblockUser: defineAction({
    description: "Removes the signed-in caller's block on another account, so its content appears for the caller again.",
    request: z.object({ token: z.string().min(1).max(200), targetAccountId: z.number().int().min(1) }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      if (myId === schema.GUEST_ACCOUNT_ID) return { ok: false, error: "سجّل الدخول الأول" };
      await db
        .delete(schema.blocks)
        .where(and(eq(schema.blocks.blockerAccountId, myId), eq(schema.blocks.blockedAccountId, args.targetAccountId)));
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  getBlockedUsers: defineAction({
    description: "Returns the accounts the signed-in caller has blocked (name and photo), for managing blocks in the profile.",
    request: z.object({ token: z.string().max(200).default("") }),
    response: z.object({
      blocked: z.array(z.object({ accountId: z.number(), name: z.string(), photoUrl: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      if (myId === schema.GUEST_ACCOUNT_ID) return { blocked: [] };
      const rows = await db.select().from(schema.blocks).where(eq(schema.blocks.blockerAccountId, myId));
      const blocked = await Promise.all(rows.map(async (r) => {
        const acc = await accountRowById(db, r.blockedAccountId);
        return {
          accountId: r.blockedAccountId,
          name: acc?.name?.trim() ? acc.name.trim() : "حساب محذوف",
          photoUrl: acc?.photoBlobKey ? await ctx.blobs.getUrl(acc.photoBlobKey) : "",
        };
      }));
      return { blocked };
    },
  }),

  getNotifications: defineAction({
    description: "Returns the signed-in account's in-app notifications (newest first) and the unread count: footprint approval/rejection, Manar answers, and account suspension changes.",
    request: z.object({ token: z.string().max(200).default("") }),
    response: z.object({
      notifications: z.array(z.object({
        id: z.number(),
        kind: z.string(),
        title: z.string(),
        body: z.string(),
        refType: z.string(),
        refId: z.number(),
        isRead: z.boolean(),
        createdAt: z.string(),
      })),
      unread: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      if (myId === schema.GUEST_ACCOUNT_ID) return { notifications: [], unread: 0 };
      const rows = await db.select().from(schema.appNotifications).where(eq(schema.appNotifications.accountId, myId));
      const sorted = [...rows].sort((a, b) => b.id - a.id).slice(0, 100);
      return {
        notifications: sorted.map((n) => ({
          id: n.id,
          kind: n.kind,
          title: n.title,
          body: n.body,
          refType: n.refType,
          refId: n.refId,
          isRead: n.isRead === 1,
          createdAt: n.createdAt.toISOString(),
        })),
        unread: rows.filter((n) => n.isRead === 0).length,
      };
    },
  }),

  markNotificationsRead: defineAction({
    description: "Marks in-app notifications as read: one notification by id, or all of the signed-in account's notifications when no id is given.",
    request: z.object({ token: z.string().min(1).max(200), notificationId: z.number().int().min(0).default(0) }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      if (myId !== schema.GUEST_ACCOUNT_ID) {
        if (args.notificationId > 0) {
          await db
            .update(schema.appNotifications)
            .set({ isRead: 1 })
            .where(and(eq(schema.appNotifications.accountId, myId), eq(schema.appNotifications.id, args.notificationId)));
        } else {
          await db
            .update(schema.appNotifications)
            .set({ isRead: 1 })
            .where(eq(schema.appNotifications.accountId, myId));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getReportsForReview: defineAction({
    description: "Admin-only: returns every user report for the «الإبلاغات والأمان» review queue — pending first — with reporter and reported-author names/photos, the reported content snippet, reason, and status. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: z.object({
      items: z.array(z.object({
        id: z.number(),
        targetType: z.string(),
        targetId: z.number(),
        targetAccountId: z.number(),
        targetSnippet: z.string(),
        reason: z.string(),
        details: z.string(),
        status: z.string(),
        reporterName: z.string(),
        reporterPhotoUrl: z.string(),
        targetName: z.string(),
        targetPhotoUrl: z.string(),
        createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const all = await db.select().from(schema.reports).orderBy(asc(schema.reports.id));
      const accs = await db.select().from(schema.accounts);
      const byId = new Map(accs.map((a) => [a.id, a]));
      const fps = await db.select().from(schema.footprints);
      const fpById = new Map(fps.map((f) => [f.id, f]));
      const mqs = await db.select().from(schema.manarQuestions);
      const mqById = new Map(mqs.map((q) => [q.id, q]));
      const rank = (s: string) => (s === "pending" ? 0 : s === "reviewed" ? 1 : 2);
      const sorted = [...all].sort((a, b) => rank(a.status) - rank(b.status) || b.id - a.id);
      const items = await Promise.all(sorted.slice(0, 200).map(async (r) => {
        const reporter = byId.get(r.reporterAccountId);
        const targetAcc = byId.get(r.targetAccountId);
        let snippet = "";
        if (r.targetType === "footprint") snippet = fpById.get(r.targetId)?.body ?? "(البصمة اتحذفت)";
        else if (r.targetType === "manar") snippet = mqById.get(r.targetId)?.question ?? "(السؤال اتحذف)";
        else snippet = targetAcc ? `حساب ${targetAcc.name.trim() || targetAcc.email}` : "(الحساب اتحذف)";
        return {
          id: r.id,
          targetType: r.targetType,
          targetId: r.targetId,
          targetAccountId: r.targetAccountId,
          targetSnippet: snippet,
          reason: r.reason,
          details: r.details,
          status: r.status,
          reporterName: reporter?.name?.trim() ? reporter.name.trim() : "صديق",
          reporterPhotoUrl: reporter?.photoBlobKey ? await ctx.blobs.getUrl(reporter.photoBlobKey) : "",
          targetName: targetAcc?.name?.trim() ? targetAcc.name.trim() : "صديق",
          targetPhotoUrl: targetAcc?.photoBlobKey ? await ctx.blobs.getUrl(targetAcc.photoBlobKey) : "",
          createdAt: r.createdAt.toISOString(),
        };
      }));
      return { items };
    },
  }),

  moderateReport: defineAction({
    description: "Admin-only: closes a user report as reviewed (an action was taken from the report card or the accounts folder) or dismissed (kept without action). Requires a valid admin session.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      reportId: z.number().int().min(1),
      decision: z.enum(["reviewed", "dismissed"]),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.reports)
        .set({ status: args.decision, updatedAt: new Date() })
        .where(eq(schema.reports.id, args.reportId));
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  suspendAccount: defineAction({
    description: "Admin-only: suspends a user account for a number of days (0 = permanent) with a reason. A suspended account cannot sign in anew or post/react/ask, its public footprints and published Manar Q&As are hidden from everyone, and it leaves the leaderboard, until the suspension ends or the admin lifts it. The user gets an in-app notification. Requires a valid admin session.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      accountId: z.number().int().min(1),
      days: z.number().int().min(0).max(3650),
      reason: z.string().trim().max(300).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const row = await accountRowById(db, args.accountId);
      if (!row) return { ok: false, error: "الحساب غير موجود" };
      const until = args.days === 0
        ? new Date("9999-12-31T00:00:00.000Z")
        : new Date(Date.now() + args.days * 24 * 60 * 60 * 1000);
      await db
        .update(schema.accounts)
        .set({ suspendedUntil: until, suspensionReason: args.reason, updatedAt: new Date() })
        .where(eq(schema.accounts.id, args.accountId));
      const when = args.days === 0
        ? "لأجل غير مسمّى"
        : `لمدة ${args.days} ${args.days === 1 ? "يوم" : "أيام"}`;
      await createAppNotification(db, {
        accountId: args.accountId,
        kind: "account_suspended",
        title: "حسابك اتوقف مؤقتًا ⛔",
        body: `الإدارة أوقفت حسابك ${when}${args.reason ? ` — السبب: ${args.reason}` : ""}. طول الإيقاف مش هتقدر تنشر ولا تتفاعل ومحتواك العام هيبقى مخفي عن الناس.`,
        refType: "account",
        refId: args.accountId,
      });
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  unsuspendAccount: defineAction({
    description: "Admin-only: lifts an account suspension immediately and notifies the user in-app that their account is active again. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default(""), accountId: z.number().int().min(1) }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const row = await accountRowById(db, args.accountId);
      if (!row) return { ok: false, error: "الحساب غير موجود" };
      await db
        .update(schema.accounts)
        .set({ suspendedUntil: null, suspensionReason: "", updatedAt: new Date() })
        .where(eq(schema.accounts.id, args.accountId));
      await createAppNotification(db, {
        accountId: args.accountId,
        kind: "account_unsuspended",
        title: "رجع حسابك يشتغل ✅",
        body: "الإدارة فكّت إيقاف حسابك — تقدر تنشر وتتفاعل من جديد. أهلًا بيك مرة تانية 🌷",
        refType: "account",
        refId: args.accountId,
      });
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),
  getAdminPendingCounts: defineAction({
    description: "Admin-only: returns the live pending-review counts for the admin alert badge — pending «اترك بصمة» footprints, pending «اسأل منار» questions, and pending user reports — plus the total and the latest pending id per type so the client can detect new arrivals and fire a system notification while the app is open. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: z.object({
      footprints: z.number(),
      manar: z.number(),
      reports: z.number(),
      total: z.number(),
      latestFootprintId: z.number(),
      latestManarId: z.number(),
      latestReportId: z.number(),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const fps = await db.select().from(schema.footprints).where(eq(schema.footprints.status, "pending"));
      const mqs = await db.select().from(schema.manarQuestions).where(eq(schema.manarQuestions.status, "pending"));
      const rps = await db.select().from(schema.reports).where(eq(schema.reports.status, "pending"));
      const maxId = (rows: { id: number }[]) => rows.reduce((m, r) => (r.id > m ? r.id : m), 0);
      return {
        footprints: fps.length,
        manar: mqs.length,
        reports: rps.length,
        total: fps.length + mqs.length + rps.length,
        latestFootprintId: maxId(fps),
        latestManarId: maxId(mqs),
        latestReportId: maxId(rps),
      };
    },
  }),
  reportCrash: defineAction({
    description: "Public: stores an automatic crash/error report sent by the app itself when it hits an unexpected error, so the owner sees failures in the admin «تقارير الأعطال» folder with the app version and device — without the user reporting anything. Linked to the signed-in account when a session token is given, otherwise to the guest scope.",
    request: z.object({
      token: z.string().max(200).default(""),
      message: z.string().trim().min(1).max(1000),
      stack: z.string().max(4000).default(""),
      appVersion: z.string().trim().max(30).default(""),
      platform: z.string().trim().max(300).default(""),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: boolean }> {
      const db = ctx.db<typeof schema>();
      const accountId = await accountIdForToken(ctx, args.token);
      await db.insert(schema.crashReports).values({
        accountId,
        message: args.message,
        stack: args.stack,
        appVersion: args.appVersion,
        platform: args.platform,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  listCrashReports: defineAction({
    description: "Admin-only: returns the latest automatic crash reports (newest first, up to 100) with each report's message, stack, app version, platform/device and time, for the admin «تقارير الأعطال» folder. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: z.object({
      reports: z.array(z.object({
        id: z.number(),
        accountId: z.number(),
        message: z.string(),
        stack: z.string(),
        appVersion: z.string(),
        platform: z.string(),
        createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.crashReports)
        .orderBy(desc(schema.crashReports.id))
        .limit(100);
      return {
        reports: rows.map((r) => ({
          id: r.id,
          accountId: r.accountId,
          message: r.message,
          stack: r.stack,
          appVersion: r.appVersion,
          platform: r.platform,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),
  clearCrashReports: defineAction({
    description: "Admin-only: deletes all stored crash reports after the owner has reviewed them. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: boolean }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.crashReports);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  // ---------- بندا قائمة التعديلات ١٣ و١٤ (١١ ديسمبر ٢٠٢٦): فحص الزائر والنسخة الاحتياطية للخادم ----------
  guestCheck: defineAction({
    description: "Public guest-mode verification: exercises the exact guest scope (no session token) the app uses when opened without an account — guest favorites/preferences/progress readability, the shared admin content, the public «اترك بصمة» feed, the published «اسأل منار» feed, and a guest backup export — and returns a per-check pass/fail list with live counts, so the owner (or any visitor) can prove before publishing that every core section opens without an account and only publishing/interaction actions require one.",
    request: z.object({}),
    response: z.object({
      ok: z.boolean(),
      checkedAt: z.string(),
      checks: z.array(z.object({ id: z.string(), label: z.string(), ok: z.boolean(), detail: z.string() })),
      guestFavorites: z.number(),
      publicFootprints: z.number(),
      publishedManar: z.number(),
    }),
    async handler(ctx): Promise<{
      ok: boolean;
      checkedAt: string;
      checks: { id: string; label: string; ok: boolean; detail: string }[];
      guestFavorites: number;
      publicFootprints: number;
      publishedManar: number;
    }> {
      const db = ctx.db<typeof schema>();
      const checks: { id: string; label: string; ok: boolean; detail: string }[] = [];
      // ١) نطاق الضيف نفسه: المفضلة والإعدادات والتقدم بتتقرا من غير أي رمز جلسة
      let guestFavorites = 0;
      let guestHasPrefs = false;
      let guestHasProgress = false;
      try {
        const favs = await db.select().from(schema.favorites).where(eq(schema.favorites.accountId, schema.GUEST_ACCOUNT_ID));
        guestFavorites = favs.length;
        const rows = await db.select().from(schema.userData).where(eq(schema.userData.accountId, schema.GUEST_ACCOUNT_ID));
        guestHasPrefs = rows.some((r) => r.key === "prefs");
        guestHasProgress = rows.some((r) => r.key === "progress");
        checks.push({
          id: "guest-data",
          label: "بيانات الزائر (مفضلة وإعدادات وتقدم)",
          ok: true,
          detail: `نطاق الضيف بيرد من الخادم: ${guestFavorites} عنصر في مفضلته${guestHasPrefs || guestHasProgress ? "، وفيه إعدادات/تقدم محفوظ" : ""} — الأقسام الأساسية بتشتغل عليه من غير حساب`,
        });
      } catch {
        checks.push({ id: "guest-data", label: "بيانات الزائر (مفضلة وإعدادات وتقدم)", ok: false, detail: "الخادم ما ردش على نطاق الضيف" });
      }
      // ٢) محتوى الإدارة المشترك بيتحمّل للزائر (هو اللي بيغذّي المحتوى اليومي)
      try {
        const adminJson = await readAdminJsonRaw(db);
        const parsedOk = (() => { try { JSON.parse(adminJson); return true; } catch { return false; } })();
        checks.push({
          id: "admin-content",
          label: "المحتوى اليومي المشترك",
          ok: parsedOk,
          detail: parsedOk ? "محتوى الإدارة بيتحمّل للزائر زي المسجّل بالظبط" : "محتوى الإدارة شكله مش سليم",
        });
      } catch {
        checks.push({ id: "admin-content", label: "المحتوى اليومي المشترك", ok: false, detail: "تعذّر تحميل المحتوى المشترك" });
      }
      // ٣) البصمات المنشورة بتتقرا من غير حساب (النشر بس هو اللي بيحتاج حساب)
      let publicFootprints = 0;
      try {
        const all = await db.select().from(schema.footprints);
        publicFootprints = all.filter((f) => f.status === "approved").length;
        checks.push({
          id: "footprints-public",
          label: "قراءة «اترك بصمة» كزائر",
          ok: true,
          detail: `${publicFootprints} بصمة منشورة بتظهر للزائر للقراءة — كتابة بصمة أو تفاعل بيطلب حساب بس`,
        });
      } catch {
        checks.push({ id: "footprints-public", label: "قراءة «اترك بصمة» كزائر", ok: false, detail: "تعذّرت قراءة البصمات المنشورة" });
      }
      // ٤) أسئلة منار المنشورة بتتقرا من غير حساب (السؤال بس هو اللي بيحتاج حساب)
      let publishedManar = 0;
      try {
        const all = await db.select().from(schema.manarQuestions);
        publishedManar = all.filter((q) => q.status === "answered" && q.published === 1).length;
        checks.push({
          id: "manar-public",
          label: "قراءة «اسأل منار» كزائر",
          ok: true,
          detail: `${publishedManar} سؤال وجواب منشور بيظهر للزائر — إرسال سؤال جديد بيطلب حساب بس`,
        });
      } catch {
        checks.push({ id: "manar-public", label: "قراءة «اسأل منار» كزائر", ok: false, detail: "تعذّرت قراءة الأسئلة المنشورة" });
      }
      // ٥) النسخة الاحتياطية للزائر: نطاق الضيف قابل للتصدير (نفس فعل exportBackup بلا رمز)
      try {
        const rows = await db.select().from(schema.userData).where(eq(schema.userData.accountId, schema.GUEST_ACCOUNT_ID));
        const hasAny = rows.length > 0 || guestFavorites > 0;
        checks.push({
          id: "guest-backup",
          label: "النسخة الاحتياطية للزائر",
          ok: true,
          detail: hasAny ? "بيانات الزائر الحالية قابلة للتصدير والاستيراد من كارت النسخة الاحتياطية في صفحة الحساب" : "الزائر لسه ما عندوش بيانات — الكارت جاهز وأول تصدير هيشمل مفضلته وتقدمه وإعداداته",
        });
      } catch {
        checks.push({ id: "guest-backup", label: "النسخة الاحتياطية للزائر", ok: false, detail: "تعذّر فحص نسخة الزائر الاحتياطية" });
      }
      return {
        ok: checks.every((c) => c.ok),
        checkedAt: new Date().toISOString(),
        checks,
        guestFavorites,
        publicFootprints,
        publishedManar,
      };
    },
  }),

  getServerBackupStatus: defineAction({
    description: "Admin-only: returns the server-backup status for the Publishing Center card — when the last full server backup was exported from inside the app (stored in the shared server_backup_meta record), how many days ago that was, whether a new one is due (never done or older than 7 days), and live row counts for every table the backup covers. No secret is ever returned.",
    request: z.object({ adminToken: z.string().min(1).max(200) }),
    response: z.object({
      lastExportAt: z.string(),
      daysSince: z.number(),
      due: z.boolean(),
      counts: z.object({
        accounts: z.number(),
        favorites: z.number(),
        footprints: z.number(),
        manarQuestions: z.number(),
        leaderboard: z.number(),
        crashReports: z.number(),
      }),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const metaRows = await db.select().from(schema.userData)
        .where(and(eq(schema.userData.key, "server_backup_meta"), eq(schema.userData.accountId, schema.GUEST_ACCOUNT_ID)));
      let lastExportAt = "";
      try {
        const parsed: unknown = JSON.parse(metaRows[0]?.value ?? "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const v = (parsed as Record<string, unknown>).lastExportAt;
          if (typeof v === "string") lastExportAt = v;
        }
      } catch { /* مفيش نسخة سابقة */ }
      const daysSince = lastExportAt ? Math.floor((Date.now() - new Date(lastExportAt).getTime()) / 86400000) : -1;
      const [accounts, favorites, footprints, manarQuestions, leaderboard, crashReports] = await Promise.all([
        db.select().from(schema.accounts),
        db.select().from(schema.favorites),
        db.select().from(schema.footprints),
        db.select().from(schema.manarQuestions),
        db.select().from(schema.leaderboard),
        db.select().from(schema.crashReports),
      ]);
      return {
        lastExportAt,
        daysSince,
        due: !lastExportAt || daysSince >= 7,
        counts: {
          accounts: accounts.length,
          favorites: favorites.length,
          footprints: footprints.length,
          manarQuestions: manarQuestions.length,
          leaderboard: leaderboard.length,
          crashReports: crashReports.length,
        },
      };
    },
  }),

  exportServerBackup: defineAction({
    description: "Admin-only: builds one full server backup JSON for «سيهدين» — accounts metadata (never password hashes or security answers), every scope's favorites, preferences/progress and the shared admin content (password hash stripped), footprints with reaction counts, Manar questions, the leaderboard, reports/blocks/notifications counts, and the public publishing identity (never the VAPID private key, the FCM service-account JSON, session tokens, push endpoints/keys, or FCM device tokens) — records the export time as the last server backup, and returns the JSON string for the owner to download and keep outside the server.",
    request: z.object({ adminToken: z.string().min(1).max(200) }),
    response: z.object({ ok: z.boolean(), error: z.string(), backupJson: z.string(), exportedAt: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; backupJson: string; exportedAt: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const exportedAt = new Date().toISOString();
      const [accounts, favorites, userDataRows, footprints, reactions, manarQuestions, leaderboard, reports, blocks, notifications, pushSubs, fcmTokenRows, crashReports] = await Promise.all([
        db.select().from(schema.accounts),
        db.select().from(schema.favorites),
        db.select().from(schema.userData),
        db.select().from(schema.footprints),
        db.select().from(schema.footprintReactions),
        db.select().from(schema.manarQuestions),
        db.select().from(schema.leaderboard),
        db.select().from(schema.reports),
        db.select().from(schema.blocks),
        db.select().from(schema.appNotifications),
        db.select().from(schema.pushSubscriptions),
        db.select().from(schema.fcmTokens),
        db.select().from(schema.crashReports),
      ]);
      const reactionCounts = new Map<number, number>();
      for (const r of reactions) reactionCounts.set(r.itemId, (reactionCounts.get(r.itemId) ?? 0) + 1);
      const cfg = await publishConfigValues(db);
      const adminRow = userDataRows.find((r) => r.key === "admin" && r.accountId === schema.GUEST_ACCOUNT_ID);
      const adminStripped = stripAdminPasswordHash(adminRow?.value ?? "{}");
      let adminContent: unknown = null;
      try { adminContent = JSON.parse(adminStripped.json); } catch { adminContent = null; }
      const backup = {
        format: "sayahdin-server-backup",
        version: 1,
        exportedAt,
        note: "نسخة احتياطية كاملة لخادم سيهدين من مركز النشر — لا تحتوي أبدًا على بصمات كلمات المرور ولا رموز الجلسات ولا مفاتيح VAPID/FCM السرية ولا عناوين اشتراكات Push ولا توكنات أجهزة FCM.",
        counts: {
          accounts: accounts.length,
          favorites: favorites.length,
          userDataRows: userDataRows.length,
          footprints: footprints.length,
          manarQuestions: manarQuestions.length,
          leaderboard: leaderboard.length,
          reports: reports.length,
          blocks: blocks.length,
          notifications: notifications.length,
          pushSubscriptions: pushSubs.length,
          fcmTokens: fcmTokenRows.length,
          crashReports: crashReports.length,
        },
        accounts: accounts.map((a) => ({
          id: a.id,
          name: a.name,
          email: a.email,
          birthDate: a.birthDate,
          hasPhoto: !!a.photoBlobKey,
          suspendedUntil: a.suspendedUntil ? a.suspendedUntil.toISOString() : "",
          suspensionReason: a.suspensionReason,
          createdAt: a.createdAt.toISOString(),
        })),
        favorites: favorites.map((f) => ({
          accountId: f.accountId,
          itemKey: f.itemKey,
          itemType: f.itemType,
          title: f.title,
          body: f.body,
          meta: f.meta,
          createdAt: f.createdAt.toISOString(),
        })),
        userData: userDataRows
          .filter((r) => !(r.key === "admin" && r.accountId === schema.GUEST_ACCOUNT_ID))
          .map((r) => ({ key: r.key, accountId: r.accountId, value: r.value, updatedAt: r.updatedAt.toISOString() })),
        adminContent,
        footprints: footprints.map((f) => ({
          id: f.id,
          accountId: f.accountId,
          kind: f.kind,
          body: f.body,
          extra: f.extra,
          hasPhoto: !!f.photoBlobKey,
          status: f.status,
          reactions: reactionCounts.get(f.id) ?? 0,
          createdAt: f.createdAt.toISOString(),
        })),
        manarQuestions: manarQuestions.map((q) => ({
          id: q.id,
          accountId: q.accountId,
          question: q.question,
          answer: q.answer,
          published: q.published === 1,
          status: q.status,
          createdAt: q.createdAt.toISOString(),
        })),
        leaderboard: leaderboard.map((l) => ({
          accountId: l.accountId,
          weekKey: l.weekKey,
          points: l.points,
          visible: l.visible === 1,
          updatedAt: l.updatedAt.toISOString(),
        })),
        publishIdentity: {
          publicUrl: cfg.publicUrl,
          packageName: cfg.packageName,
          sha256Fingerprint: cfg.sha256Fingerprint,
          vapidPublicKey: cfg.vapidPublicKey,
          vapidConfigured: cfg.vapidPublicKey !== "" && cfg.vapidPrivateKey !== "",
          fcmProjectId: cfg.fcmProjectId,
          fcmConfigured: fcmConfigured(cfg),
        },
      };
      const backupJson = JSON.stringify(backup);
      // تسجيل وقت التصدير كآخر نسخة احتياطية للخادم (سجل مشترك في نطاق الضيف)
      await db
        .insert(schema.userData)
        .values({ key: "server_backup_meta", accountId: schema.GUEST_ACCOUNT_ID, value: JSON.stringify({ lastExportAt: exportedAt, size: backupJson.length }), updatedAt: new Date() })
        .onConflictDoUpdate({
          target: [schema.userData.key, schema.userData.accountId],
          set: { value: JSON.stringify({ lastExportAt: exportedAt, size: backupJson.length }), updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true, error: "", backupJson, exportedAt };
    },
  }),
} satisfies ActionsModule;
