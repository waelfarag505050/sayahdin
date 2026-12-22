import { defineAction, z, type ActionsModule, type Ctx } from "./sdk";
import { and, asc, desc, eq, inArray, like, lt, ne, sql } from "drizzle-orm";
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

// حدود حقول المفضلة (toggleFavorite والاستيراد بنفس الحدود): لازم تغطي
// أقصى مفضلة شرعية مركّبة بيبنيها العميل من عنصر إدارة منقّى عنده
// (sanitizeAdminCustom: عنوان ٥٠٠، جسم ٢٠٠٠٠، مصدر meta ٢٠٠٠،
// extra ٥٠٠٠، question ٢٠٠٠) — الحدود القديمة (٣٠٠/٢٠٠٠٠/٥٠٠) كانت
// بترفض مفضلة شرعية فتفضل معلّقة في طابور المزامنة:
// - العنوان: ذكر مسبحة مضاف من الإدارة عنوان مفضلته في البحث نصه نفسه
//   (جسمه لحد ٢٠٠٠٠)، وعنوان الحديث المضاف «حديث — » + مصدره لحد
//   ٢٠٠٧، وبادئة قسم فوق عنوان ٥٠٠ لحد ≈٥٣٨ — فالسقف ٢٠٠٠٠.
// - الجسم: أطول تركيب «أمهات المؤمنين» المضافة (ummahatFavBody):
//   الاسم ٥٠٠ ببادئته ولاحقته (٥٣١) + حقول extra الثلاثة ٤٩٩٨ بوسومها
//   + أجزاء الجسم الثلاثة ١٩٩٩٦ بوسومها + التأمل question ٢٠٠٠ بوسمه
//   + مساهمة meta — وهي مفتاح الحساب: sources في سطر «المصادر» هي
//   meta نفسها بعد replaceAll("|", " • ")، فكل فاصل | فيها بيتمدد من
//   حرف لثلاثة. أقصاها مش بمحتوى يملأ حقولها السبعة (١٩٩٤ فرديًا
//   وسطر مصادر ٢٠١٢، وده تركيب ٣١٧٠٣ بس) لكن بحقول سبعة بحرف واحد
//   وباقي meta فواصل (١٩٩٣ فاصلًا): مصادر ودرجات فردية بوسومها
//   وفواصلها ٨٧ وسطر «المصادر» ٥٩٩٤، والمجموع كله بفواصل الأجزاء
//   ٣٣٦٨٩؛ وبعده المواقف ≈٢٧٥٤٦ (عنوان ببادئة + جسم + معنى extra +
//   تأمل question) والخطب ≈٢٧٥٢١ ومنار/الحديث جسم + extra بفاصل
//   ≈٢٥٠٠٢ — فالسقف ٣٤٠٠٠.
// - المصدر meta: موقف مضاف مصدره ٢٠٠٠ + « — » + درجته من آخر extra
//   لحد ٤٩٨٩ ≈٦٩٩٣، وزوجة مضافة مصدر مفضلتها sources الممددة
//   بفواصلها لحد ٦٠٠٠ — فالسقف ٧٠٠٠.
// سقوف محدودة بهامش صغير فوق الأقصى الشرعي المحسوب، لا مفتوحة.
const FAVORITE_TITLE_MAX = 20000;
const FAVORITE_BODY_MAX = 34000;
const FAVORITE_META_MAX = 7000;

// [sanitize:start]
// تنقية الخادم لحقول prefs/progress المعروفة بتوازٍ مع تنقية العميل عند
// التحميل (App.tsx وkhatma.ts): العميل بينقّي، لكن الخادم ما يخزّنش ولا
// يخرّج قيمًا مستحيلة قبل أول حفظ عميل. بتتطبق في كل مسار بيخزّن أو يخرّج
// (إرجاع/حفظ/تصدير/استيراد/أرشيف الخادم)، فالصفوف القديمة بتتنقّى عند
// خروجها أو إعادة حفظها لا في مكانها. الحقول الغايبة بتفضل غايبة (العميل
// بيدمج افتراضياته)، والقيم الصالحة بتعدي زي ما هي، والحقول المجهولة غير
// الضارة بتعدي لتوافق قدامي — ما عدا الحقول الزائدة جوه prayerCustomCity
// اللي بتُسقط زي العميل. الافتراضيات والنطاقات والقوائم من العميل حرفيًا.

// حد حجم prefs: أقصى prefs شرعية تنتجها الواجهة وتنقيتها ≈ ٥٤٢ ألف حرف
// (doneDays حتى ٣٦٥٠ رقمًا ≈ ١٧ ألفًا، وadjustLog عشرون سجلًا كل واحد
// prevDoneDays حتى ٣٦٥٠ ≈ ٣٤٤ ألفًا، وhistory مائتا سجل بنية ٢٠٠ حرف
// ≈ ٥٧ ألفًا، وmissed حتى ٤٠٠٠ ≈ ١٠٤ آلاف، وlastAction.days حتى ٣٦٥٠
// ≈ ١٧ ألفًا، وباقي الحقول ≈ ٣ آلاف) و≈ ٥٨٣ ألفًا لو النوايا واسم
// المدينة كلها علامات تنصيص مهربّة في JSON. الحد ٧٠٠ ألف بهامش معقول
// فوقها، فلا تقدم ختمة شرعي بيكسر المزامنة أو الاستيراد.
const PREFS_JSON_MAX = 700000;

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
// تاريخ todayKey حقيقي موحّد بلا أصفار بادئة زي canonDateKey في العميل:
// سنة ٤ أرقام وشهر ويوم موجودين فعلًا (كبيسة فبراير محسوبة)، والفاسد null
function canonSanitizeDateKey(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v.trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(2000, mo - 1, d));
  dt.setUTCFullYear(y);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${mo}-${d}`;
}
// «المستقبلي» بعد بكرة UTC: يوم جهاز المستخدم الشرعي ممكن يسبق يوم
// الخادم UTC بيوم (مناطق شرقية)، فالنهاردة عنده ما يتسقطش، والمستقبل
// البعيد المستحيل بيتسقط. canon تاريخ موحّد صالح من canonSanitizeDateKey.
function isFutureBeyondTomorrowUtc(canon: string): boolean {
  const [y = 1970, mo = 1, d = 1] = canon.split("-").map(Number);
  const cap = new Date();
  cap.setUTCDate(cap.getUTCDate() + 1);
  const capKey = Date.UTC(cap.getUTCFullYear(), cap.getUTCMonth(), cap.getUTCDate());
  return Date.UTC(y, mo - 1, d) > capKey;
}
// تاريخ يوم منجز/محتسب: الصالح غير المستقبلي زي ما هو موحّدًا، والفاسد
// أو المستقبلي بيتصفّر لفارغ.
function sanitizePastDateField(obj: Record<string, unknown>, key: string): void {
  if (!(key in obj)) return;
  const canon = canonSanitizeDateKey(obj[key]);
  obj[key] = canon && !isFutureBeyondTomorrowUtc(canon) ? canon : "";
}
// عدّاد صحيح غير سالب بسقف: الكسري بيُقرّب لتحت والزائد بيقف عند السقف،
// وغير الرقم/السالب/غير المنتهي صفر — زي num/numOr في العميل مع السقوف
function sanitizeCappedCounter(v: unknown, max: number): number {
  return isFiniteNumber(v) && v > 0 ? Math.min(max, Math.floor(v)) : 0;
}
// عدد صحيح في نطاق: الكسري بيُقرّب لتحت والزائد عن السقف بيقف عنده،
// وغير الرقم/السالب/غير المنتهي بيرجع للافتراضي
function sanitizeIntInRange(v: unknown, min: number, max: number, fallback: number): number {
  if (!isFiniteNumber(v) || v < min) return fallback;
  return Math.min(max, Math.floor(v));
}

// صفحات بداية السور الـ١١٤ في مصحف المدينة (مرآة عمود page في quran.ts
// عند العميل): صفحة موضع المصحف لازم تكون صفرًا (غير مضبوطة) أو داخل
// صفحات سورتها الحقيقية من صفحة بدايتها لآخر صفحة فيها آية منها.
const SURAH_START_PAGES = [
  1, 2, 50, 77, 106, 128, 151, 177, 187, 208, 221, 235, 249, 255, 262, 267, 282, 293, 305, 312,
  322, 332, 342, 350, 359, 367, 377, 385, 396, 404, 411, 415, 418, 428, 434, 440, 446, 453, 458, 467,
  477, 483, 489, 496, 499, 502, 507, 511, 515, 518, 520, 523, 526, 528, 531, 534, 537, 542, 545, 549,
  551, 553, 554, 556, 558, 560, 562, 564, 566, 568, 570, 572, 574, 575, 577, 578, 580, 582, 583, 585,
  586, 587, 587, 589, 590, 591, 591, 592, 593, 594, 595, 595, 596, 596, 597, 597, 598, 598, 599, 599,
  600, 600, 601, 601, 601, 602, 602, 602, 603, 603, 603, 604, 604, 604,
];
// آخر صفحة حقيقية لكل سورة (آخر صفحة فيها آية منها)، مشتقة من بيانات
// بدايات الصفحات KHATMA_PAGE_STARTS في client/src/khatma.ts (أول آية في
// كل صفحة من الـ٦٠٤) مع أعداد آيات السور (KHATMA_SURAH_OFFSETS ومجموع
// ٦٢٣٦): صفحة بداية السورة التالية مش دايمًا آخر صفحة للسورة — ٤٨ سورة
// لها آيات في صفحة بداية التالية (زي النساء ٤:١٧٦ في صفحة ١٠٦ اللي
// بتبدأ بيها، وآل عمران بتنتهي ٧٦ فصفحة ٧٧ بداية النساء بلا آية منها)،
// و٤٩ حالة صفحة بداية التالية بلا أي آية من السورة (زي البقرة بتنتهي
// ٤٩ وصفحة ٥٠ بداية آل عمران فـ{surah:2,page:50} مستحيلة). الجدول ده
// هو نفسه المتفق عليه مع العميل، ويتحدّث معاه لو بيانات الصفحات اتغيرت.
const SURAH_LAST_PAGES = [
  1, 49, 76, 106, 127, 150, 176, 186, 207, 221,
  235, 248, 255, 261, 267, 281, 293, 304, 312, 321,
  331, 341, 349, 359, 366, 376, 385, 396, 404, 410,
  414, 417, 427, 434, 440, 445, 452, 458, 467, 476,
  482, 489, 495, 498, 502, 506, 510, 515, 517, 520,
  523, 525, 528, 531, 534, 537, 541, 545, 548, 551,
  552, 554, 555, 557, 559, 561, 564, 566, 568, 570,
  571, 573, 575, 577, 578, 580, 581, 583, 584, 586,
  586, 587, 589, 590, 590, 591, 592, 593, 594, 595,
  595, 596, 596, 597, 597, 598, 598, 599, 599, 600,
  600, 600, 601, 601, 601, 602, 602, 602, 603, 603,
  603, 604, 604, 604,
];
// حالة «مسابقات دينية»: الحقول المعروفة بتتنقّى بموازاة sanitizeQuiz في
// quiz-data.ts عند العميل وبسقوف العدّادات المتفق عليها (نقاط الأسبوع
// مليون، والمجموع عشرة ملايين، والنجوم مليون، وأفضل سلسلة ٣٦٥٠٠،
// وجولات المستوى مليون وأفضل نتيجة ٢٠٠ وأفضل إجابات صحيحة ١٠ — كلها
// صحيحة غير سالبة)، والحقول المجهولة بتفضل زي ما هي لتوافق قدامي بدل
// إعادة بناء الكائن وحذف أي حقل شرعي جديد. الغايب يفضل غايبًا (العميل
// بيدمج افتراضياته)، وغير الكائن بيرجع كائنًا فارغًا زي comp. تواريخ
// weekKey/daily/activeDays موحّدة حقيقية، والمستقبلي منها بعد بكرة UTC
// بيتسقط (سماح فارق المنطقة الزمنية لجهاز متقدم عن UTC).
function sanitizeQuizProgress(raw: unknown): unknown {
  if (!isPlainRecord(raw)) return {};
  const quiz: Record<string, unknown> = { ...raw };
  if ("weekPoints" in quiz) quiz.weekPoints = sanitizeCappedCounter(quiz.weekPoints, 1000000);
  if ("totalPoints" in quiz) quiz.totalPoints = sanitizeCappedCounter(quiz.totalPoints, 10000000);
  if ("stars" in quiz) quiz.stars = sanitizeCappedCounter(quiz.stars, 1000000);
  if ("bestStreak" in quiz) quiz.bestStreak = sanitizeCappedCounter(quiz.bestStreak, 36500);
  if ("weekKey" in quiz) {
    const canon = canonSanitizeDateKey(quiz.weekKey);
    quiz.weekKey = canon && !isFutureBeyondTomorrowUtc(canon) ? canon : "";
  }
  if ("hidden" in quiz) quiz.hidden = quiz.hidden === true;
  if ("activeDays" in quiz) {
    quiz.activeDays = [...new Set((Array.isArray(quiz.activeDays) ? quiz.activeDays : [])
      .map((x) => canonSanitizeDateKey(x))
      .filter((x): x is string => x !== null && !isFutureBeyondTomorrowUtc(x)))]
      .sort((a, b) => {
        const [ay = 1970, am = 1, ad = 1] = a.split("-").map(Number);
        const [by = 1970, bm = 1, bd = 1] = b.split("-").map(Number);
        return Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd);
      })
      .slice(-370);
  }
  if ("daily" in quiz) {
    const daily: Record<string, { qid: string; picked: number }> = {};
    if (isPlainRecord(quiz.daily)) {
      for (const [k, v] of Object.entries(quiz.daily)) {
        const key = canonSanitizeDateKey(k);
        if (!key || isFutureBeyondTomorrowUtc(key) || !isPlainRecord(v)) continue;
        if (typeof v.qid !== "string" || !v.qid) continue;
        if (!isFiniteNumber(v.picked) || !Number.isInteger(v.picked) || v.picked < 0 || v.picked > 3) continue;
        daily[key] = { qid: v.qid.slice(0, 80), picked: v.picked };
      }
    }
    const keys = Object.keys(daily).sort((a, b) => {
      const [ay = 1970, am = 1, ad = 1] = a.split("-").map(Number);
      const [by = 1970, bm = 1, bd = 1] = b.split("-").map(Number);
      return Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd);
    }).slice(-90);
    quiz.daily = Object.fromEntries(keys.map((k) => [k, daily[k]]));
  }
  if ("seen" in quiz) {
    quiz.seen = [...new Set((Array.isArray(quiz.seen) ? quiz.seen : [])
      .filter((x): x is string => typeof x === "string" && x.length > 0))].slice(-120);
  }
  if ("levels" in quiz) {
    if (!isPlainRecord(quiz.levels)) {
      quiz.levels = {};
    } else {
      const levels: Record<string, unknown> = {};
      for (const [lv, rawLv] of Object.entries(quiz.levels)) {
        if (!isPlainRecord(rawLv)) continue;
        const level: Record<string, unknown> = { ...rawLv };
        if ("rounds" in level) level.rounds = sanitizeCappedCounter(level.rounds, 1000000);
        if ("bestScore" in level) level.bestScore = sanitizeCappedCounter(level.bestScore, 200);
        if ("bestCorrect" in level) level.bestCorrect = sanitizeCappedCounter(level.bestCorrect, 10);
        if ("badge" in level) level.badge = level.badge === true;
        levels[lv] = level;
      }
      quiz.levels = levels;
    }
  }
  return quiz;
}

// ---------- progress ----------
// علامات المصحف على الجهاز بس: الحقول القديمة bookmarks/scanBookmark/
// wirdBookmark جوه كائن progress ما بتتخزنش ولا بتطلع من الخادم أبدًا،
// حتى لو فضلت في صف قديم أو جت في ملف استيراد قديم — بتتصفّر هنا في كل
// مسار (إرجاع/حفظ/تصدير/استيراد/أرشيف الخادم) وباقي الحقول زي ما هي.
// JSON تالف أو progress مش كائن عادي بيرجع "{}" بدل النص الخام، فلا
// بيتحفظ ولا بيطلع ولا بيتأرشف حاملًا قيم العلامات، والعميل بيدمج
// الافتراضيات.
function stripLegacyMushafBookmarks(progress: Record<string, unknown>): Record<string, unknown> {
  return { ...progress, bookmarks: [], scanBookmark: null, wirdBookmark: null };
}
function sanitizeProgressValue(value: unknown): unknown {
  if (!isPlainRecord(value)) return value;
  const progress: Record<string, unknown> = { ...value };
  // أيام قضاء رمضان: صحيحان بسقف واجهتهما (stepper لحد ٣٦٥) والمنقضي
  // ما يعدّيش الإجمالي؛ غياب الإجمالي معناه افتراضي العميل صفر
  if ("qadaTotal" in progress) progress.qadaTotal = sanitizeIntInRange(progress.qadaTotal, 0, 365, 0);
  if ("qadaDone" in progress) {
    const total = typeof progress.qadaTotal === "number" ? progress.qadaTotal : 0;
    progress.qadaDone = Math.min(sanitizeIntInRange(progress.qadaDone, 0, 365, 0), total);
  }
  // سنتا رمضان الهجريتان: صفر (لسه ما بدأش) أو سنة هجرية معقولة لعمر
  // التطبيق، وغير كده صفر فتبدأ المتابعة من جديد زي العميل
  for (const key of ["ramadanYear", "ramadanTrainYear"]) {
    if (!(key in progress)) continue;
    const v = progress[key];
    progress[key] = isFiniteNumber(v) && Number.isInteger(v) && (v === 0 || (v >= 1300 && v <= 1700)) ? v : 0;
  }
  // آخر صفحة مقروءة في المصحف المصوّر: صفحة مصحف صحيحة ١–٦٠٤
  if ("scanPage" in progress) progress.scanPage = sanitizeIntInRange(progress.scanPage, 1, 604, 1);
  if ("khatmaPage" in progress) progress.khatmaPage = sanitizeIntInRange(progress.khatmaPage, 0, 604, 0);
  // موضع المصحف: الشكل النهائي {surah, page} بس — أي حقل زائد (ayah
  // قديمة أو غيرها) بيُسقط بإعادة البناء. سورة صحيحة ١–١١٤ وصفحة صحيحة
  // صفر (غير مضبوطة) أو داخل نطاق سورتها الحقيقي (من صفحة بدايتها لآخر
  // صفحة فيها آية منها في SURAH_LAST_PAGES)؛ شكل فاسد (سورة/صفحة غير
  // صحيحة أو برّه ١–١١٤/٠–٦٠٤) بيرجع الكل لافتراضي العميل {1, 0}،
  // وصفحة سليمة الشكل لكن برّه نطاق سورتها الحقيقي بتتصفّر وحدها
  // فتفضل السورة المختارة من غير موضع مستحيل
  if ("mushaf" in progress) {
    const m = progress.mushaf;
    const shapeValid = isPlainRecord(m)
      && isFiniteNumber(m.surah) && Number.isInteger(m.surah) && m.surah >= 1 && m.surah <= 114
      && isFiniteNumber(m.page) && Number.isInteger(m.page) && m.page >= 0 && m.page <= 604;
    if (!shapeValid) {
      progress.mushaf = { surah: 1, page: 0 };
    } else {
      const surah = (m as Record<string, unknown>).surah as number;
      const page = (m as Record<string, unknown>).page as number;
      const start = SURAH_START_PAGES[surah - 1] ?? 1;
      const end = SURAH_LAST_PAGES[surah - 1] ?? start;
      progress.mushaf = { surah, page: page === 0 || (page >= start && page <= end) ? page : 0 };
    }
  }
  // تواريخ أيام منجزة/محتسبة: المستقبلي منها كان بيجمّد الحكم المبني
  // عليها (تذكير كهف ما يجيش، عدّاد صلوات ما يتصفّرش، يوم كتكوت
  // محتسب ما يتحسبش تاني) فبيُستبعد
  sanitizePastDateField(progress, "kahfReadDate");
  sanitizePastDateField(progress, "salawatDate");
  if ("comp" in progress) {
    if (!isPlainRecord(progress.comp)) {
      progress.comp = {};
    } else {
      const comp: Record<string, unknown> = { ...progress.comp };
      sanitizePastDateField(comp, "countedChickDate");
      sanitizePastDateField(comp, "perfectChickDate");
      // عدّادات المنافسة بنفس سقوف quiz (نقاط الأسبوع مليون والمجموع
      // عشرة ملايين وباقي عدّادات الأسبوع مليون) وweekKey تاريخ حقيقي
      // موحّد غير مستقبلي بعد بكرة UTC — كانت بتعدي كما هي فتقدر تتخزن
      // قيم مستحيلة تبقى أساس تحقق لوحة الصدارة الخادمي. الغايب يفضل
      // غايبًا والعميل بيدمج افتراضياته.
      if ("weekPoints" in comp) comp.weekPoints = sanitizeCappedCounter(comp.weekPoints, 1000000);
      if ("totalPoints" in comp) comp.totalPoints = sanitizeCappedCounter(comp.totalPoints, 10000000);
      for (const k of ["weekChickPerfect", "weekWird", "weekRounds", "weekStories", "weekChallenge", "countedChick", "countedRounds", "countedStories"]) {
        if (k in comp) comp[k] = sanitizeCappedCounter(comp[k], 1000000);
      }
      if ("weekKey" in comp) {
        const canon = canonSanitizeDateKey(comp.weekKey);
        comp.weekKey = canon && !isFutureBeyondTomorrowUtc(canon) ? canon : "";
      }
      if ("hidden" in comp) comp.hidden = comp.hidden === true;
      if ("weekDone" in comp) comp.weekDone = comp.weekDone === true;
      progress.comp = comp;
    }
  }
  // أيام الورد المنجزة: تواريخ حقيقية موحّدة بلا تكرار ولا مستقبل
  // (بعد بكرة UTC) ومرتبة زمنيًا — زي العميل عند التحميل
  if ("wirdDone" in progress) {
    progress.wirdDone = [...new Set((Array.isArray(progress.wirdDone) ? progress.wirdDone : [])
      .map((x) => canonSanitizeDateKey(x))
      .filter((x): x is string => x !== null && !isFutureBeyondTomorrowUtc(x)))]
      .sort((a, b) => {
        const [ay = 1970, am = 1, ad = 1] = a.split("-").map(Number);
        const [by = 1970, bm = 1, bd = 1] = b.split("-").map(Number);
        return Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd);
      });
  }
  // أيام رمضان ١–٣٠ بس بمفاتيح موحّدة («01» بتبقى «1»)، وكل يوم مفاتيح
  // f/t/h/w الصريحة true بس — «yes» والزائد واليوم الفارغ بيُسقطوا
  if ("ramadanDays" in progress) {
    const cleanRamadan: Record<string, { f?: boolean; t?: boolean; h?: boolean; w?: boolean }> = {};
    if (isPlainRecord(progress.ramadanDays)) {
      for (const [k, v] of Object.entries(progress.ramadanDays)) {
        if (!/^\s*\d{1,2}\s*$/.test(k) || !isPlainRecord(v)) continue;
        const dn = Number(k);
        if (dn < 1 || dn > 30) continue;
        const day: { f?: boolean; t?: boolean; h?: boolean; w?: boolean } = {};
        if (v.f === true) day.f = true;
        if (v.t === true) day.t = true;
        if (v.h === true) day.h = true;
        if (v.w === true) day.w = true;
        if (Object.keys(day).length > 0) cleanRamadan[String(dn)] = day;
      }
    }
    progress.ramadanDays = cleanRamadan;
  }
  // «قطار رمضان»: محطات ١–٣٠ بمفاتيح موحّدة وتواريخ حقيقية غير مستقبلية
  if ("ramadanTrainDone" in progress) {
    const cleanTrain: Record<string, string> = {};
    if (isPlainRecord(progress.ramadanTrainDone)) {
      for (const [k, v] of Object.entries(progress.ramadanTrainDone)) {
        if (!/^\s*\d{1,2}\s*$/.test(k)) continue;
        const n = Number(k);
        const dv = canonSanitizeDateKey(v);
        if (n >= 1 && n <= 30 && dv && !isFutureBeyondTomorrowUtc(dv)) cleanTrain[String(n)] = dv;
      }
    }
    progress.ramadanTrainDone = cleanTrain;
  }
  // «رحلة النور» و«سنة اليوم»: تنقية خادمية موازية لتنقية العميل عند
  // التحميل حرفيًا (App.tsx) — كانتا بيعدّوا كما هما فبيتخزّنوا
  // ويتصدّروا ويستوردوا بمعرّفات/تواريخ فاسدة أو مستقبلية. رحلة النور
  // محطاتها j01–j48 بس (مرآة dar-salam-journey.tsx) وقيمها تواريخ
  // حقيقية موحّدة، وسنة اليوم مفاتيحها تواريخ حقيقية موحّدة وقيمها
  // معرّفات سنن أصلية (SUNAN_ITEMS في data.ts: sunan-1 لحد sunan-23،
  // تتحدّث هنا مع العميل لو زادت) أو custom- بصيغة العميل المحدودة.
  // اختلافان مقصودان عن العميل: «المستقبلي» هنا بعد بكرة UTC (سماح
  // فارق المنطقة الزمنية المعتاد في الملف) لا بعد يوم الجهاز، فتاريخ
  // بكرة UTC بيعدي هنا والعميل بيسقطه لو لسه مستقبلي عنده؛ وسنة قبل
  // ١٠٠ بتتسقط زي canonDateKey عند العميل (منشئ Date المحلي بيحوّلها
  // لـ١٩٠٠+) رغم إن canonSanitizeDateKey العامة بتقبلها. العميل ما
  // بيفرضش حد عدد/حجم فوق كده (رحلة النور محكومة بمعرّفاتها الـ٤٨،
  // وسنة اليوم يوم لكل تاريخ فتاريخها الشرعي بيطول مع العمر) فلا سقف
  // إضافي هنا يحذف قيمًا شرعية — حد حجم progressJson الكلي هو الحارس.
  const canonJourneySunnahDate = (v: unknown): string | null => {
    const canon = canonSanitizeDateKey(v);
    if (!canon || isFutureBeyondTomorrowUtc(canon)) return null;
    return Number(canon.split("-")[0]) >= 100 ? canon : null;
  };
  if ("journeyDone" in progress) {
    const cleanJourney: Record<string, string> = {};
    if (isPlainRecord(progress.journeyDone)) {
      for (const [k, v] of Object.entries(progress.journeyDone)) {
        const dv = canonJourneySunnahDate(v);
        if (/^j(0[1-9]|[1-3]\d|4[0-8])$/.test(k) && dv) cleanJourney[k] = dv;
      }
    }
    progress.journeyDone = cleanJourney;
  }
  if ("sunnahDone" in progress) {
    const sunnahIds = new Set(Array.from({ length: 23 }, (_, i) => `sunan-${i + 1}`));
    const cleanSunnah: Record<string, string> = {};
    if (isPlainRecord(progress.sunnahDone)) {
      for (const [k, v] of Object.entries(progress.sunnahDone)) {
        const dk = canonJourneySunnahDate(k);
        if (dk && typeof v === "string" && (sunnahIds.has(v) || /^custom-[a-z0-9-]{1,70}$/i.test(v))) {
          cleanSunnah[dk] = v;
        }
      }
    }
    progress.sunnahDone = cleanSunnah;
  }
  // حالة التراجع عن آخر تسجيل ختمة: بلا بصمة نصية غير فارغة مفيش تراجع
  // أصلًا (null)، والقضاء المعلّق ١–٣٦٥٠ مقربًا وإلا صفر، وموضع الورد
  // يوم ١–٣٦٥٠ وصفحة ١–٦٠٤ وإلا null، والبصمة مقصوصة عند ٥٠٠ حرف
  if ("khatmaUndo" in progress) {
    const ku = progress.khatmaUndo;
    if (!isPlainRecord(ku) || typeof ku.sig !== "string" || !ku.sig) {
      progress.khatmaUndo = null;
    } else {
      const stop = isPlainRecord(ku.wirdStop) ? ku.wirdStop : null;
      progress.khatmaUndo = {
        pendingQada: isFiniteNumber(ku.pendingQada) && ku.pendingQada >= 1 && ku.pendingQada <= 3650
          ? Math.round(ku.pendingQada) : 0,
        wirdStop: stop && isFiniteNumber(stop.day) && isFiniteNumber(stop.page)
          && stop.day >= 1 && stop.day <= 3650 && stop.page >= 1 && stop.page <= 604
          ? { day: Math.round(stop.day), page: Math.round(stop.page) } : null,
        sig: ku.sig.slice(0, 500),
      };
    }
  }
  // عدّاد «صلّوا عليه»: اليوم بسقف مليون والمجموع بسقف عشرة ملايين،
  // والهدف اليومي من قائمته المعروضة بس وإلا الافتراضي ١٠٠
  if ("salawatToday" in progress) progress.salawatToday = sanitizeCappedCounter(progress.salawatToday, 1000000);
  if ("salawatTotal" in progress) progress.salawatTotal = sanitizeCappedCounter(progress.salawatTotal, 10000000);
  if ("salawatGoal" in progress) {
    progress.salawatGoal = progress.salawatGoal === 100 || progress.salawatGoal === 300
      || progress.salawatGoal === 500 || progress.salawatGoal === 1000 ? progress.salawatGoal : 100;
  }
  // عدّادات وحالة «مسابقات دينية» (التفاصيل في sanitizeQuizProgress)
  if ("quiz" in progress) progress.quiz = sanitizeQuizProgress(progress.quiz);
  return stripLegacyMushafBookmarks(progress);
}
function sanitizeProgressJson(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPlainRecord(parsed) ? JSON.stringify(sanitizeProgressValue(parsed)) : "{}";
  } catch {
    return "{}";
  }
}

// [prefs-sanitize:start]
// افتراضيات أوقات التذكير من DEFAULT_PREFS في العميل حرفيًا.
const PREFS_TIME_DEFAULTS: Record<string, string> = {
  morningTime: "05:30",
  eveningTime: "17:30",
  wakeTime: "05:00",
  sleepTime: "22:30",
  duhaTime: "08:00",
  mulkTime: "21:30",
  wirdTime: "20:00",
  qiyamTime: "02:00",
  kahfTime: "09:00",
  fastingTime: "20:00",
};
// مفاتيح بوليانية بافتراضي كل حقل في العميل: قيمة غير بوليانية (نص/رقم
// من بيانات تالفة) كانت بتتحسب مفعّلة بمجرد وجودها
const PREFS_BOOLEAN_DEFAULTS: Record<string, boolean> = {
  notifMorning: true, notifAzkarEvening: true, notifWird: true,
  notifWake: true, notifSleep: true, notifDuha: true, notifMulk: true,
  azkarSound: true, floatAlerts: true, prayerNotify: true,
  adhanEnabled: true, prayerDst: false, prayerVibrate: false,
  timeFormat24: false, iftarAlarm: true, suhoorAlarm: true,
  alarmsRamadanOnly: false, bubbleHidden: false, bubbleOff: false,
  overlayAlerts: false, iqamaEnabled: false, fajrExtraAlarm: false,
  mushafPackInstalled: false,
};
// مفاتيح «المقفول صراحةً بس مقفول» في العميل (القيمة !== false): الغايب
// أو التالف شغّال، فغير البولياني بيبقى true لا افتراضيًا آخر
const PREFS_ON_UNLESS_FALSE = ["notificationTone", "duaAfterAdhan", "notifKahf", "notifFasting"];
// مفاتيح «المفعّل صراحةً بس مفعّل» في العميل (القيمة === true)
const PREFS_ON_ONLY_TRUE = ["notifQiyam", "notifSalawat", "onboardingDone"];
// مدد الدقائق بخيارات واجهاتها وافتراضي كل حقل، زي sanitizeMinuteOption
const PREFS_MINUTE_OPTIONS: Record<string, { options: number[]; fallback: number }> = {
  prayerNotifyMinutes: { options: [5, 10, 15, 20, 30], fallback: 10 },
  suhoorAlarmMinutes: { options: [15, 30, 45, 60, 90], fallback: 30 },
  iqamaMinutes: { options: [10, 15, 20, 25, 30], fallback: 20 },
  fajrExtraMinutes: { options: [5, 10, 15, 20, 30], fallback: 15 },
  khutbaMinutes: { options: [15, 20, 30, 45, 60], fallback: 30 },
};
// معرّفات معروفة من قوائم العميل: مدن مصر والعالم (ALL_CITIES)، طرق
// الحساب (CALC_METHODS)، المؤذنون (MUEZZIN_VOICES)، قرّاء المكتبة
// الصوتية (RECITERS) — الغريب بيرجع لافتراضي الحقل زي العميل
const PREFS_CITY_IDS = new Set((
  "cairo giza alexandria port-said suez ismailia mansoura tanta zagazig damietta " +
  "kafr-el-sheikh benha shibin damanhur faiyum beni-suef minya asyut sohag qena luxor aswan " +
  "hurghada marsa-matrouh arish makkah madinah riyadh jeddah dubai abu-dhabi doha kuwait-city " +
  "manama muscat amman jerusalem beirut damascus baghdad khartoum tripoli tunis algiers rabat " +
  "istanbul ankara kuala-lumpur jakarta london paris berlin madrid new-york toronto"
).split(" "));
const PREFS_METHOD_IDS = new Set([
  "egyptian", "umm-al-qura", "mwl", "isna", "kuwait", "qatar", "dubai", "turkey", "hanafi",
]);
const PREFS_ADHAN_VOICE_IDS = new Set((
  "afasy refaat makkah madinah husary mustafa suraihi minshawi abdulbasit banna tablawi nuayna " +
  "tobar omran naqshbandi ali-mulla essam-bukhari ahmed-nahhas maher-muaiqly ghamdi dosari qatami " +
  "fares-abbad raad-kurdi islam-sobhi"
).split(" "));
const PREFS_RECITER_IDS = new Set((
  "r112m112 r118m118 r51m51 r123m123 r102m102 r54m54 r31m31 r30m30 r92m92 r86m86 r81m81 r74m74 " +
  "r1m1 r5m5 r109m109 r20m20 r12m12 r112m113 r118m119 r51m53 r121m122 r106m10912 r10m10 r102m133 " +
  "r106m106 r107m107 r108m108 r109m320 r110m110 r111m111 r112m114 r115m210 r115m115 r116m117 " +
  "r116m116 r118m270 r118m269 r118m120 r121m121 r125m288 r125m125 r126m126 r127m127 r129m196 " +
  "r129m182 r129m180 r129m129 r13m13 r134m134 r136m136 r138m138 r139m139 r14m14 r149m149 r151m151 " +
  "r152m152 r159m159 r16m16 r160m160 r161m161 r163m163 r164m164 r165m165 r17m17 r178m232 r178m178 " +
  "r18m18 r181m181 r193m193 r197m197 r198m198 r201m201 r201m199 r202m202 r203m203 r206m206 " +
  "r208m208 r21m21 r211m211 r21136m10914 r21148m10915 r21181m340 r21182m10904 r21183m10905 " +
  "r21184m10906 r21186m10908 r21187m10909 r21193m10913 r21196m10917 r21197m10918 r21199m10920 " +
  "r212m212 r21201m10922 r21202m10923 r21203m10925 r21204m10926 r217m217 r219m219 r22m22 r221m221 " +
  "r225m225 r229m229 r230m230 r236m236 r237m287 r24m24 r243m243 r244m244 r245m245 r248m248 r25m25 " +
  "r250m250 r251m251 r252m252 r254m254 r256m256 r257m257 r259m259 r260m260 r265m301 r265m285 " +
  "r265m280 r265m279 r265m278 r265m276 r265m265 r267m267 r268m268 r27m27 r271m271 r272m296 r273m273 " +
  "r274m274 r275m275 r277m277 r278m289 r279m291 r280m292 r281m293 r282m294 r283m295 r284m297 " +
  "r285m298 r286m299 r287m302 r288m303 r290m306 r3m3 r300m300 r301m307 r302m314 r304m316 r32m32 " +
  "r33m33 r36m36 r38m38 r39m330 r39m329 r39m328 r39m327 r39m326 r39m325 r39m324 r39m323 r39m322 " +
  "r39m39 r4m4 r40m40 r42m42 r43m43 r44m44 r46m46 r47m283 r48m48 r49m49 r50m50 r51m52 r55m55 " +
  "r56m56 r58m58 r59m59 r6m6 r60m60 r61m61 r62m62 r63m63 r64m258 r64m65 r64m64 r66m66 r67m67 " +
  "r69m69 r70m70 r71m71 r72m72 r74m305 r74m75 r76m76 r77m77 r78m78 r79m282 r8m8 r80m80 r87m87 " +
  "r88m88 r89m89 r9m9 r91m91 r93m93 r95m95 r96m96 r97m97 r98m284"
).split(" "));
const PREFS_FASTING_KIND_KEYS = [
  "monThu", "white", "shawwal", "arafah", "ashura", "tasua", "muharram", "shaban", "dhulHijjah",
];
function isValidPrefsTime(v: unknown): boolean {
  if (typeof v !== "string") return false;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  return !!m && Number(m[1]) <= 23 && Number(m[2]) <= 59;
}
// تاريخ ختمة زي dateKey في khatma.ts: حقيقي وسنة معقولة لخطة قراءة
// (٢٠٠٠–٢١٠٠) وموحّد بلا أصفار بادئة، والفاسد فارغ
function sanitizeKhatmaDateKey(v: unknown): string {
  const canon = canonSanitizeDateKey(v);
  if (!canon) return "";
  const y = Number(canon.split("-")[0]);
  return y >= 2000 && y <= 2100 ? canon : "";
}
function sanitizeKhatmaDateField(obj: Record<string, unknown>, key: string): void {
  if (key in obj) obj[key] = sanitizeKhatmaDateKey(obj[key]);
}
// أرقام أيام/أجزاء منقّاة زي cleanNums في khatma.ts: داخل النطاق،
// مقربّة، فريدة، مرتبة، وبسقف عدد
function sanitizeKhatmaNums(v: unknown, min: number, max: number, limit: number): number[] {
  return [...new Set((Array.isArray(v) ? v : [])
    .filter((x): x is number => isFiniteNumber(x) && x >= min && x <= max)
    .map(Math.round))].sort((a, b) => a - b).slice(0, limit);
}
function sanitizeKhatmaStreak(v: unknown): number {
  return isFiniteNumber(v) && v > 0 ? Math.min(36500, Math.floor(v)) : 0;
}
function sanitizePrefsKhatma(raw: unknown): unknown {
  // ختمة مش كائن عادي مفيهاش تقدم يتحفظ: كائن فارغ والعميل يدمج افتراضيه
  if (!isPlainRecord(raw)) return {};
  const k: Record<string, unknown> = { ...raw };
  for (const key of ["start", "lastDay", "todayDone", "targetDate", "planStart", "pausedAt", "completedAt"]) {
    sanitizeKhatmaDateField(k, key);
  }
  // مدة الخطة ١–٦٠٤ (افتراضي ٣٠) وصفحات اليوم يتعاد حسابها منها، وأول
  // صفحة في المقطع ١–٦٠٤، والجزء الحالي ١–٣٠ — بدلالات khatma.ts
  let planDays = 30;
  if ("days" in k) {
    const v = isFiniteNumber(k.days) ? Math.round(k.days) : 30;
    planDays = v < 1 ? 30 : Math.min(604, v);
    k.days = planDays;
  }
  if ("pagesPerDay" in k) k.pagesPerDay = Math.max(1, Math.floor(604 / planDays));
  if ("segFromPage" in k) {
    k.segFromPage = isFiniteNumber(k.segFromPage)
      ? Math.max(1, Math.min(604, Math.round(k.segFromPage))) : 1;
  }
  if ("juz" in k) {
    k.juz = isFiniteNumber(k.juz) && k.juz >= 1 && k.juz <= 30 ? Math.round(k.juz) : 1;
  }
  if ("doneJuz" in k) k.doneJuz = sanitizeKhatmaNums(k.doneJuz, 1, 30, 30);
  if ("doneDays" in k) k.doneDays = sanitizeKhatmaNums(k.doneDays, 1, 3650, 4000);
  if ("missed" in k) {
    k.missed = (Array.isArray(k.missed) ? k.missed : [])
      .filter((m): m is Record<string, unknown> => isPlainRecord(m) && typeof m.day === "number")
      .map((m) => ({ ...m, day: Math.round(m.day as number), qada: m.qada === true }))
      .filter((m) => (m.day as number) >= 1 && (m.day as number) <= 3650)
      .slice(0, 4000);
  }
  if ("streak" in k) k.streak = sanitizeKhatmaStreak(k.streak);
  if ("bestStreak" in k) {
    // أفضل سلسلة ما تنزلش عن الحالية المنقّاة زي العميل
    const streak = typeof k.streak === "number" ? k.streak : 0;
    k.bestStreak = Math.max(streak, sanitizeKhatmaStreak(k.bestStreak));
  }
  if ("intention" in k) {
    k.intention = typeof k.intention === "string" ? k.intention.slice(0, 200) : "";
  }
  if ("pendingQada" in k) {
    k.pendingQada = isFiniteNumber(k.pendingQada) && k.pendingQada >= 1 && k.pendingQada <= 3650
      ? Math.round(k.pendingQada) : 0;
  }
  if ("completionArchived" in k) k.completionArchived = k.completionArchived === true;
  if ("wirdStop" in k && k.wirdStop !== null) {
    const stop = k.wirdStop;
    k.wirdStop = isPlainRecord(stop) && isFiniteNumber(stop.day) && isFiniteNumber(stop.page)
      && stop.day >= 1 && stop.day <= 3650 && stop.page >= 1 && stop.page <= 604
      ? { ...stop, day: Math.round(stop.day), page: Math.round(stop.page) }
      : null;
  }
  // خطة نشطة بلا تاريخ بداية صالح بتتقفل وإيقاف مؤقت بلا يوم إيقاف
  // صالح بيتلغي، من غير مسح أي تقدم صالح تاني
  if ("active" in k) k.active = k.active === true && sanitizeKhatmaDateKey(k.start) !== "";
  if ("paused" in k) k.paused = k.paused === true && sanitizeKhatmaDateKey(k.pausedAt) !== "";
  if ("history" in k) {
    // سجل ختمة سابقة نهايته فاسدة/غايبة بيُسقط، وآخر ٢٠٠ سجل بس،
    // ومدتاه بسقف ٣٦٥٠ ونيته ٢٠٠ حرف — زي العميل
    k.history = (Array.isArray(k.history) ? k.history : [])
      .filter(isPlainRecord)
      .map((h) => ({
        ...h,
        start: sanitizeKhatmaDateKey(h.start),
        end: sanitizeKhatmaDateKey(h.end),
        days: isFiniteNumber(h.days) && h.days >= 1 ? Math.min(3650, Math.round(h.days)) : 30,
        actualDays: isFiniteNumber(h.actualDays) && h.actualDays >= 1 ? Math.min(3650, Math.round(h.actualDays)) : 30,
        intention: typeof h.intention === "string" ? h.intention.slice(0, 200) : "",
      }))
      .filter((h) => h.end !== "")
      .slice(-200);
  }
  if ("adjustLog" in k) {
    // آخر ٢٠ تظبيطًا، وصفحة البدء ١–٦٠٤، والأيام قبل كل تظبيط منقّاة
    k.adjustLog = (Array.isArray(k.adjustLog) ? k.adjustLog : [])
      .filter(isPlainRecord)
      .map((a) => ({
        ...a,
        date: sanitizeKhatmaDateKey(a.date),
        fromPage: isFiniteNumber(a.fromPage) ? Math.max(1, Math.min(604, Math.round(a.fromPage))) : 1,
        prevDoneDays: sanitizeKhatmaNums(a.prevDoneDays, 1, 3650, 4000),
      }))
      .slice(-20);
  }
  if ("lastAction" in k && k.lastAction !== null) {
    const action = k.lastAction;
    const days = isPlainRecord(action) ? sanitizeKhatmaNums(action.days, 1, 3650, 4000) : [];
    if (!isPlainRecord(action)
      || (action.kind !== "wird" && action.kind !== "qada" && action.kind !== "qadaAll")
      || days.length === 0) {
      k.lastAction = null;
    } else {
      const clean: Record<string, unknown> = {
        ...action,
        days,
        prevStreak: sanitizeKhatmaStreak(action.prevStreak),
        prevLastDay: sanitizeKhatmaDateKey(action.prevLastDay),
        prevTodayDone: sanitizeKhatmaDateKey(action.prevTodayDone),
        date: sanitizeKhatmaDateKey(action.date),
      };
      // غياب أفضل سلسلة سابقة = غير معروف فتفضل غايبة، والفاسدة تُسقط
      // لغيابها، والصفر الصريح يفضل صفرًا
      if ("prevBestStreak" in clean) {
        if (isFiniteNumber(action.prevBestStreak)) {
          clean.prevBestStreak = Math.min(36500, Math.max(0, Math.floor(action.prevBestStreak)));
        } else {
          delete clean.prevBestStreak;
        }
      }
      k.lastAction = clean;
    }
  }
  return k;
}
function sanitizePrefsValue(value: unknown): unknown {
  if (!isPlainRecord(value)) return value;
  const prefs: Record<string, unknown> = { ...value };
  for (const [key, fallback] of Object.entries(PREFS_TIME_DEFAULTS)) {
    if (key in prefs && !isValidPrefsTime(prefs[key])) prefs[key] = fallback;
  }
  for (const [key, fallback] of Object.entries(PREFS_BOOLEAN_DEFAULTS)) {
    if (key in prefs && typeof prefs[key] !== "boolean") prefs[key] = fallback;
  }
  for (const key of PREFS_ON_UNLESS_FALSE) {
    if (key in prefs) prefs[key] = prefs[key] !== false;
  }
  for (const key of PREFS_ON_ONLY_TRUE) {
    if (key in prefs) prefs[key] = prefs[key] === true;
  }
  if ("dark" in prefs) {
    prefs.dark = prefs.dark === true ? true : prefs.dark === false ? false : null;
  }
  // مقاييس الخط بنطاقات واجهاتها، وحجم صوت الأذان ٠–١
  if ("fontScale" in prefs) {
    prefs.fontScale = isFiniteNumber(prefs.fontScale) && prefs.fontScale >= 0.8 && prefs.fontScale <= 1.6
      ? prefs.fontScale : 1;
  }
  if ("mushafFontScale" in prefs) {
    prefs.mushafFontScale = isFiniteNumber(prefs.mushafFontScale)
      && prefs.mushafFontScale >= 0.8 && prefs.mushafFontScale <= 1.45 ? prefs.mushafFontScale : 1;
  }
  if ("mushafTheme" in prefs) {
    prefs.mushafTheme = prefs.mushafTheme === "cream" || prefs.mushafTheme === "white"
      || prefs.mushafTheme === "night" ? prefs.mushafTheme : "cream";
  }
  if ("adhanVolume" in prefs) {
    prefs.adhanVolume = isFiniteNumber(prefs.adhanVolume) && prefs.adhanVolume >= 0 && prefs.adhanVolume <= 1
      ? prefs.adhanVolume : 1;
  }
  // تقديم/تأخير الأذان بيُقرّب وبيقف عند ±٣٠ دقيقة، والهجري يوم واحد
  if ("adhanOffsetMinutes" in prefs) {
    prefs.adhanOffsetMinutes = isFiniteNumber(prefs.adhanOffsetMinutes)
      ? Math.max(-30, Math.min(30, Math.round(prefs.adhanOffsetMinutes))) : 0;
  }
  if ("hijriOffsetDays" in prefs) {
    prefs.hijriOffsetDays = prefs.hijriOffsetDays === -1 || prefs.hijriOffsetDays === 1
      ? prefs.hijriOffsetDays : 0;
  }
  for (const [key, { options, fallback }] of Object.entries(PREFS_MINUTE_OPTIONS)) {
    if (key in prefs) {
      prefs[key] = typeof prefs[key] === "number" && options.includes(prefs[key]) ? prefs[key] : fallback;
    }
  }
  // iftarAlarmMinutes حقل توافق بلا واجهة: نطاق معقول بس
  if ("iftarAlarmMinutes" in prefs) {
    prefs.iftarAlarmMinutes = isFiniteNumber(prefs.iftarAlarmMinutes)
      && prefs.iftarAlarmMinutes >= 0 && prefs.iftarAlarmMinutes <= 180 ? prefs.iftarAlarmMinutes : 10;
  }
  // طوابع محفوظة: رقم موجب ولا أبعد من يوم قدام (فارق ساعة جهاز) —
  // قيمة مستقبلية ضخمة كانت بتجمّد الحكم المبني عليها على طول
  const stampCap = Date.now() + 86400000;
  for (const key of ["permSnoozeAt", "permBannerDismissedAt", "permSeenAt", "permAllGrantedAt", "bubbleSeenBroadcastAt"]) {
    if (key in prefs) {
      prefs[key] = isFiniteNumber(prefs[key]) && prefs[key] > 0 && prefs[key] <= stampCap ? prefs[key] : 0;
    }
  }
  if ("bubbleSeenDay" in prefs) prefs.bubbleSeenDay = canonSanitizeDateKey(prefs.bubbleSeenDay) ?? "";
  // إحداثيات فقاعة معقولة بس: قيمة ضخمة كانت بتخفيها برّه الشاشة على طول
  if ("bubblePos" in prefs && prefs.bubblePos !== null) {
    const bp = prefs.bubblePos;
    if (!isPlainRecord(bp) || !isFiniteNumber(bp.x) || !isFiniteNumber(bp.y)
      || Math.abs(bp.x) > 10000 || Math.abs(bp.y) > 10000) {
      prefs.bubblePos = null;
    }
  }
  // تذكير الصلاة على النبي: مرات من خياراته وأيام معروفة بس بلا تكرار
  if ("salawatTimes" in prefs) {
    prefs.salawatTimes = prefs.salawatTimes === 1 || prefs.salawatTimes === 2
      || prefs.salawatTimes === 3 || prefs.salawatTimes === 5 ? prefs.salawatTimes : 3;
  }
  if ("salawatDays" in prefs) {
    prefs.salawatDays = [...new Set((Array.isArray(prefs.salawatDays) ? prefs.salawatDays : [])
      .filter((d): d is string => d === "sat" || d === "sun" || d === "mon" || d === "tue"
        || d === "wed" || d === "thu" || d === "fri"))];
  }
  if ("preAlertSet" in prefs) {
    prefs.preAlertSet = prefs.preAlertSet === "b" ? "b" : "a";
  }
  // مفاتيح أنواع الصيام: المقفول صراحةً بس مقفول، والغايب يفضل غايبًا
  if ("fastingKinds" in prefs) {
    if (!isPlainRecord(prefs.fastingKinds)) {
      prefs.fastingKinds = Object.fromEntries(PREFS_FASTING_KIND_KEYS.map((key) => [key, true]));
    } else {
      const kinds: Record<string, unknown> = { ...prefs.fastingKinds };
      for (const key of PREFS_FASTING_KIND_KEYS) {
        if (key in kinds) kinds[key] = kinds[key] !== false;
      }
      prefs.fastingKinds = kinds;
    }
  }
  // تنبيه كل صلاة لوحدها: غير البولياني شغّال زي العميل، والغايب غايب
  if ("prayerAlerts" in prefs) {
    if (!isPlainRecord(prefs.prayerAlerts)) {
      prefs.prayerAlerts = { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true };
    } else {
      const alerts: Record<string, unknown> = { ...prefs.prayerAlerts };
      for (const key of ["fajr", "dhuhr", "asr", "maghrib", "isha"]) {
        if (key in alerts && typeof alerts[key] !== "boolean") alerts[key] = true;
      }
      prefs.prayerAlerts = alerts;
    }
  }
  // مدينة مخصصة: اسم مقصوص المسافات بحد ٨٠ حرفًا وإحداثيات حقيقية وtz
  // في نطاق الأرض، والحقول الزائدة تُسقط — أي جزء فاسد بيسقط المدينة
  // كلها لـnull فترجع المواقيت والقبلة للمدينة المختارة/الافتراضية
  if ("prayerCustomCity" in prefs && prefs.prayerCustomCity !== null) {
    const cc = prefs.prayerCustomCity;
    const valid = isPlainRecord(cc)
      && typeof cc.name === "string" && cc.name.trim() !== ""
      && isFiniteNumber(cc.lat) && cc.lat >= -90 && cc.lat <= 90
      && isFiniteNumber(cc.lng) && cc.lng >= -180 && cc.lng <= 180
      && (cc.tz === undefined || (isFiniteNumber(cc.tz) && cc.tz >= -12 && cc.tz <= 14));
    prefs.prayerCustomCity = valid
      ? {
        name: (cc as Record<string, unknown>).name as string,
        lat: (cc as Record<string, unknown>).lat,
        lng: (cc as Record<string, unknown>).lng,
        ...(typeof (cc as Record<string, unknown>).tz === "number"
          ? { tz: (cc as Record<string, unknown>).tz } : {}),
      }
      : null;
    if (valid) {
      const clean = prefs.prayerCustomCity as Record<string, unknown>;
      clean.name = (clean.name as string).trim().slice(0, 80).trimEnd();
    }
  }
  // قيم معدودة بمعرّفات معروفة بس: الغريب كان بيقع لبديل صامت في
  // الحساب ويفضل محفوظًا غلط في الاختيار المعروض، و«custom» من غير
  // مدينة مخصصة صالحة بترجع للقاهرة بدل اختيار معلّق بلا مدينة
  if ("prayerCity" in prefs) {
    const city = prefs.prayerCity;
    if (city === "custom") {
      if (!isPlainRecord(prefs.prayerCustomCity)) prefs.prayerCity = "cairo";
    } else if (typeof city !== "string" || !PREFS_CITY_IDS.has(city)) {
      prefs.prayerCity = "cairo";
    }
  }
  // إحداثيات «موقعي» ما تعيشش مع مدينة يدوية (أو غايبة = الافتراضية):
  // لو المدينة المختارة مش «custom» فالمدينة المخصصة بتتصفّر، فلا تفضل
  // إحداثيات قديمة محفوظة/مصدّرة ترجع تحيي موضعًا المستخدم سابه
  if ("prayerCustomCity" in prefs && prefs.prayerCity !== "custom") {
    prefs.prayerCustomCity = null;
  }
  if ("prayerMethod" in prefs
    && (typeof prefs.prayerMethod !== "string" || !PREFS_METHOD_IDS.has(prefs.prayerMethod))) {
    prefs.prayerMethod = "egyptian";
  }
  if ("adhanVoice" in prefs
    && (typeof prefs.adhanVoice !== "string" || !PREFS_ADHAN_VOICE_IDS.has(prefs.adhanVoice))) {
    prefs.adhanVoice = "afasy";
  }
  if ("audioReciter" in prefs
    && (typeof prefs.audioReciter !== "string" || !PREFS_RECITER_IDS.has(prefs.audioReciter))) {
    prefs.audioReciter = "r112m112";
  }
  if ("khatma" in prefs) prefs.khatma = sanitizePrefsKhatma(prefs.khatma);
  return prefs;
}
function sanitizePrefsJson(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPlainRecord(parsed) ? JSON.stringify(sanitizePrefsValue(parsed)) : "{}";
  } catch {
    return "{}";
  }
}
// [prefs-sanitize:end]
// [sanitize:end]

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

// نطاق البيانات: المفضلة والتقدم والإعدادات مربوطة بصاحبها على حدة،
// وإشارة accountId بتحدد نوع النطاق:
// - موجب: حساب مسجّل صاحب جلسة صالحة (معرّفات الحسابات تبدأ من 1).
// - سالب: نطاق زائر مستقل لكل جهاز. العميل بيبعت للزائر توكنًا ثابتًا
//   على جهازه بصيغة guest-<uuid>، والخادم بيشتق منه معرّف نطاق سالبًا
//   حتميًا من بصمة SHA-256 (أول ٥٢ بت) — التوكن الخام نفسه مش محفوظ في
//   أي جدول ولا جدول نطاقات جديد ولا ترحيل: أعمدة account_id الصحيحة
//   الحالية بتستوعب السالب، وتصادمه مع حساب حقيقي مستحيل بالإشارة.
//   حدود الاشتقاق: تصادم زائرين مختلفين في نفس النطاق احتمال عيد ميلاد
//   على ٥٢ بت (≈٥٫٥×١٠^-٥ عند مليون زائر)، ومن يملك التوكن يملك النطاق
//   (حامل التوكن زي جلسة الحساب)، ولا إلغاء/تدوير خادميًا ولا مسار حذف
//   بيانات زائر — نطاق جهاز ضاع توكنه بيبقى يتيمًا غير قابل للوصول.
// - صفر: لا نطاق. التوكن الفارغ بتاع عميل قديم ما بقاش يقرأ ولا يكتب
//   ولا يصدّر ولا يستورد النطاق المشترك القديم 0 (بياناته مهجورة غير
//   قابلة للنسبة لزائر بعينه، فلا ترحيل لها)، ومحتوى الإدارة وسجل أرشيف
//   الخادم بس اللي لسه بيتحفظوا فيه كمشترك عام.
// - توكن غير فارغ مش جلسة حية ومش guest-<uuid> سليم الصيغة (حساب
//   اتحذف/خرج من جهاز تاني/جلسة ماتت/صيغة زائر فاسدة): توكن ميت —
//   قراءاته افتراضية فارغة زي الفارغ بالظبط (لا تسريب من 0 ولا قفل
//   لفتح التطبيق)، وكتاباته مرفوضة بخطأ جلسة منتهية زي ما كانت.
// أفعال المسجلين فقط بترفض الزائر (السالب) زي الفارغ بالظبط: الزائر
// مش حساب، وما بيظهرش في إحصاء الحسابات ولا قائمة الإدارة ولا اللوحتين.
const SESSION_EXPIRED_ERROR = "انتهت الجلسة، سجّل الدخول من جديد";
// رفض واضح لعميل قديم لسه بيبعت توكنًا فارغًا في فعل صريح من المستخدم
// (تصدير/استيراد/تسجيل إشعارات): ما ينفعش نجاح بلا أثر يوهّمه إن ملفه
// اتصدّر أو استُورد وهو ما حصلش. كتابات المزامنة الخلفية (إعدادات/
// تقدم/مفضلة) بالعكس نجاح بلا أثر، عشان طابور مزامنة عميل قديم يفرغ
// من غير إعادة محاولة للأبد وشارة معلّقة — ونسخه المحلية على جهازه زي
// ما هي، الخادم بس ما بقاش بيخزّن في النطاق المشترك.
const EMPTY_GUEST_TOKEN_ERROR = "العملية دي للزائر محتاجة تحديث التطبيق الأول — حدّث التطبيق أو سجّل الدخول وحاول تاني";
const GUEST_TOKEN_RE = /^guest-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
// معرّف نطاق الزائر: -(أول ٥٢ بت من SHA-256 للتوكن المطبّع + 1)، في
// النطاق [-2^52, -1] — عدد صحيح آمن في JS وSQLite، ومش صفر أبدًا.
async function guestScopeIdForToken(token: string): Promise<number> {
  const data = new TextEncoder().encode(`sayahdin-guest-scope-v1:${token.toLowerCase()}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  let value = 0;
  for (let i = 0; i < 6; i++) value = value * 256 + (digest[i] ?? 0);
  value = value * 16 + ((digest[6] ?? 0) >> 4);
  return -(value + 1);
}
// عمر جلسة الحساب: ٩٠ يومًا من إنشائها (sessions.created_at الموجود أصلًا،
// فلا عمود انتهاء ولا ترحيل). التوكن المنتهي بيترفض وصفّه بيتحذف أول ما
// يتقدّم، فيبقى توكنًا ميتًا زي جلسة خرجت. توكنات الزوار guest-<uuid> مش
// جلسات خادمية أصلًا فمش بتتأثر. الجلسات القديمة اللي عدّى عليها ٩٠ يوم
// قبل التعديل ده هتنتهي عند أول استخدام بعد نشره — ده المقصود.
const SESSION_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
function isSessionExpired(createdAt: Date, now: number = Date.now()): boolean {
  return createdAt.getTime() + SESSION_MAX_AGE_MS <= now;
}
type AccountScope = {
  accountId: number; // موجب حساب، سالب زائر، صفر فارغ/ميت (لا نطاق)
  deadToken: boolean;
  kind: "account" | "guest" | "empty" | "dead";
};
async function resolveAccountScope(ctx: Ctx, token: string): Promise<AccountScope> {
  if (!token) return { accountId: schema.GUEST_ACCOUNT_ID, deadToken: false, kind: "empty" };
  if (GUEST_TOKEN_RE.test(token)) {
    return { accountId: await guestScopeIdForToken(token), deadToken: false, kind: "guest" };
  }
  const db = ctx.db<typeof schema>();
  const sess = await db.select().from(schema.sessions).where(eq(schema.sessions.token, token));
  const row = sess[0];
  if (row && isSessionExpired(row.createdAt)) {
    await db.delete(schema.sessions).where(eq(schema.sessions.token, token));
    return { accountId: schema.GUEST_ACCOUNT_ID, deadToken: true, kind: "dead" };
  }
  const accountId = row?.accountId;
  return accountId === undefined || accountId <= 0
    ? { accountId: schema.GUEST_ACCOUNT_ID, deadToken: true, kind: "dead" }
    : { accountId, deadToken: false, kind: "account" };
}
// صف جلسة حي لتوكن حساب، أو null لو مفيش جلسة أو انتهت (المنتهية بتتحذف).
// للأفعال اللي بتقرأ sessions مباشرة بدل resolveAccountScope (getAccount
// وupdateAccount وdeleteAccount) عشان الانتهاء يبقى فعليًا في كل الطرق.
async function liveSessionRow(ctx: Ctx, token: string) {
  if (!token || GUEST_TOKEN_RE.test(token)) return null;
  const db = ctx.db<typeof schema>();
  const sess = await db.select().from(schema.sessions).where(eq(schema.sessions.token, token));
  const row = sess[0];
  if (!row) return null;
  if (isSessionExpired(row.createdAt)) {
    await db.delete(schema.sessions).where(eq(schema.sessions.token, token));
    return null;
  }
  return row;
}
async function accountIdForToken(ctx: Ctx, token: string): Promise<number> {
  return (await resolveAccountScope(ctx, token)).accountId;
}
// هل المعرّف حساب مسجّل فعلًا؟ الزائر السالب والفارغ/الميت صفر مش حسابات.
function isRegisteredAccountId(accountId: number): boolean {
  return accountId > 0;
}
// نطاق كتابة: حساب صاحب جلسة صالحة أو زائر بتوكنه أو فارغ قديم (بيرجع
// صفر، وكل فعل كتابة بيقرر سلوكه معاه: مزامنة خلفية نجاح بلا أثر، ولوحة
// صدارة/إشعارات حساب تجاهل)، والرمز الميت بيرمي خطأ جلسة منتهية قبل أي
// كتابة. الأفعال اللي ردها فيه ok/error بتستخدم resolveAccountScope
// وترجع الخطأ في شكل ردها.
async function writeAccountId(ctx: Ctx, token: string): Promise<number> {
  const scope = await resolveAccountScope(ctx, token);
  if (scope.deadToken) throw new Error(SESSION_EXPIRED_ERROR);
  return scope.accountId;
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

// ---------- حدود المحاولات (rate limiting) ----------
// مفيش IP في سياق الفعل (Ctx ما فيهوش عنوان العميل)، فالمفاتيح هي المتاح:
// دخول الحساب بمفتاح بصمة بريده، دخول الإدارة بمفتاح واحد، إنشاء الحسابات
// لكل بريد + نافذة عامة، وتقارير الأعطال لكل حساب/نطاق زائر + نافذة عامة،
// ومحاولات كلمة المرور الحالية جوه جلسة قائمة بمفاتيح منفصلة تمامًا:
// تحديث الحساب (تغيير كلمة المرور/سؤال الأمان معًا) لكل حساب، وحذف الحساب
// لكل حساب، وتغيير كلمة مرور الإدارة للإدارة — فلا قفل منهم بيقفل الدخول
// ولا استرجاع سؤال الأمان، ولا العكس.
// التخزين في جدول rate_limits (ترحيل 0021) لا الذاكرة: الحدود بتفضل بعد
// إعادة التشغيل ولو الخادم بقى أكتر من نسخة، ونجاح الدخول/الإنشاء بيحذف
// الصف فيصفّر العداد. القفل تصاعدي: ٥ محاولات فاشلة في نافذة ربع ساعة
// بتقفل ١٥ دقيقة، والقفل اللي بعده من غير نجاح بينهما ٣٠ دقيقة (السقف).
// حدوده الصريحة: قفل دخول الحساب بمفتاح البريد معناه إن مهاجمًا يعرف بريد
// صاحب الحساب يقدر يقفل دخوله مؤقتًا بتعمّد الغلط — مقايضة معروفة ضد
// تخمين كلمة المرور، والقفل قصير واسترجاع سؤال الأمان مش مقفول بيه.
// والنوافذ العامة (إنشاء/أعطال) سقوفها سخية لأنها بلا IP: بتمنع الفيضان
// الآلي وما تعطّلش استخدامًا طبيعيًا، لكنها مش بديل حدّ لكل IP لو توفّر.
const RATE_MAX_FAILURES = 5;
const RATE_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LOCK_BASE_MS = 15 * 60 * 1000;
const RATE_LOCK_MAX_MS = 30 * 60 * 1000;
const REGISTER_GLOBAL_MAX_PER_HOUR = 30;
const CRASH_PER_SCOPE_MAX_PER_HOUR = 20;
const CRASH_GLOBAL_MAX_PER_HOUR = 300;
const RATE_HOUR_MS = 60 * 60 * 1000;
// مفاتيح محاولات كلمة المرور الحالية جوه جلسة قائمة: منفصلة عن مفاتيح
// الدخول (login:/admin-login) وعن بعضها، فتخمينها من جلسة مسروقة بيقف
// من غير ما يقفل دخول صاحب الحساب ولا استرجاعه بسؤال الأمان. تحديث
// الحساب مفتاح واحد لتغيير كلمة المرور وسؤال الأمان معًا عشان التناوب
// بينهما ما يضاعفش المحاولات، والحذف مفتاحه لوحده لكل حساب.
const accountUpdatePasswordRateKey = (accountId: number) => `acct-current-password:update:${accountId}`;
const accountDeletePasswordRateKey = (accountId: number) => `acct-current-password:delete:${accountId}`;
const ADMIN_CHANGE_PASSWORD_RATE_KEY = "admin-current-password:change";

async function rateKeyHash(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(digest).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
function rateWaitLabel(retryAfterMs: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60000));
  return minutes === 1 ? "دقيقة واحدة" : minutes === 2 ? "دقيقتين" : `${arDigits(minutes)} دقيقة`;
}
// تنظيف انتهازي: صفوف حدّ قديمة (أكتر من أسبوع بلا تحديث) مالهاش لازمة —
// أطول قفل ٣٠ دقيقة وأطول نافذة ساعة، فحذفها ما بيغيّرش أي حدّ شغّال.
async function pruneRateLimits(db: AdminDb): Promise<void> {
  try {
    await db.delete(schema.rateLimits).where(lt(schema.rateLimits.updatedAt, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)));
  } catch { /* التنظيف تحسين بس: فشله ما يبوّظش الفعل نفسه */ }
}
// هل المفتاح مقفول دلوقتي؟ ولو القفل خلص بيتصفّر العداد (lock_count باقي
// عشان القفل الجاي يطول) وبيتسمح بالمحاولة.
async function rateLockStatus(db: AdminDb, key: string): Promise<{ locked: boolean; retryAfterMs: number }> {
  const rows = await db.select().from(schema.rateLimits).where(eq(schema.rateLimits.key, key));
  const row = rows[0];
  if (!row?.lockedUntil) return { locked: false, retryAfterMs: 0 };
  const remaining = row.lockedUntil.getTime() - Date.now();
  if (remaining > 0) return { locked: true, retryAfterMs: remaining };
  await db.update(schema.rateLimits)
    .set({ attempts: 0, lockedUntil: null, windowStartedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.rateLimits.key, key));
  return { locked: false, retryAfterMs: 0 };
}
// تسجيل محاولة فاشلة في جملة SQL واحدة ذرّية: المحاولات المتزامنة ما
// تقدرش تعدّي الحد بقراءة نفس العداد، والقفل الشغّال ما بيتمددش ولا
// بيتحسب عليه فشل جديد. بيرجع هل دي كانت آخر محاولة واتقفل، وفاضل كام.
async function recordRateFailure(db: AdminDb, key: string): Promise<{ locked: boolean; retryAfterMs: number; remaining: number }> {
  const now = Date.now();
  const rows = await db.all<{ attempts: number; locked_until: number | null }>(sql`
    INSERT INTO rate_limits (key, attempts, window_started_at, locked_until, lock_count, updated_at)
    VALUES (${key}, 1, ${now}, NULL, 0, ${now})
    ON CONFLICT(key) DO UPDATE SET
      attempts = CASE
        WHEN locked_until IS NOT NULL AND locked_until > ${now} THEN attempts
        WHEN locked_until IS NOT NULL OR ${now} - window_started_at >= ${RATE_FAILURE_WINDOW_MS} THEN 1
        WHEN attempts + 1 >= ${RATE_MAX_FAILURES} THEN 0
        ELSE attempts + 1 END,
      window_started_at = CASE
        WHEN locked_until IS NOT NULL AND locked_until > ${now} THEN window_started_at
        WHEN locked_until IS NOT NULL OR ${now} - window_started_at >= ${RATE_FAILURE_WINDOW_MS}
          OR attempts + 1 >= ${RATE_MAX_FAILURES} THEN ${now}
        ELSE window_started_at END,
      locked_until = CASE
        WHEN locked_until IS NOT NULL AND locked_until > ${now} THEN locked_until
        WHEN locked_until IS NULL AND ${now} - window_started_at < ${RATE_FAILURE_WINDOW_MS}
          AND attempts + 1 >= ${RATE_MAX_FAILURES}
          THEN ${now} + CASE WHEN lock_count <= 0 THEN ${RATE_LOCK_BASE_MS} ELSE ${RATE_LOCK_MAX_MS} END
        ELSE NULL END,
      lock_count = CASE
        WHEN locked_until IS NULL AND ${now} - window_started_at < ${RATE_FAILURE_WINDOW_MS}
          AND attempts + 1 >= ${RATE_MAX_FAILURES} THEN lock_count + 1
        ELSE lock_count END,
      updated_at = CASE
        WHEN locked_until IS NOT NULL AND locked_until > ${now} THEN updated_at
        ELSE ${now} END
    RETURNING attempts, locked_until
  `);
  const row = rows[0];
  const lockedUntil = row?.locked_until ?? null;
  if (lockedUntil !== null && lockedUntil > now) {
    return { locked: true, retryAfterMs: lockedUntil - now, remaining: 0 };
  }
  const attempts = row?.attempts ?? 1;
  return { locked: false, retryAfterMs: 0, remaining: Math.max(0, RATE_MAX_FAILURES - attempts) };
}
// النجاح بيصفّر العداد والقفل وتصاعد القفل معًا.
async function clearRateLimit(db: AdminDb, key: string): Promise<void> {
  await db.delete(schema.rateLimits).where(eq(schema.rateLimits.key, key));
}
// حذف كل صفوف حدود حساب بيتحذف: مفاتيح بريده (دخول/إنشاء ببصمة البريد)
// ومفاتيح معرّفه (أعطاله وتكرارها، ومحاولات كلمة المرور الحالية تحديثًا
// وحذفًا) — فلا قفل ولا عدّاد ولا بصمة بريد بتفضل بعد حذف «كل البيانات».
// الصفوف العامة (register:global وcrash:global وcrash:anon) مش بتاعة
// الحساب وبتفضل زي ما هي، ومفاتيح الإدارة والزوار ما بتتلمسش.
async function deleteAccountRateLimits(db: AdminDb, accountId: number, email: string): Promise<void> {
  const emailHash = await rateKeyHash(email.trim().toLowerCase());
  await db.delete(schema.rateLimits).where(inArray(schema.rateLimits.key, [
    `login:${emailHash}`,
    `register:${emailHash}`,
    `crash:acct:${accountId}`,
    accountUpdatePasswordRateKey(accountId),
    accountDeletePasswordRateKey(accountId),
  ]));
  // مفاتيح منع تكرار تقارير أعطال الحساب: crash:acct:<id>:dup:<hash>
  await db.delete(schema.rateLimits)
    .where(like(schema.rateLimits.key, `crash:acct:${accountId}:dup:%`));
}
// فحص حصة نافذة ثابتة من غير استهلاك: فيه مكان ولا لأ، ولو مفيش فاضل
// قد إيه على نهاية النافذة. لتقارير الأعطال: الحصص بتتفحص الأول فلا
// مفتاح تكرار بيستهلك على تقرير هيترفض بالحصة أصلًا.
async function peekRateQuota(
  db: AdminDb, key: string, max: number, windowMs: number,
): Promise<{ allowed: boolean; retryAfterMs: number }> {
  const now = Date.now();
  const rows = await db.select().from(schema.rateLimits).where(eq(schema.rateLimits.key, key));
  const row = rows[0];
  if (!row || now - row.windowStartedAt.getTime() >= windowMs || row.attempts < max) {
    return { allowed: true, retryAfterMs: 0 };
  }
  return { allowed: false, retryAfterMs: row.windowStartedAt.getTime() + windowMs - now };
}
// نافذة حجم ثابتة (إنشاء حسابات/تقارير أعطال): بيستهلك مكانًا لو فيه في
// جملة SQL واحدة ذرّية (المتزامن ما يعدّيش السقف)، وإلا بيرفض بمدة
// الانتظار لحد نهاية النافذة. مش قفل فشل: العداد ما بيتصفّرش بنجاح،
// بيتصفّر بانتهاء النافذة بس. windowStartedAt بيرجع عشان تحرير مكان
// اتستهلك في نفس النافذة لو عملية مركّبة اترفضت بعد الاستهلاك.
async function consumeRateQuota(
  db: AdminDb, key: string, max: number, windowMs: number,
): Promise<{ allowed: boolean; retryAfterMs: number; windowStartedAt: number }> {
  const now = Date.now();
  const rows = await db.all<{ window_started_at: number }>(sql`
    INSERT INTO rate_limits (key, attempts, window_started_at, locked_until, lock_count, updated_at)
    VALUES (${key}, 1, ${now}, NULL, 0, ${now})
    ON CONFLICT(key) DO UPDATE SET
      attempts = CASE WHEN ${now} - window_started_at >= ${windowMs} THEN 1 ELSE attempts + 1 END,
      window_started_at = CASE WHEN ${now} - window_started_at >= ${windowMs} THEN ${now} ELSE window_started_at END,
      locked_until = NULL,
      lock_count = 0,
      updated_at = ${now}
    WHERE ${now} - window_started_at >= ${windowMs} OR attempts < ${max}
    RETURNING window_started_at
  `);
  const row = rows[0];
  if (row) return { allowed: true, retryAfterMs: 0, windowStartedAt: row.window_started_at };
  const peek = await peekRateQuota(db, key, max, windowMs);
  return { allowed: false, retryAfterMs: peek.retryAfterMs || windowMs, windowStartedAt: 0 };
}
// تحرير مكان حصة اتستهلك في نافذة بعينها (عملية مركّبة اترفضت بعد ما
// استهلكت جزءًا منها): بينقّص العداد لو النافذة لسه هي هي، وبيحذف
// الصف لو وصل صفر — فلا استهلاك بيضيع على عملية ما اتقبلتش، ولا
// استهلاك عملية تانية في نافذة جديدة بيتلغي بالغلط.
async function releaseRateQuota(db: AdminDb, key: string, windowStartedAt: number): Promise<void> {
  if (!windowStartedAt) return;
  await db.run(sql`
    UPDATE rate_limits
    SET attempts = attempts - 1, updated_at = ${Date.now()}
    WHERE key = ${key} AND window_started_at = ${windowStartedAt} AND attempts > 0
  `);
  await db.delete(schema.rateLimits).where(and(
    eq(schema.rateLimits.key, key),
    eq(schema.rateLimits.windowStartedAt, new Date(windowStartedAt)),
    eq(schema.rateLimits.attempts, 0),
  ));
}
function rateFailureSuffix(r: { locked: boolean; retryAfterMs: number; remaining: number }): string {
  if (r.locked) return ` — ودي كانت آخر محاولة، الدخول وقف مؤقتًا، جرّب تاني بعد ${rateWaitLabel(r.retryAfterMs)}`;
  const label = r.remaining === 1 ? "محاولة واحدة" : r.remaining === 2 ? "محاولتين" : `${arDigits(r.remaining)} محاولات`;
  return ` — فاضل ${label} قبل ما الدخول يقف مؤقتًا`;
}
// رسائل محاولات كلمة المرور الحالية جوه جلسة قائمة: نفس إيقاع الدخول
// (فاضل كام محاولة، والقفل بزمن انتظاره) بس باسم العملية الواقفة نفسها.
function currentPasswordFailureSuffix(
  r: { locked: boolean; retryAfterMs: number; remaining: number },
  operation: string,
): string {
  if (r.locked) return ` — ودي كانت آخر محاولة، ${operation} وقف مؤقتًا، جرّب تاني بعد ${rateWaitLabel(r.retryAfterMs)}`;
  const label = r.remaining === 1 ? "محاولة واحدة" : r.remaining === 2 ? "محاولتين" : `${arDigits(r.remaining)} محاولات`;
  return ` — فاضل ${label} قبل ما ${operation} يقف مؤقتًا`;
}
function currentPasswordLockError(operation: string, retryAfterMs: number): string {
  return `محاولات كلمة المرور الحالية الغلط كتير — ${operation} واقف مؤقتًا، جرّب تاني بعد ${rateWaitLabel(retryAfterMs)}`;
}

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

// حماية SSRF لعناوين Web Push: الـendpoint بييجي من العميل والخادم
// بيبعت له POST، فلا يُقبل ولا يُرسَل إلا لمضيفات خدمات الدفع المعروفة
// دي بس — FCM (كروم/أندرويد)، Mozilla (فايرفوكس)، Apple (سفاري)، وWNS
// بتاع مايكروسوفت (إيدج/ويندوز) بنطاقاته الفرعية *.notify.windows.com.
// HTTPS فقط، بلا بيانات مستخدم في الرابط، ومنفذ افتراضي/٤٤٣ فقط، وبلا
// جزء fragment، وlocalhost وعناوين IP (خاصة أو محجوزة أو أي IP حرفي)
// والنطاقات الداخلية مرفوضة صراحة حتى قبل مطابقة القائمة. التحقق ده
// بيتنفذ عند تسجيل الاشتراك، ودفاعيًا تاني قبل أي fetch في sendWebPush
// فصف قديم مزروع بعنوان داخلي/غير معروف ما بيُضربش أبدًا وبيتحذف.
const PUSH_EXACT_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);
const PUSH_SUBSCRIPTIONS_PER_SCOPE_MAX = 20;
function isAllowedPushEndpoint(endpoint: string): boolean {
  if (!endpoint || endpoint.length > 2000 || endpoint !== endpoint.trim()) return false;
  if (/[\s\\\u0000-\u001f\u007f]/.test(endpoint)) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  // محرّك URL بيشيل المنفذ الافتراضي ٤٤٣، فأي منفذ باقي غيره مرفوض
  if (url.port !== "" && url.port !== "443") return false;
  if (url.hash !== "") return false;
  const host = url.hostname.toLowerCase();
  if (!host || host.endsWith(".")) return false;
  // localhost والنطاقات الداخلية/المحجوزة وأي IP حرفي (v4 أو v6، خاص
  // أو محجوز أو عام): خدمات الدفع المعروفة أسماء مضيفات لا عناوين IP
  if (
    host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")
    || host.endsWith(".internal") || host.endsWith(".invalid") || host.endsWith(".test")
    || host.endsWith(".example") || host.endsWith(".onion") || host.endsWith(".home.arpa")
    || host.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  ) return false;
  // كل وسم في المضيف سليم الشكل (حروف/أرقام/شرطة، لا يبدأ ولا ينتهي بشرطة)
  if (!host.split(".").every((label) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label))) return false;
  if (PUSH_EXACT_HOSTS.has(host)) return true;
  // WNS: نطاق فرعي واحد على الأقل تحت notify.windows.com، لا المضيف نفسه
  return host.endsWith(".notify.windows.com");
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
// ميت (404/410 من خدمة الدفع — يتحذف) أو عنوانه مش من مضيفات الدفع
// المعروفة (صف قديم/مزروع: بيتحذف من غير ما يتبعت له أي طلب)، failed
// فشل مؤقت أو دائم تاني.
async function sendWebPush(
  sub: { endpoint: string; p256dh: string; auth: string },
  payload: string,
  keys: { publicKey: string; privateKey: string },
  urgency: "normal" | "high" = "normal",
): Promise<"sent" | "gone" | "failed"> {
  // دفاع أخير قبل الشبكة: نفس قائمة المضيفات بتاعة التسجيل، فلا صف
  // قديم بعنوان داخلي/غير معروف بيتحول لطلب POST من الخادم (SSRF)
  if (!isAllowedPushEndpoint(sub.endpoint)) return "gone";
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
      // لا تتبّع تحويلات: خدمة دفع شرعية ما بتحوّلش POST الإشعار، وتتبّع
      // تحويلة كان ممكن يودّي الطلب لمضيف برّه القائمة المسموحة
      redirect: "manual",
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

// حذف بايتات صور من مخزن الكائنات (الصورة الشخصية وصور البصمات) عند حذف
// الحساب أو البصمة أو رفضها أو إزالة الصورة الشخصية: المفاتيح بتتجمع قبل حذف
// الصفوف، وغياب صورة أو فشل حذف مفتاح واحد ما بيكسّرش حذف الصفوف نفسه.
// واجهة المنصة فيها blobs.delete (نوع BlobClient في @hatch/space-sdk)؛
// والفحص على وجودها وقت التشغيل بيحمي من مضيف/بديل محلي لسه ما نفّذهاش —
// في الحالة دي حذف الصفوف بيكمل والبايتات بتفضل لحد ما المضيف يضيف الحذف.
async function deletePhotoBlobs(ctx: Ctx, keys: Iterable<string | null | undefined>): Promise<void> {
  const unique = [...new Set([...keys].filter((k): k is string => !!k))];
  if (unique.length === 0) return;
  const del = ctx.blobs.delete;
  if (typeof del !== "function") return;
  for (const key of unique) {
    try {
      await del.call(ctx.blobs, key);
    } catch { /* صورة غائبة أصلًا أو حذفها فشل: حذف الصفوف ما يقفش عليها */ }
  }
}

// ---------- الأمان الاجتماعي: مساعدات الحظر والإيقاف والإشعارات ----------
type SocialDb = ReturnType<typeof getDb>;

async function accountRowById(db: SocialDb, id: number): Promise<AccountRow | null> {
  if (!isRegisteredAccountId(id)) return null;
  const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, id));
  return rows[0] ?? null;
}

// بيرجع خطأ الإيقاف لو حساب صاحب الجلسة موقوف، وnull لو شغّال أو ضيف.
// بيُستخدم في كل إجراء نشر/تفاعل: الموقوف يقدر يقرا بس، ما يقدرش ينشر ولا يتفاعل.
async function suspendedErrorForToken(ctx: Ctx, token: string): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const accountId = await accountIdForToken(ctx, token);
  if (!isRegisteredAccountId(accountId)) return null;
  const row = await accountRowById(db, accountId);
  if (row && isAccountSuspended(row)) return suspensionMessage(row);
  return null;
}

// معرّفات الحسابات اللي صاحب الجلسة حاظرهم (مجموعة فاضية للضيف)
async function blockedIdsFor(db: SocialDb, accountId: number): Promise<Set<number>> {
  if (!isRegisteredAccountId(accountId)) return new Set();
  const rows = await db.select().from(schema.blocks).where(eq(schema.blocks.blockerAccountId, accountId));
  return new Set(rows.map((r) => r.blockedAccountId));
}

// هل فيه حظر في أي اتجاه بين حسابين؟ (بيمنع التفاعل بينهم في الاتجاهين)
async function hasBlockBetween(db: SocialDb, a: number, b: number): Promise<boolean> {
  if (!isRegisteredAccountId(a) || !isRegisteredAccountId(b) || a === b) return false;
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

// هل مؤلف محتوى بعينه موقوف حاليًا؟ بذور الإدارة (accountId = 0، بلا حساب)
// مش موقوفة أبدًا، والحساب المحذوف مش موقوف — زي منطق القوائم العامة بالظبط
// (الموقوفون بس اللي محتواهم بيختفي).
async function isAuthorSuspended(db: SocialDb, authorAccountId: number): Promise<boolean> {
  if (!isRegisteredAccountId(authorAccountId)) return false;
  const author = await accountRowById(db, authorAccountId);
  return !!author && isAccountSuspended(author);
}

// تصفح قوائم مراجعة الإدارة: دفعة ثابتة 200 بترتيب ثابت (المعلّق أولًا ثم
// الأحدث، وكاسر التعادل المعرّف تنازليًا) عشان الدفعات ما تكررش ولا تسقط
// عناصر بينها ما دامت البيانات ما اتغيرتش بين الطلبات. الحقول دي بتتزاد فوق
// شكل الرد الحالي، والعميل القديم بلا offset بياخد الدفعة الأولى زي قبل.
const REVIEW_PAGE_SIZE = 200;
const reviewPageFields = {
  total: z.number(),
  pendingTotal: z.number(),
  hasMore: z.boolean(),
  nextOffset: z.number(),
  offset: z.number(),
  pageSize: z.number(),
};
function reviewPage<T extends { id: number }>(
  sorted: T[],
  offset: number,
  isPending: (item: T) => boolean,
): { page: T[]; total: number; pendingTotal: number; hasMore: boolean; nextOffset: number; offset: number; pageSize: number } {
  const page = sorted.slice(offset, offset + REVIEW_PAGE_SIZE);
  const nextOffset = offset + page.length;
  return {
    page,
    total: sorted.length,
    pendingTotal: sorted.filter(isPending).length,
    hasMore: nextOffset < sorted.length,
    nextOffset,
    offset,
    pageSize: REVIEW_PAGE_SIZE,
  };
}


// ---------- تحقق لوحتي الصدارة خادميًا ----------
// weekKey عند العميل تاريخ سبت بداية الأسبوع المحلي بصيغة YYYY-M-D بلا
// أصفار بادئة (weekStartKey في App.tsx). الخادم بيحسب سبت أسبوعه الحالي
// بـUTC وبيقبل السبت ده واللي قبله واللي بعده بس: اللي قبله لعميل غرب UTC
// لسه في أسبوعه بعد ما الخادم دخل أسبوعًا جديدًا، واللي بعده لعميل شرق
// UTC (مصر UTC+2) دخل السبت قبل الخادم بساعات. أي مفتاح تاني (أسبوع
// قديم/مستقبلي بعيد/مش سبت/صيغة فاسدة) بيترفض فما تتكتبش نقاط في أسبوع
// مش الحالي. القراءة (getLeaderboard) ما بتتقيّدش: صفوف أسبوع قديم ما
// بتتكتبش أصلًا بعد التعديل ده، وقراءتها مش خطر.
function saturdayWeekKeyUtc(offsetWeeks: number, now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 1) % 7) + offsetWeeks * 7); // getUTCDay: السبت = 6
  return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
}
function isAcceptableWeekKey(weekKey: string): boolean {
  const canon = canonSanitizeDateKey(weekKey);
  if (!canon || canon !== weekKey.trim()) return false;
  return canon === saturdayWeekKeyUtc(-1) || canon === saturdayWeekKeyUtc(0) || canon === saturdayWeekKeyUtc(1);
}
// سقف النقاط المتحقق منه من تقدم الحساب المتزامن خادميًا (progress.comp /
// progress.quiz): لو التقدم المحفوظ لنفس الأسبوع، النقاط ما تعدّيش نقاطه
// + هامش سخي لنقاط اتكسبت ولسه حفظ تقدمها ما وصلش (ترتيب مزامنة العميل
// الطبيعي مش مضمون: حفظ التقدم في طابور ومزامنة اللوحة طلب مستقل، فربط
// صارم بنقاط التقدم المحفوظ كان هيجمّد اللوحة تحت نقاط شرعية). الهامش
// ١٠٠٠٠: أكتر بكتير من كسب جلسة واحدة شرعية (جولة مسابقات كاملة ٢٠٠
// نقطة)، والتكرار ما بيرفعش السقف لأنه مربوط بالتقدم المحفوظ لا بصف
// اللوحة. لو مفيش تقدم محفوظ أو تقدمه لأسبوع تاني (أول مزامنة/أسبوع
// جديد) مفيش أساس تحقق فبيعدي المطلوب بسقفه العام مليون.
// حدّ التحقق الصريح: التقدم نفسه من العميل (saveProgress بيقبل comp/quiz
// منقّاة بسقوف بس)، فاللي يزوّر تقدمه يقدر يزوّر نقاطه — القيد ده بيمنع
// تضخيم اللوحة لوحدها من غير تزوير تقدم متسق معاها، ومش حماية كاملة ضد
// عميل معدّل؛ الحماية الكاملة محتاجة حساب النقاط خادميًا من أحداث موقعة،
// وده خارج نطاق التعديل ده.
const LEADERBOARD_UNVERIFIED_DELTA = 10000;
async function verifiedLeaderboardPoints(
  db: SocialDb, accountId: number, kind: "comp" | "quiz", weekKey: string, requested: number,
): Promise<number> {
  const rows = await db.select().from(schema.userData)
    .where(and(eq(schema.userData.key, "progress"), eq(schema.userData.accountId, accountId)));
  const raw = rows[0]?.value;
  if (!raw) return requested;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return requested; }
  if (!isPlainRecord(parsed)) return requested;
  const clean = sanitizeProgressValue(parsed) as Record<string, unknown>;
  const section = clean[kind];
  if (!isPlainRecord(section) || section.weekKey !== weekKey) return requested;
  const stored = typeof section.weekPoints === "number" ? section.weekPoints : 0;
  return Math.min(requested, stored + LEADERBOARD_UNVERIFIED_DELTA);
}

// ---------- تصفح القوائم العامة (أحدث ١٠٠ ما بقتش سقفًا صامتًا) ----------
// دفعة ثابتة ١٠٠ بترتيب ثابت: الأحدث created_at أولًا وكاسر التعادل
// المعرّف تنازليًا، فالدفعات بـoffset ما بتكررش ولا بتسقط عناصر طول ما
// البيانات ثابتة بين الطلبات. الحقول إضافية فوق شكل الرد الحالي والعميل
// القديم بلا offset بياخد الدفعة الأولى زي قبل بالظبط؛ عقد العميل الجديد:
// يمرر offset (وmineOffset لقائمة «بصمتي/أسئلتي» في نفس الفعل)، ويعتمد
// total للعداد الكلي وnextOffset (وmineNextOffset) لجلب الدفعة التالية
// طول ما hasMore (وmineHasMore) true. و«بصمتي» وحدها فيها كمان
// minePendingTotal: كل بصمات المستخدم pending لعدّاد «قيد المراجعة»
// في مجلدها (الدفعة الأولى مقصوصة فعدّها بينقص).
const PUBLIC_PAGE_SIZE = 100;
const publicPageFields = {
  total: z.number(),
  hasMore: z.boolean(),
  nextOffset: z.number(),
  pageSize: z.number(),
  offset: z.number(),
};
const minePageFields = {
  mineTotal: z.number(),
  mineHasMore: z.boolean(),
  mineNextOffset: z.number(),
  mineOffset: z.number(),
  minePageSize: z.number(),
};
function newestFirst<T extends { id: number; createdAt: Date }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
}
function publicPage<T>(sorted: T[], offset: number): { page: T[]; total: number; hasMore: boolean; nextOffset: number; pageSize: number; offset: number } {
  const page = sorted.slice(offset, offset + PUBLIC_PAGE_SIZE);
  const nextOffset = offset + page.length;
  return { page, total: sorted.length, hasMore: nextOffset < sorted.length, nextOffset, pageSize: PUBLIC_PAGE_SIZE, offset };
}

async function createAppNotification(
  db: SocialDb,
  p: { accountId: number; kind: string; title: string; body: string; refType?: string; refId?: number },
): Promise<void> {
  if (!isRegisteredAccountId(p.accountId)) return;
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

// مرآة قائمة المصادر الخارجية المعتمدة لمساعد «سيهدين» (الأصل في
// assistant-sources.ts بالخادم الخفيف — المعرّف والاسم ونوع الوصول بس،
// واختبار بيقارن المعرّفات عشان النسختين ما ينحرفوش). دار الإفتاء
// المصرية مش في القائمة بقرار المالك وما ترجعش.
const ASSISTANT_APPROVED_SOURCES: { id: string; category: string; name: string; mode: string }[] = [
  { id: "quran-foundation", category: "قرآن وتفسير", name: "Quran.com", mode: "api-token" },
  { id: "dorar", category: "حديث وتخريج", name: "الدرر السنية", mode: "api-token" },
  { id: "hadeethenc", category: "حديث وأذكار", name: "موسوعة الأحاديث النبوية", mode: "api-open" },
  { id: "islamweb", category: "فتاوى وسيرة", name: "إسلام ويب", mode: "reference" },
  { id: "azhar-fatwa", category: "فتاوى", name: "مركز الأزهر العالمي للفتوى الإلكترونية", mode: "reference" },
  { id: "hisn", category: "أذكار وأدعية", name: "حصن المسلم — موقع الشيخ سعيد بن وهف القحطاني", mode: "reference" },
  { id: "quranpedia", category: "قرآن وتفسير", name: "الموسوعة القرآنية Quranpedia", mode: "api-open" },
  { id: "sunnah", category: "حديث", name: "Sunnah.com", mode: "api-token" },
  { id: "islamqa", category: "فتاوى وسيرة", name: "الإسلام سؤال وجواب", mode: "reference" },
  { id: "binbaz", category: "فتاوى", name: "موقع الشيخ ابن باز", mode: "reference" },
  { id: "binothaimeen", category: "فتاوى", name: "موقع الشيخ ابن عثيمين", mode: "reference" },
  { id: "shamela", category: "سيرة وتاريخ", name: "المكتبة الشاملة — كتب مختارة للسيرة والتاريخ", mode: "reference" },
  { id: "iifa", category: "فتاوى النوازل", name: "مجمع الفقه الإسلامي الدولي", mode: "reference" },
  { id: "turath-seera", category: "سيرة نبوية", name: "تراث — كتب سيرة مختارة", mode: "api-open" },
  { id: "sakina-atlas", category: "سيرة نبوية", name: "أطلس سكينة للسيرة", mode: "reference" },
  { id: "mp3quran", category: "تلاوة قرآن", name: "MP3Quran — تلاوات القرآن", mode: "api-open" },
  { id: "quranenc", category: "ترجمات معاني القرآن", name: "موسوعة القرآن الكريم QuranEnc — ترجمات المعاني", mode: "api-open" },
  { id: "turath-general", category: "كتب مختارة", name: "تراث — كتب مختارة في التفسير والحديث والفقه واللغة", mode: "api-open" },
  { id: "aladhan", category: "مواقيت وهجري وقبلة", name: "AlAdhan — مواقيت وهجري وقبلة", mode: "api-open" },
];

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
    description: "Returns the favorites, preferences, and reading progress of the scope owning the token — a signed-in account, or the per-device guest scope of a guest-<uuid> token — plus the shared admin content. An empty token (old client) or a dead session token gets empty defaults, never the legacy shared guest scope. Mushaf bookmarks are device-only: they are not part of the synced progress and are never returned by the server.",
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
      const scope = await resolveAccountScope(ctx, args.token);
      // فارغ/ميت: افتراضيات فارغة — النطاق المشترك القديم 0 مقفول ومش
      // بيتقرا لأي حد، وبياناته القديمة مهجورة غير قابلة للنسبة لزائر.
      const readable = scope.kind === "account" || scope.kind === "guest";
      const favs = readable
        ? await db
          .select()
          .from(schema.favorites)
          .where(eq(schema.favorites.accountId, scope.accountId))
          .orderBy(asc(schema.favorites.id))
        : [];
      const scopedRows = readable
        ? await db.select().from(schema.userData).where(eq(schema.userData.accountId, scope.accountId))
        : [];
      const scoped = new Map(scopedRows.map((r) => [r.key, r.value]));
      // بصمة كلمة مرور الإدارة ما بتتبعتش لأي عميل أبدًا: بتتشال من المحتوى هنا،
      // والعميل يعرف بس هل الإدارة ليها كلمة مرور ولا لسه (عشان يعرض الإعداد أو الفتح)
      const adminStripped = stripAdminPasswordHash(await readAdminJsonRaw(db));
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
        prefsJson: sanitizePrefsJson(scoped.get("prefs") ?? "{}"),
        progressJson: sanitizeProgressJson(scoped.get("progress") ?? "{}"),
        adminJson: adminStripped.json,
        adminHasPassword: (await adminCredentialRow(db)) !== null || adminStripped.legacyHash !== "",
      };
    },
  }),

  toggleFavorite: defineAction({
    description: "Adds a favorite item or removes it if it is already favorited, within the scope owning the token — a signed-in account or the per-device guest scope of a guest-<uuid> token. An empty token (old client) succeeds with no server effect and never touches the legacy shared scope; a dead session token is rejected as an expired session.",
    request: z.object({
      token: z.string().max(200).default(""),
      itemKey: z.string().min(1).max(200),
      itemType: z.string().min(1).max(40),
      // حدود العنوان/الجسم/المصدر من حساب أقصى مفضلة شرعية مركّبة
      // عند تعريف الثوابت فوق (FAVORITE_*_MAX)
      title: z.string().min(1).max(FAVORITE_TITLE_MAX),
      body: z.string().min(1).max(FAVORITE_BODY_MAX),
      meta: z.string().max(FAVORITE_META_MAX).default(""),
    }),
    response: z.object({ ok: z.literal(true), favorited: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; favorited: boolean }> {
      const db = ctx.db<typeof schema>();
      const accountId = await writeAccountId(ctx, args.token);
      // فارغ قديم: نجاح بلا أثر (favorited:false = الخادم ما خزّنش حاجة)
      if (accountId === schema.GUEST_ACCOUNT_ID) return { ok: true, favorited: false };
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
    description: "Saves the app preferences (dark mode, font size, notifications) for the scope owning the token — a signed-in account or the per-device guest scope of a guest-<uuid> token. An empty token (old client) succeeds with no server effect; a dead session token is rejected as an expired session.",
    request: z.object({ token: z.string().max(200).default(""), prefsJson: z.string().max(PREFS_JSON_MAX) }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const accountId = await writeAccountId(ctx, args.token);
      if (accountId === schema.GUEST_ACCOUNT_ID) return { ok: true }; // فارغ قديم: نجاح بلا أثر
      const prefsJson = sanitizePrefsJson(args.prefsJson);
      await db
        .insert(schema.userData)
        .values({ key: "prefs", accountId, value: prefsJson, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: [schema.userData.key, schema.userData.accountId],
          set: { value: prefsJson, updatedAt: new Date() },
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
      // محتوى الإدارة عام لصاحب التطبيق: يُحفظ دائمًا في النطاق العام المشترك (0)،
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
    description: "Verifies the admin password on the server and returns a 12-hour admin session token. Migrates a legacy client-side password hash (from older admin content) to a server-side PBKDF2 credential on first successful login and removes the legacy hash from the stored admin content. Failed attempts are rate-limited server-side: 5 failures within 15 minutes lock admin login for 15 minutes (30 on a repeat lock without a success between), with an Arabic message stating the wait; a success clears the counter.",
    request: z.object({ password: z.string().min(1).max(200) }),
    response: z.object({ ok: z.boolean(), error: z.string(), token: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; token: string }> {
      const db = ctx.db<typeof schema>();
      await pruneRateLimits(db);
      const lock = await rateLockStatus(db, "admin-login");
      if (lock.locked) {
        return { ok: false, error: `محاولات دخول غلط كتير — دخول الإدارة واقف مؤقتًا، جرّب تاني بعد ${rateWaitLabel(lock.retryAfterMs)}`, token: "" };
      }
      const fail = async () => {
        const r = await recordRateFailure(db, "admin-login");
        return { ok: false, error: `كلمة المرور غير صحيحة${rateFailureSuffix(r)}`, token: "" };
      };
      const cred = await adminCredentialRow(db);
      if (cred) {
        const valid = await verifyAccountPassword(args.password, cred.passwordHash);
        if (!valid) return fail();
        await clearRateLimit(db, "admin-login");
        const token = await issueAdminToken(db);
        return { ok: true, error: "", token };
      }
      // ترحيل الاعتماد القديم: البصمة كانت محفوظة في محتوى الإدارة نفسه
      const raw = await readAdminJsonRaw(db);
      const { json, legacyHash } = stripAdminPasswordHash(raw);
      if (!legacyHash) return { ok: false, error: "لسه مفيش كلمة مرور للإدارة، اعمل واحدة الأول", token: "" };
      const candidate = await legacyAdminHash(args.password);
      if (candidate !== legacyHash) return fail();
      const passwordHash = await hashAccountPassword(args.password);
      await db
        .insert(schema.adminCredentials)
        .values({ id: 1, passwordHash, updatedAt: new Date() })
        .onConflictDoUpdate({ target: schema.adminCredentials.id, set: { passwordHash, updatedAt: new Date() } });
      await writeAdminJsonRaw(db, json); // المحتوى من غير البصمة القديمة
      await clearRateLimit(db, "admin-login");
      const token = await issueAdminToken(db);
      ctx.invalidateQueries();
      return { ok: true, error: "", token };
    },
  }),

  adminChangePassword: defineAction({
    description: "Changes the admin password from inside the admin section: requires a valid admin session and the current password, then stores the new password as a server-side PBKDF2 hash, keeps the current admin session signed in, and ends every other admin session. Wrong current-password attempts are rate-limited server-side under a key separate from admin login: 5 failures within 15 minutes lock this change for 15 minutes (30 on a repeat lock without a success between), checked before the password verification, with an Arabic message stating the wait; a success clears the counter.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(4).max(200),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      await pruneRateLimits(db);
      // القفل بيتفحص قبل التحقق الثقيل (PBKDF2) وبمفتاح منفصل عن دخول
      // الإدارة: تخمين كلمة المرور الحالية من جلسة مسروقة بيقف هنا من
      // غير ما يقفل دخول الإدارة نفسه على صاحبه
      const lock = await rateLockStatus(db, ADMIN_CHANGE_PASSWORD_RATE_KEY);
      if (lock.locked) {
        return { ok: false, error: currentPasswordLockError("تغيير كلمة مرور الإدارة", lock.retryAfterMs) };
      }
      const failCurrent = async (): Promise<{ ok: boolean; error: string }> => {
        const r = await recordRateFailure(db, ADMIN_CHANGE_PASSWORD_RATE_KEY);
        return { ok: false, error: `كلمة المرور الحالية غير صحيحة${currentPasswordFailureSuffix(r, "تغيير كلمة مرور الإدارة")}` };
      };
      const cred = await adminCredentialRow(db);
      if (cred) {
        const valid = await verifyAccountPassword(args.currentPassword, cred.passwordHash);
        if (!valid) return failCurrent();
      } else {
        // لسه ما اترحّلتش: التحقق من البصمة القديمة
        const { legacyHash } = stripAdminPasswordHash(await readAdminJsonRaw(db));
        if (!legacyHash || (await legacyAdminHash(args.currentPassword)) !== legacyHash) {
          return failCurrent();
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
      // تغيير كلمة المرور بينهي كل جلسات الإدارة الأخرى وبيبقي جلسة
      // الطلب الحالية (requireAdmin أثبتت إنها حية وده توكنها) — جلسة
      // إدارة مسروقة ما تفضلش عايشة بعد التغيير، زي حساب المستخدم
      await db.delete(schema.adminSessions)
        .where(ne(schema.adminSessions.token, args.adminToken));
      await clearRateLimit(db, ADMIN_CHANGE_PASSWORD_RATE_KEY);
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
    description: "Admin-only overview: app statistics (registered accounts only — guest scopes are never counted as accounts — favorites of registered accounts, pending footprints and Manar questions, «فليتنافس المتنافسون» competition leaderboard accounts) and one page of the accounts list (fixed page size 200, ordered by account id) with each account's favorites count, for the «الحسابات والإحصائيات» admin folder. Pass offset for the next page; the response carries the true accountsTotal and accountsHasMore/accountsNextOffset alongside the original fields, so older clients keep working. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default(""), offset: z.number().int().min(0).max(1000000).default(0) }),
    response: z.object({
      accountsCount: z.number(),
      favoritesCount: z.number(),
      footprintsPending: z.number(),
      footprintsApproved: z.number(),
      manarPending: z.number(),
      leaderboardAccounts: z.number(),
      reportsPending: z.number(),
      suspendedCount: z.number(),
      // ترقيم قائمة الحسابات (حقول إضافية بس، الرد القديم زي ما هو):
      // الإجمالي الحقيقي وموضع الدفعة وحجمها وهل فيه دفعة تالية وبدايتها
      accountsTotal: z.number(),
      accountsOffset: z.number(),
      accountsPageSize: z.number(),
      accountsHasMore: z.boolean(),
      accountsNextOffset: z.number(),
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
      // ترتيب ثابت بالمعرّف الفريد: الدفعات بـoffset ما بتكررش ولا
      // بتسقط حسابات طول ما القائمة ثابتة بين الطلبات
      const accs = await db.select().from(schema.accounts).orderBy(asc(schema.accounts.id));
      const favs = await db.select().from(schema.favorites);
      const favCounts = new Map<number, number>();
      for (const f of favs) favCounts.set(f.accountId, (favCounts.get(f.accountId) ?? 0) + 1);
      const accountsPageSize = 200;
      const accountsPage = accs.slice(args.offset, args.offset + accountsPageSize);
      const accountsNextOffset = args.offset + accountsPage.length;
      const fps = await db.select().from(schema.footprints);
      const mqs = await db.select().from(schema.manarQuestions);
      const lb = await db.select().from(schema.leaderboard);
      const reps = await db.select().from(schema.reports);
      return {
        accountsCount: accs.length,
        // مفضلة المسجلين بس: نطاقات الزوار (السالبة) والمهجور 0 مش في الإحصاء
        favoritesCount: favs.filter((f) => isRegisteredAccountId(f.accountId)).length,
        footprintsPending: fps.filter((f) => f.status === "pending").length,
        footprintsApproved: fps.filter((f) => f.status === "approved").length,
        manarPending: mqs.filter((q) => q.status === "pending").length,
        leaderboardAccounts: lb.filter((r) => isRegisteredAccountId(r.accountId)).length,
        reportsPending: reps.filter((r) => r.status === "pending").length,
        suspendedCount: accs.filter((a) => isAccountSuspended(a)).length,
        accountsTotal: accs.length,
        accountsOffset: args.offset,
        accountsPageSize,
        accountsHasMore: accountsNextOffset < accs.length,
        accountsNextOffset,
        accounts: accountsPage.map((a) => ({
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
    description: "Admin-only: permanently deletes a user account and its server data — sessions, favorites, preferences/progress, both leaderboard rows («فليتنافس المتنافسون» and the «مسابقات دينية» quiz leaderboard), footprints and their reactions, Manar questions, legacy password-reset rows, reports filed by or about the account, blocks in both directions, in-app notifications, Web Push subscriptions, FCM device tokens, crash reports linked to the account, the account's rate-limit rows (login/registration counters keyed by its email hash, its crash-report and duplicate-report counters, and its in-session current-password counters — global rate-limit rows are kept), and the stored bytes of the profile photo and footprint photos — the same cascade as a user deleting their own account, without needing the account's password. Mushaf bookmarks are device-only and are not touched by the server. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default(""), accountId: z.number().int().min(1) }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, args.accountId));
      if (!rows[0]) return { ok: false, error: "الحساب غير موجود" };
      const accountId = args.accountId;
      const myFootprints = await db.select().from(schema.footprints).where(eq(schema.footprints.accountId, accountId));
      // مفاتيح بايتات الصور بتتجمع قبل حذف أي صف (المفتاح المحفوظ + المفتاح
      // الثابت لكل حساب/بصمة، عشان أي بايتات يتيمة من رفع قديم تتنضف كمان)
      const photoKeys = [
        rows[0].photoBlobKey,
        `account-photos/${accountId}`,
        ...myFootprints.flatMap((f) => [f.photoBlobKey, `footprint-photos/${f.id}`]),
      ];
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
      // تقارير أعطال الحساب بتتمسح معاه: مفيش سبب تشخيصي موثق للاحتفاظ
      // بيها بعد حذف صاحبها، و«كل بياناته» لازم تبقى صادقة
      await db.delete(schema.crashReports).where(eq(schema.crashReports.accountId, accountId));
      // صفوف حدود الحساب (دخول/إنشاء ببصمة بريده، أعطال وتكرارها،
      // محاولات كلمة المرور الحالية): لا قفل ولا بصمة بريد بتفضل بعده،
      // والصفوف العامة مش بتاعته وبتفضل
      await deleteAccountRateLimits(db, accountId, rows[0].email);
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, accountId));
      await db.delete(schema.accounts).where(eq(schema.accounts.id, accountId));
      await deletePhotoBlobs(ctx, photoKeys);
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
    description: "Saves the reading progress (wird, khatma, azkar, stories, chick message inbox archive) for the scope owning the token — a signed-in account or the per-device guest scope of a guest-<uuid> token. An empty token (old client) succeeds with no server effect; a dead session token is rejected as an expired session. Mushaf bookmarks are device-only and are not part of the synced progress (the legacy progress.bookmarks/scanBookmark/wirdBookmark fields are emptied by the client and stripped again by the server before saving, so they are never saved or synced).",
    request: z.object({ token: z.string().max(200).default(""), progressJson: z.string().max(60000) }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const accountId = await writeAccountId(ctx, args.token);
      if (accountId === schema.GUEST_ACCOUNT_ID) return { ok: true }; // فارغ قديم: نجاح بلا أثر
      const progressJson = sanitizeProgressJson(args.progressJson);
      await db
        .insert(schema.userData)
        .values({ key: "progress", accountId, value: progressJson, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: [schema.userData.key, schema.userData.accountId],
          set: { value: progressJson, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  registerAccount: defineAction({
    description: "Creates a new user account with name, email, birth date, optional profile photo, a PBKDF2-hashed password (never stored in plain text), and the user's own security question for password recovery (the answer is stored only as a PBKDF2 hash, never in plain text and never returned), then starts a login session. The security question/answer pair is required by the current client; both may be empty only from older app versions, and such accounts are asked to set a question at first sign-in. Creation is rate-limited server-side (no client IP is available in the action context): 5 failed attempts for the same email within 15 minutes lock that email's registration for 15 minutes (30 on repeat), and a generous global window allows at most 30 successful creations per hour; Arabic errors state the wait, and a success clears the per-email counter.",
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
      await pruneRateLimits(db);
      const registerKey = `register:${await rateKeyHash(args.email)}`;
      const registerLock = await rateLockStatus(db, registerKey);
      if (registerLock.locked) {
        return fail(`محاولات إنشاء حساب كتير بالبريد ده — الإنشاء واقف مؤقتًا، جرّب تاني بعد ${rateWaitLabel(registerLock.retryAfterMs)}`);
      }
      const failCounted = async (error: string): Promise<AuthResult> => {
        const r = await recordRateFailure(db, registerKey);
        return fail(r.locked ? `${error} — ودي كانت آخر محاولة، إنشاء الحساب بالبريد ده وقف مؤقتًا، جرّب تاني بعد ${rateWaitLabel(r.retryAfterMs)}` : error);
      };
      const existing = await db.select().from(schema.accounts).where(eq(schema.accounts.email, args.email));
      if (existing.length > 0) return failCounted("هذا البريد مسجّل من قبل، جرّب تسجيل الدخول");
      // نافذة عامة سخية (مفيش IP في سياق الفعل): بتمنع فيضان إنشاء حسابات
      // آلي ببريد متغير، و٣٠ حسابًا في الساعة فوق أي استخدام طبيعي حالي.
      const globalQuota = await consumeRateQuota(db, "register:global", REGISTER_GLOBAL_MAX_PER_HOUR, RATE_HOUR_MS);
      if (!globalQuota.allowed) {
        return fail(`إنشاء الحسابات واقف مؤقتًا عشان محاولات كتير في وقت قصير، جرّب تاني بعد ${rateWaitLabel(globalQuota.retryAfterMs)}`);
      }
      const passwordHash = await hashAccountPassword(args.password);
      const securityAnswerHash = securityAnswer !== "" ? await hashSecurityAnswer(securityAnswer) : "";
      const inserted = await db
        .insert(schema.accounts)
        .values({ name: args.name, email: args.email, passwordHash, birthDate: args.birthDate, securityQuestion, securityAnswerHash })
        .returning();
      const row = inserted[0];
      if (!row) return failCounted("تعذر إنشاء الحساب، حاول مرة أخرى");
      await clearRateLimit(db, registerKey);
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
    description: "Signs in with email and password (verified against the stored PBKDF2 hash) and starts a login session (sessions expire 90 days after creation). Failed attempts are rate-limited server-side per account email: 5 failures within 15 minutes lock sign-in for that email for 15 minutes (30 on a repeat lock without a success between), with an Arabic message stating the wait and remaining attempts; a success clears the counter. Security-question recovery is not blocked by this lock.",
    request: z.object({
      email: z.string().trim().toLowerCase().email().max(254),
      password: z.string().min(1).max(200),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<AuthResult> {
      const fail = (error: string): AuthResult => ({ ok: false, error, token: "", account: null });
      const db = ctx.db<typeof schema>();
      await pruneRateLimits(db);
      const loginKey = `login:${await rateKeyHash(args.email)}`;
      const lock = await rateLockStatus(db, loginKey);
      if (lock.locked) {
        return fail(`محاولات دخول غلط كتير — الدخول للحساب ده واقف مؤقتًا، جرّب تاني بعد ${rateWaitLabel(lock.retryAfterMs)}، أو استرجع كلمة المرور بسؤال الأمان`);
      }
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.email, args.email));
      const row = rows[0];
      if (!row) {
        const r = await recordRateFailure(db, loginKey);
        return fail(`لا يوجد حساب بهذا البريد، أنشئ حسابًا جديدًا أولًا${r.locked ? ` — ومحاولات الدخول بالبريد ده وقفت مؤقتًا، جرّب تاني بعد ${rateWaitLabel(r.retryAfterMs)}` : ""}`);
      }
      const valid = await verifyAccountPassword(args.password, row.passwordHash);
      if (!valid) {
        const r = await recordRateFailure(db, loginKey);
        return fail(`كلمة المرور غير صحيحة${rateFailureSuffix(r)}`);
      }
      // كلمة المرور صح: العداد بيتصفّر حتى لو الحساب موقوف (الإيقاف مش غلطة دخول)
      await clearRateLimit(db, loginKey);
      if (isAccountSuspended(row)) return fail(suspensionMessage(row));
      // تنظيف انتهازي لجلسات الحساب المنتهية (٩٠ يومًا) عند دخول جديد
      const mySessions = await db.select().from(schema.sessions).where(eq(schema.sessions.accountId, row.id));
      for (const sess of mySessions) {
        if (isSessionExpired(sess.createdAt)) {
          await db.delete(schema.sessions).where(eq(schema.sessions.token, sess.token));
        }
      }
      const token = newSessionToken();
      await db.insert(schema.sessions).values({ token, accountId: row.id });
      return { ok: true, error: "", token, account: await accountOut(ctx, row) };
    },
  }),

  getAccount: defineAction({
    description: "Returns the signed-in account for a session token, or account:null when the token is missing or expired (account sessions expire 90 days after creation; an expired token is rejected and its session row deleted).",
    request: z.object({ token: z.string().max(200) }),
    response: z.object({ account: accountSchema.nullable() }),
    async handler(ctx, args): Promise<{ account: z.infer<typeof accountSchema> | null }> {
      if (!args.token) return { account: null };
      const db = ctx.db<typeof schema>();
      const s = await liveSessionRow(ctx, args.token);
      if (!s) return { account: null };
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, s.accountId));
      const row = rows[0];
      if (!row) return { account: null };
      return { account: await accountOut(ctx, row) };
    },
  }),

  updateAccount: defineAction({
    description: "Updates the signed-in account: name, birth date, profile photo (replace overwrites the stored bytes and deletes any older blob under a different key; remove deletes the stored photo bytes), optionally the password after verifying the current one (stored PBKDF2-hashed; changing it ends every other session of the account and keeps the current one), and optionally the security question and its answer for password recovery — setting or changing them also requires the current password, and the answer is stored only as a PBKDF2 hash. Empty security fields keep the existing question. Wrong current-password attempts for either sensitive change are rate-limited server-side under one per-account key separate from sign-in, account deletion, and security-question recovery: 5 failures within 15 minutes lock both changes for 15 minutes (30 on a repeat lock without a success between), checked before the password verification, with an Arabic message stating the wait; a success clears the counter, and a successful password change also clears the deletion counter since the old password is gone. An expired session token (90 days after creation) is rejected and deleted.",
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
      const s = await liveSessionRow(ctx, args.token);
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
      // التغييرات الحساسة (كلمة المرور و/أو سؤال الأمان) بتتطلب كلمة
      // المرور الحالية: وضع سؤال الأمان أول مرة (حساب قديم) أو تغييره
      // من الملف بالسؤال والإجابة مع بعض — جلسة مسروقة لوحدها ما تقدرش
      // تزرع سؤال أمان يقفل الاسترجاع على صاحبه، والحقول الفاضية
      // معناها «سيب السؤال الحالي زي ما هو». صحة الحقول بتتفحص الأول
      // فلا طلب ناقص بيتحسب محاولة، وبعدين قفل محاولات كلمة المرور
      // الحالية (مفتاح واحد للعمليتين لكل حساب، منفصل عن الدخول
      // والحذف والاسترجاع) بيتفحص قبل التحقق الثقيل PBKDF2، والتحقق
      // نفسه مرة واحدة حتى لو التغييرين في طلب واحد.
      const wantsPasswordChange = args.newPassword !== "";
      const nextSecurityQuestion = args.securityQuestion.trim();
      const nextSecurityAnswer = args.securityAnswer.trim();
      const wantsSecurityChange = nextSecurityQuestion !== "" || nextSecurityAnswer !== "";
      if (wantsPasswordChange && args.newPassword.length < 6) {
        return fail("كلمة المرور الجديدة قصيرة، ٦ أحرف على الأقل");
      }
      if (wantsSecurityChange) {
        if (nextSecurityQuestion === "" || nextSecurityAnswer === "") return fail("اكتب سؤال الأمان وإجابته مع بعض");
        if (nextSecurityQuestion.length < 3) return fail("سؤال الأمان قصير قوي، اكتبه أوضح من كده");
        if (normalizeSecurityAnswer(nextSecurityAnswer).length < 2) return fail("إجابة سؤال الأمان قصيرة قوي، اكتب إجابة تفتكرها");
      }
      if (wantsPasswordChange || wantsSecurityChange) {
        const operation = wantsPasswordChange && wantsSecurityChange
          ? "تغيير كلمة المرور وسؤال الأمان"
          : wantsPasswordChange ? "تغيير كلمة المرور" : "حفظ سؤال الأمان";
        await pruneRateLimits(db);
        const rateKey = accountUpdatePasswordRateKey(row.id);
        const lock = await rateLockStatus(db, rateKey);
        if (lock.locked) return fail(currentPasswordLockError(operation, lock.retryAfterMs));
        const validCurrent = await verifyAccountPassword(args.currentPassword, row.passwordHash);
        if (!validCurrent) {
          const r = await recordRateFailure(db, rateKey);
          const base = wantsSecurityChange && !wantsPasswordChange
            ? "اكتب كلمة المرور الحالية صح عشان تحفظ سؤال الأمان"
            : "كلمة المرور الحالية غير صحيحة";
          return fail(`${base}${currentPasswordFailureSuffix(r, operation)}`);
        }
        await clearRateLimit(db, rateKey);
        if (wantsPasswordChange) patch.passwordHash = await hashAccountPassword(args.newPassword);
        if (wantsSecurityChange) {
          patch.securityQuestion = nextSecurityQuestion;
          patch.securityAnswerHash = await hashSecurityAnswer(nextSecurityAnswer);
          patch.securityAnswerAttempts = 0;
          patch.securityAnswerLockedUntil = null;
        }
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
      // تغيير كلمة المرور من داخل الحساب بينهي كل الجلسات الأخرى وبيبقي
      // الجلسة الحالية شغالة — جلسة مسروقة ما تفضلش عايشة بعد التغيير.
      if (patch.passwordHash) {
        await db.delete(schema.sessions)
          .where(and(eq(schema.sessions.accountId, row.id), ne(schema.sessions.token, args.token)));
        // كلمة المرور القديمة راحت، فقفل محاولات حذف الحساب اللي اتبنى
        // على تخمينها بيتصفّر معاها — صاحب الحساب ما يفضلش مقفولًا عن
        // الحذف بكلمته الجديدة بسبب محاولات على القديمة
        await clearRateLimit(db, accountDeletePasswordRateKey(row.id));
      }
      // إزالة الصورة الشخصية بتمسح بايتاتها من المخزن مش بس المفتاح من الصف،
      // والاستبدال بيكتب فوق نفس المفتاح الثابت — ولو المفتاح القديم مختلف
      // (رفع قديم) بايتاته بتتمسح عشان ما تفضلش يتيمة قابلة للجلب
      if (args.photoAction === "remove") {
        await deletePhotoBlobs(ctx, [row.photoBlobKey, `account-photos/${row.id}`]);
      } else if (args.photoAction === "replace" && args.photoBase64 && row.photoBlobKey && row.photoBlobKey !== patch.photoBlobKey) {
        await deletePhotoBlobs(ctx, [row.photoBlobKey]);
      }
      ctx.invalidateQueries();
      return { ok: true, error: "", token: args.token, account: await accountOut(ctx, newRow) };
    },
  }),

  syncCompetition: defineAction({
    description: "Syncs the signed-in account's weekly competition points and leaderboard visibility choice for the section «فليتنافس المتنافسون»; guests (empty token or guest-<uuid> token) are ignored and never enter the board, and a dead session token is rejected. The server validates weekKey: only the current Saturday week (UTC) or one week either side for timezone/midnight differences is accepted, anything else is ignored without writing. Points are capped by what the account's server-synced progress verifies for the same week (progress.comp.weekPoints plus a generous allowance for points whose progress save has not landed yet, so normal client sync order is not broken); progress itself is client-authored, so this bounds leaderboard-only inflation, not a modified client forging consistent progress.",
    request: z.object({
      token: z.string().max(200).default(""),
      weekKey: z.string().min(1).max(20),
      points: z.number().int().min(0).max(1000000),
      visible: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const accountId = await writeAccountId(ctx, args.token);
      // زائر (فارغ أو guest-<uuid>): ما بيدخلش اللوحة أبدًا
      if (!isRegisteredAccountId(accountId)) return { ok: true };
      // الحساب الموقوف ما بيظهرش في لوحة المنافسة طول إيقافه
      const meRow = await accountRowById(db, accountId);
      if (meRow && isAccountSuspended(meRow)) return { ok: true };
      // أسبوع مش الحالي (±أسبوع لفروق المنطقة الزمنية): تجاهل بلا كتابة،
      // نجاح بلا أثر زي الزائر والموقوف عشان طابور مزامنة العميل ما يعلّقش
      if (!isAcceptableWeekKey(args.weekKey)) return { ok: true };
      const points = await verifiedLeaderboardPoints(db, accountId, "comp", args.weekKey, args.points);
      await db
        .insert(schema.leaderboard)
        .values({ accountId, weekKey: args.weekKey, points, visible: args.visible ? 1 : 0, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.leaderboard.accountId,
          set: { weekKey: args.weekKey, points, visible: args.visible ? 1 : 0, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getLeaderboard: defineAction({
    description: "Returns the weekly leaderboard for «فليتنافس المتنافسون»: visible accounts of the given week ordered by points with names and profile photos, the caller's own points and rank (rank is 0 when the caller is hidden or has no account), and collectiveWeekPoints — the server-computed sum of the given week's points over every synced registered account, including accounts hidden from the board, as one anonymous total with no names or individual points.",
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
      collectiveWeekPoints: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      const rows = await db.select().from(schema.leaderboard).where(eq(schema.leaderboard.weekKey, args.weekKey));
      const myBlockedL = await blockedIdsFor(db, myId);
      const suspendedIdsL = await suspendedAccountIds(db);
      const visibleRows = rows
        .filter((r) => isRegisteredAccountId(r.accountId))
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
      // الهدف الجماعي: مجموع نقاط الأسبوع من كل الصفوف المتزامنة فعلًا
      // (بما فيها المخفي عن اللوحة والمحظور عند الطالب والموقوف — مجموع
      // مجهول واحد ثابت لكل الطالبين، من غير أسماء ولا نقاط فردية)،
      // لا أول ٥٠ ظاهرًا بس. صفوف غير المسجلين مستبعدة دفاعيًا.
      const collectiveWeekPoints = rows
        .filter((r) => isRegisteredAccountId(r.accountId))
        .reduce((sum, r) => sum + r.points, 0);
      return {
        entries,
        myPoints: mine ? mine.points : 0,
        myRank,
        myVisible: mine ? mine.visible === 1 : true,
        collectiveWeekPoints,
      };
    },
  }),

  syncQuizLeaderboard: defineAction({
    description: "Syncs the signed-in account's weekly «مسابقات دينية» quiz points and leaderboard visibility choice; guests (empty token or guest-<uuid> token) and suspended accounts are ignored and never enter the board, and a dead session token is rejected. The server validates weekKey: only the current Saturday week (UTC) or one week either side for timezone/midnight differences is accepted, anything else is ignored without writing. Points are capped by what the account's server-synced progress verifies for the same week (progress.quiz.weekPoints plus a generous allowance for points whose progress save has not landed yet, so normal client sync order is not broken); progress itself is client-authored, so this bounds leaderboard-only inflation, not a modified client forging consistent progress.",
    request: z.object({
      token: z.string().max(200).default(""),
      weekKey: z.string().min(1).max(20),
      points: z.number().int().min(0).max(1000000),
      visible: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const accountId = await writeAccountId(ctx, args.token);
      // زائر (فارغ أو guest-<uuid>): ما بيدخلش اللوحة أبدًا
      if (!isRegisteredAccountId(accountId)) return { ok: true };
      // الحساب الموقوف ما بيظهرش في لوحة صدارة المسابقات طول إيقافه
      const meRow = await accountRowById(db, accountId);
      if (meRow && isAccountSuspended(meRow)) return { ok: true };
      // أسبوع مش الحالي (±أسبوع لفروق المنطقة الزمنية): تجاهل بلا كتابة
      if (!isAcceptableWeekKey(args.weekKey)) return { ok: true };
      const points = await verifiedLeaderboardPoints(db, accountId, "quiz", args.weekKey, args.points);
      await db
        .insert(schema.quizLeaderboard)
        .values({ accountId, weekKey: args.weekKey, points, visible: args.visible ? 1 : 0, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.quizLeaderboard.accountId,
          set: { weekKey: args.weekKey, points, visible: args.visible ? 1 : 0, updatedAt: new Date() },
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
        .filter((r) => isRegisteredAccountId(r.accountId))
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
    description: "Exports the current data scope's (signed-in account, or the per-device guest scope of a guest-<uuid> token; an empty token from an old client and a dead session token are both rejected instead of exporting the legacy shared scope) full backup as one JSON string: favorites, all reading progress, and preferences/settings. Mushaf bookmarks are device-only and are excluded from the backup. Account name/email/birth date are included for identification only — never the password hash or the profile photo bytes.",
    request: z.object({ token: z.string().max(200).default("") }),
    response: z.object({ ok: z.boolean(), error: z.string(), backupJson: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; backupJson: string }> {
      const db = ctx.db<typeof schema>();
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR, backupJson: "" };
      if (scope.kind === "empty") return { ok: false, error: EMPTY_GUEST_TOKEN_ERROR, backupJson: "" };
      const accountId = scope.accountId;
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
      if (isRegisteredAccountId(accountId)) {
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
        prefs: sanitizePrefsValue(parseOrNull(byKey.get("prefs"))),
        progress: sanitizeProgressValue(parseOrNull(byKey.get("progress"))),
      };
      return { ok: true, error: "", backupJson: JSON.stringify(backup) };
    },
  }),

  importBackup: defineAction({
    description: "Restores a backup file produced by exportBackup into the current data scope (signed-in account, or the per-device guest scope of a guest-<uuid> token; an empty token from an old client and a dead session token are both rejected and nothing is written to the legacy shared scope), replacing that scope's favorites, preferences, and progress with the file's contents after validating its format and every field's limits. Mushaf bookmarks are device-only and are neither in the backup nor restored by it.",
    request: z.object({
      token: z.string().max(200).default(""),
      // حد جسم النسخة لازم يستوعب أقصى prefs شرعية (PREFS_JSON_MAX)
      // والتقدم (٦٠ ألفًا) والمفضلة والغلاف، وإلا رفع حد prefs يبقى بلا معنى؛
      // وبعد رفع حدود حقول المفضلة لأقصى مركّب شرعي (عنوان/جسم/مصدر
      // ≈٦١ ألفًا للعنصر بحدوده القصوى مجتمعة) الحد ٣ ملايين لسه
      // متناسقًا: حتى مع أقصى prefs وتقدم بيتبقى ≈٢٫٢٤ مليون للمفضلة،
      // أي عشرات العناصر بأقصى حدودها، ولسه محدودًا
      backupJson: z.string().min(1).max(3000000),
    }),
    response: z.object({ ok: z.boolean(), error: z.string(), favoritesCount: z.number() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; favoritesCount: number }> {
      const fail = (error: string): { ok: boolean; error: string; favoritesCount: number } => ({ ok: false, error, favoritesCount: 0 });
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return fail(SESSION_EXPIRED_ERROR);
      if (scope.kind === "empty") return fail(EMPTY_GUEST_TOKEN_ERROR);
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
        // نفس حدود toggleFavorite (FAVORITE_*_MAX): مفضلة شرعية
        // مركّبة اتصدّرت ما تترفضش عند استيرادها
        if (typeof title !== "string" || title.length < 1 || title.length > FAVORITE_TITLE_MAX) return fail("فيه عنصر مفضلة غير سليم في الملف");
        if (typeof body !== "string" || body.length < 1 || body.length > FAVORITE_BODY_MAX) return fail("فيه عنصر مفضلة غير سليم في الملف");
        if (meta !== undefined && (typeof meta !== "string" || meta.length > FAVORITE_META_MAX)) return fail("فيه عنصر مفضلة غير سليم في الملف");
        if (seenKeys.has(itemKey)) continue;
        seenKeys.add(itemKey);
        favs.push({ itemKey, itemType, title, body, meta: typeof meta === "string" ? meta : "" });
      }
      // الإعدادات والتقدم (علامات المصحف على الجهاز فقط وخارج التقدم المزامَن والنسخة الاحتياطية): كائنات JSON سليمة وفي حدود أحجام الحفظ نفسها؛
      // غيابها أو null في الملف معناه الرجوع للافتراضي (مسح بيانات النطاق الحالي منها)
      const prefsJson = data.prefs == null ? "{}" : isPlainObject(data.prefs) ? JSON.stringify(sanitizePrefsValue(data.prefs)) : null;
      if (prefsJson === null || prefsJson.length > PREFS_JSON_MAX) return fail("قسم الإعدادات في الملف غير سليم");
      const progressJson = data.progress == null ? "{}" : isPlainObject(data.progress) ? JSON.stringify(sanitizeProgressValue(data.progress)) : null;
      if (progressJson === null || progressJson.length > 60000) return fail("قسم التقدم في الملف غير سليم");
      const db = ctx.db<typeof schema>();
      const accountId = scope.accountId;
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
    description: "Admin-only: sends a real Web Push test notification from this server to every stored push subscription using the configured VAPID key pair, so the owner can verify closed-app push delivery end to end. Dead subscriptions (404/410 from the push service) and any legacy subscription whose endpoint is not on a known push-service host (never contacted) are pruned; the response reports how many were delivered, pruned, and failed. The VAPID private key is read server-side only (environment variable or the stored publishing secret) and never leaves the server.",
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
    description: "Stores a Web Push subscription (endpoint + encryption keys) for the caller's device so the notification server can reach it with adhan and reminder pushes while the app is closed, once the owner connects the VAPID private key at publish time. The subscription is linked to the signed-in account when a valid session token is given, or to the per-device guest scope of a guest-<uuid> token; an empty token from an old client and a dead session token are both rejected without storing or relinking the device. For SSRF safety the endpoint must be HTTPS on a known push-service host only (FCM fcm.googleapis.com, Mozilla updates.push.services.mozilla.com, Apple web.push.apple.com, or a Microsoft WNS *.notify.windows.com host), with no userinfo and no non-443 port; localhost, IP-literal, internal, and unknown hosts are rejected. Each account/guest scope holds at most 20 subscriptions; re-registering an existing endpoint refreshes it even at the cap, while a new one past the cap is rejected until an old device unregisters.",
    request: z.object({
      token: z.string().max(200).default(""),
      endpoint: z.string().trim().min(1).max(2000),
      p256dh: z.string().max(500).default(""),
      auth: z.string().max(500).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR };
      if (scope.kind === "empty") return { ok: false, error: EMPTY_GUEST_TOKEN_ERROR };
      // قائمة مضيفات الدفع المعروفة بس: أي عنوان تاني (داخلي، IP،
      // HTTP، مضيف مجهول) بيترفض هنا فلا بيتحفظ ولا بيتبعت له بعدين
      if (!isAllowedPushEndpoint(args.endpoint)) {
        return { ok: false, error: "رابط اشتراك Push ده مش من خدمة إشعارات معروفة أو شكله غير آمن، فما اتحفظش — فعّل الإشعارات من المتصفح نفسه وحاول تاني" };
      }
      const accountId = scope.accountId;
      // سقف اشتراكات لكل نطاق في جملة واحدة ذرّية: العدّ بيستبعد نفس
      // الـendpoint فإعادة تسجيل جهاز موجود بتعدّي حتى عند السقف
      // (تجديد مفاتيحه/ربطه)، وأي endpoint جديد فوق السقف بيترفض
      // برفض واضح بدل حذف صامت لجهاز قديم، والمتزامن ما يعدّيش السقف
      const storedRows = await db.all<{ id: number }>(sql`
        INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth, created_at)
        SELECT ${accountId}, ${args.endpoint}, ${args.p256dh}, ${args.auth}, ${Date.now()}
        WHERE (
          SELECT COUNT(*) FROM push_subscriptions
          WHERE account_id = ${accountId} AND endpoint <> ${args.endpoint}
        ) < ${PUSH_SUBSCRIPTIONS_PER_SCOPE_MAX}
        ON CONFLICT(endpoint) DO UPDATE SET
          account_id = excluded.account_id,
          p256dh = excluded.p256dh,
          auth = excluded.auth
        RETURNING id
      `);
      if (!storedRows[0]) {
        return { ok: false, error: `عندك ${arDigits(PUSH_SUBSCRIPTIONS_PER_SCOPE_MAX)} اشتراك Push مسجل بالفعل وهو الحد الأقصى — أوقف إشعارات جهاز قديم الأول وبعدين فعّلها هنا` };
      }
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
    description: "Stores (or refreshes) the Firebase Cloud Messaging registration token of the caller's Android app installation, obtained by the native shell via the Capacitor PushNotifications plugin, so the server can push admin chick messages to that device through FCM while the app is closed. The token is linked to the signed-in account when a valid session token is given, or to the per-device guest scope of a guest-<uuid> token; an empty token from an old client and a dead session token are both rejected without storing or relinking the device; re-registering the same token just refreshes its scope link.",
    request: z.object({
      token: z.string().max(200).default(""),
      fcmToken: z.string().trim().min(1).max(500),
      platform: z.string().trim().max(20).default("android"),
      appVersion: z.string().trim().max(30).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR };
      if (scope.kind === "empty") return { ok: false, error: EMPTY_GUEST_TOKEN_ERROR };
      const accountId = scope.accountId;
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
    description: "Completes «نسيت كلمة المرور» by answering the account's own security question: verifies the answer against its stored PBKDF2 hash (the answer itself is never stored or returned), with at most 5 wrong attempts before recovery locks for 30 minutes, then sets the new PBKDF2-hashed password, ends all the account's other sessions, clears the sign-in and in-session current-password rate-limit counters (which never block this recovery), and signs the user in with a fresh session. No email is sent at any point.",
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
      // استرجاع ناجح بيصفّر قفل محاولات الدخول كمان: صاحبه أثبت هويته
      // بسؤال الأمان، فما يفضلش مقفول برّه بكلمة المرور الجديدة. وأقفال
      // محاولات كلمة المرور الحالية (تحديث/حذف) بتتصفّر معاها لأن كلمة
      // المرور القديمة اللي اتخمّنت راحت وجلساتها كلها بتنتهي تحت —
      // وهي أصلًا ما كانتش بتقفل الاسترجاع ده بمفاتيحها المنفصلة.
      await clearRateLimit(db, `login:${await rateKeyHash(args.email)}`);
      await clearRateLimit(db, accountUpdatePasswordRateKey(row.id));
      await clearRateLimit(db, accountDeletePasswordRateKey(row.id));
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, row.id));
      const token = newSessionToken();
      await db.insert(schema.sessions).values({ token, accountId: row.id });
      ctx.invalidateQueries();
      return { ok: true, error: "", token, account: await accountOut(ctx, updated[0] ?? row) };
    },
  }),

  deleteAccount: defineAction({
    description: "Permanently deletes the signed-in account after verifying its current password: the account row, all its sessions, its favorites, preferences and progress, both leaderboard rows («فليتنافس المتنافسون» and the «مسابقات دينية» quiz leaderboard), its «اترك بصمة» items and reactions, its «اسأل منار» questions, legacy password-reset rows, reports filed by or about the account, blocks in both directions, in-app notifications, Web Push subscriptions, FCM device tokens, crash reports linked to the account, the account's rate-limit rows (login/registration counters keyed by its email hash, its crash-report and duplicate-report counters, and its in-session current-password counters — global rate-limit rows are kept), and the stored bytes of the profile photo and footprint photos are all removed. Wrong current-password attempts are rate-limited server-side under a per-account key separate from sign-in and from account update: 5 failures within 15 minutes lock deletion for 15 minutes (30 on a repeat lock without a success between), checked before the password verification, with an Arabic message stating the wait. Shared admin content is untouched, and Mushaf bookmarks are device-only so the server does not delete them.",
    request: z.object({
      token: z.string().min(1).max(200),
      password: z.string().min(1).max(200),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const fail = (error: string): { ok: boolean; error: string } => ({ ok: false, error });
      const db = ctx.db<typeof schema>();
      const s = await liveSessionRow(ctx, args.token);
      if (!s) return fail("انتهت الجلسة، سجّل الدخول مرة أخرى");
      const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, s.accountId));
      const row = rows[0];
      if (!row) return fail("الحساب غير موجود");
      // قفل محاولات كلمة المرور الحالية للحذف (مفتاح لكل حساب منفصل عن
      // الدخول والتحديث والاسترجاع) بيتفحص قبل التحقق الثقيل PBKDF2:
      // جلسة مسروقة ما تقدرش تخمّن كلمة المرور لحد ما تحذف الحساب
      await pruneRateLimits(db);
      const rateKey = accountDeletePasswordRateKey(row.id);
      const lock = await rateLockStatus(db, rateKey);
      if (lock.locked) return fail(currentPasswordLockError("حذف الحساب", lock.retryAfterMs));
      const valid = await verifyAccountPassword(args.password, row.passwordHash);
      if (!valid) {
        const r = await recordRateFailure(db, rateKey);
        return fail(`كلمة المرور غير صحيحة، الحساب لم يُحذف${currentPasswordFailureSuffix(r, "حذف الحساب")}`);
      }
      const accountId = row.id;
      // بصمات المستخدم: تفاعلات الناس على بصماته الأول، ثم تفاعلاته هو، ثم البصمات نفسها
      const myFootprints = await db.select().from(schema.footprints).where(eq(schema.footprints.accountId, accountId));
      // مفاتيح بايتات الصور بتتجمع قبل حذف أي صف (المفتاح المحفوظ + المفتاح
      // الثابت لكل حساب/بصمة، عشان أي بايتات يتيمة من رفع قديم تتنضف كمان)
      const photoKeys = [
        row.photoBlobKey,
        `account-photos/${accountId}`,
        ...myFootprints.flatMap((f) => [f.photoBlobKey, `footprint-photos/${f.id}`]),
      ];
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
      // تقارير أعطال الحساب بتتمسح معاه: مفيش سبب تشخيصي موثق للاحتفاظ
      // بيها بعد حذف صاحبها، و«كل بياناته» لازم تبقى صادقة
      await db.delete(schema.crashReports).where(eq(schema.crashReports.accountId, accountId));
      // صفوف حدود الحساب (دخول/إنشاء ببصمة بريده، أعطال وتكرارها،
      // محاولات كلمة المرور الحالية ومنها قفل الحذف نفسه): لا قفل ولا
      // بصمة بريد بتفضل بعده، والصفوف العامة مش بتاعته وبتفضل
      await deleteAccountRateLimits(db, accountId, row.email);
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, accountId));
      await db.delete(schema.accounts).where(eq(schema.accounts.id, accountId));
      await deletePhotoBlobs(ctx, photoKeys);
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
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR, published: false };
      const accountId = scope.accountId;
      if (!isRegisteredAccountId(accountId)) return { ok: false, error: "سجّل الدخول الأول عشان تسيب بصمتك", published: false };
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
    description: "Returns one page (fixed 100, pass offset for the next public page and mineOffset for the next «بصمتي» page; both default to 0) of the «اترك بصمة» public feed (admin-approved items only, newest first by createdAt then id, with author name/photo, reaction counts, and whether the caller reacted) plus one page of the caller's own items in every status for their «بصمتي» page. Additive pagination fields: total/hasMore/nextOffset/pageSize/offset for the public feed and mineTotal/mineHasMore/mineNextOffset/mineOffset/minePageSize plus minePendingTotal (all of the caller's pending items, for the «قيد المراجعة» counter) for «بصمتي» — use total for the counter and nextOffset/mineNextOffset for the next fetch; existing fields are unchanged and older clients get the first page as before.",
    request: z.object({ token: z.string().max(200).default(""), offset: z.number().int().min(0).max(1000000).default(0), mineOffset: z.number().int().min(0).max(1000000).default(0) }),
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
      ...publicPageFields,
      ...minePageFields,
      minePendingTotal: z.number(),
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
      const approved = newestFirst(all
        .filter((f) => f.status === "approved")
        .filter((f) => f.accountId === myId || (!myBlocked.has(f.accountId) && !suspendedIds.has(f.accountId))));
      const { page: approvedPage, ...pageMeta } = publicPage(approved, args.offset);
      const items = await Promise.all(approvedPage.map(async (f) => {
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
      const mineAll = !isRegisteredAccountId(myId) ? [] : newestFirst(all.filter((f) => f.accountId === myId));
      const { page: minePage, total: mineTotal, hasMore: mineHasMore, nextOffset: mineNextOffset } = publicPage(mineAll, args.mineOffset);
      const mine = await Promise.all(minePage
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
      return { items, mine, ...pageMeta, mineTotal, mineHasMore, mineNextOffset, mineOffset: args.mineOffset, minePageSize: PUBLIC_PAGE_SIZE, minePendingTotal: mineAll.filter((f) => f.status === "pending").length };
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
      const accountScope = await resolveAccountScope(ctx, args.token);
      if (accountScope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR, reacted: false, count: 0 };
      const accountId = accountScope.accountId;
      if (!isRegisteredAccountId(accountId)) return { ok: false, error: "سجّل الدخول الأول عشان تتفاعل", reacted: false, count: 0 };
      const susp = await suspendedErrorForToken(ctx, args.token);
      if (susp) return { ok: false, error: susp, reacted: false, count: 0 };
      const items = await db.select().from(schema.footprints).where(eq(schema.footprints.id, args.itemId));
      const item = items[0];
      if (!item || item.status !== "approved") return { ok: false, error: "البصمة دي مش موجودة", reacted: false, count: 0 };
      // بصمة المؤلف الموقوف مخفية عن غيره في القائمة العامة، فالتفاعل معاها
      // بمعرّفها مرفوض بنفس رد البصمة غير الموجودة حرفيًا (رسالة وعددًا) عشان
      // وجودها وعدد تفاعلاتها ما يتسربوش. صاحبها نفسه مستثنى من الفحص ده
      // (وإيقافه هو أصلًا بيمنعه من التفاعل فوق)، وبذور الإدارة بلا مؤلف
      // حسابي فبتفضل قابلة للتفاعل.
      if (item.accountId !== accountId && (await isAuthorSuspended(db, item.accountId))) {
        return { ok: false, error: "البصمة دي مش موجودة", reacted: false, count: 0 };
      }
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
    description: "Returns one page (fixed 200 items, pass offset for the next page; offset defaults to 0) of the «اترك بصمة» admin review queue: pending items first, then approved, then rejected, newest first within each status (id descending as the stable tie-break), each with its author's name and photo. The response adds total (all items), pendingTotal (status pending), hasMore, nextOffset, offset, and pageSize. Admin-only: requires a valid admin session token.",
    request: z.object({ adminToken: z.string().max(200).default(""), offset: z.number().int().min(0).max(1000000).default(0) }),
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
      ...reviewPageFields,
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
      const { page, ...meta } = reviewPage(sorted, args.offset, (f) => f.status === "pending");
      const items = await Promise.all(page.map(async (f) => {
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
      return { items, ...meta };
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
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR };
      const accountId = scope.accountId;
      if (!isRegisteredAccountId(accountId)) return { ok: false, error: "سجّل الدخول الأول عشان تبعت سؤالك لمنار" };
      const susp = await suspendedErrorForToken(ctx, args.token);
      if (susp) return { ok: false, error: susp };
      await db.insert(schema.manarQuestions).values({ accountId, question: args.question, status: "pending" });
      ctx.invalidateQueries();
      return { ok: true, error: "" };
    },
  }),

  getManarQuestions: defineAction({
    description: "Returns one page (fixed 100, pass offset for the next public page and mineOffset for the next «أسئلتي» page; both default to 0) of «اسأل منار» data: the public feed of admin-published answered questions (newest first by createdAt then id, with asker name/photo) plus one page of the caller's own questions in every status with the admin's answers. Additive pagination fields: total/hasMore/nextOffset/pageSize/offset for the public feed and mineTotal/mineHasMore/mineNextOffset/mineOffset/minePageSize for «أسئلتي» — use total for the counter and nextOffset/mineNextOffset for the next fetch; existing fields are unchanged and older clients get the first page as before.",
    request: z.object({ token: z.string().max(200).default(""), offset: z.number().int().min(0).max(1000000).default(0), mineOffset: z.number().int().min(0).max(1000000).default(0) }),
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
      ...publicPageFields,
      ...minePageFields,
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
      const published = newestFirst(all
        .filter((q) => q.status === "answered" && q.published === 1)
        .filter((q) => q.accountId === myId || (!myBlockedQ.has(q.accountId) && !suspendedIdsQ.has(q.accountId))));
      const { page: publishedPage, ...pageMeta } = publicPage(published, args.offset);
      const items = await Promise.all(publishedPage.map(async (q) => {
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
      const mineAll = !isRegisteredAccountId(myId) ? [] : newestFirst(all.filter((q) => q.accountId === myId));
      const { page: minePage, total: mineTotal, hasMore: mineHasMore, nextOffset: mineNextOffset } = publicPage(mineAll, args.mineOffset);
      const mine = minePage
        .map((q) => ({
          id: q.id,
          question: q.question,
          answer: q.answer,
          published: q.published === 1,
          status: q.status,
          createdAt: q.createdAt.toISOString(),
          updatedAt: q.updatedAt.toISOString(),
        }));
      return { items, mine, ...pageMeta, mineTotal, mineHasMore, mineNextOffset, mineOffset: args.mineOffset, minePageSize: PUBLIC_PAGE_SIZE };
    },
  }),

  getManarQuestionsForReview: defineAction({
    description: "Returns one page (fixed 200 items, pass offset for the next page; offset defaults to 0) of the «اسأل منار» admin review queue in the «أسئلة منار» admin folder: unanswered questions first (pending, then in_progress), then answered, then rejected, newest first within each status (id descending as the stable tie-break), each with its asker's name and photo. The response adds total (all questions), pendingTotal (unanswered: status pending or in_progress), hasMore, nextOffset, offset, and pageSize. Admin-only: requires a valid admin session token.",
    request: z.object({ adminToken: z.string().max(200).default(""), offset: z.number().int().min(0).max(1000000).default(0) }),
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
      ...reviewPageFields,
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
      // بلا رد = pending أو in_progress (قيد الرد)؛ دول الأول، وبعدهم answered
      // (منشور أو رد خاص) ثم rejected. pendingTotal بيعدّ بلا رد بس.
      const rank = (s: string) => (s === "pending" ? 0 : s === "in_progress" ? 1 : s === "answered" ? 2 : 3);
      const sorted = [...all].sort((a, b) => rank(a.status) - rank(b.status) || b.id - a.id);
      const { page, ...meta } = reviewPage(sorted, args.offset, (q) => q.status === "pending" || q.status === "in_progress");
      const items = await Promise.all(page.map(async (q) => {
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
      return { items, ...meta };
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
    description: "Approves, rejects, or deletes a «اترك بصمة» item from the admin review queue; only approved items ever appear in the public feed. Deleting or rejecting an item also deletes its attached photo bytes from blob storage and clears the photo key (so a later re-approval publishes it without the photo). Admin-only: requires a valid admin session token.",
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
      // مفاتيح بايتات صورة البصمة بتتجمع قبل حذف الصف أو تغيير حالته
      const photoKeys = [target?.photoBlobKey, `footprint-photos/${args.itemId}`];
      if (args.decision === "delete") {
        await db.delete(schema.footprintReactions).where(eq(schema.footprintReactions.itemId, args.itemId));
        await db.delete(schema.footprints).where(eq(schema.footprints.id, args.itemId));
        await deletePhotoBlobs(ctx, photoKeys);
      } else {
        await db
          .update(schema.footprints)
          .set({
            status: args.decision,
            // الرفض بيمسح صورة البصمة بايتات ومفتاحًا: البصمة المرفوضة بتفضل
            // باينة لصاحبها بحالتها في «بصمتي» من غير الصورة، ولو اتقبلت بعد
            // كده بتتنشر من غيرها
            ...(args.decision === "rejected" ? { photoBlobKey: null } : {}),
            updatedAt: new Date(),
          })
          .where(eq(schema.footprints.id, args.itemId));
        if (args.decision === "rejected") await deletePhotoBlobs(ctx, photoKeys);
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
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR };
      const reporterId = scope.accountId;
      if (!isRegisteredAccountId(reporterId)) return { ok: false, error: "سجّل الدخول الأول عشان تبلّغ" };
      // البلاغ عن المحتوى العام فعلًا بس: بصمة approved مؤلفها مش موقوف (أو
      // بذرة إدارة بلا مؤلف حسابي)، أو سؤال منار answered ومنشور مؤلفه مش
      // موقوف. غير العام (معلّق/خاص/مرفوض/مؤلفه موقوف) بياخد نفس رد غير
      // الموجود حرفيًا، وفحص العمومية قبل فحص «محتواك» عشان وجود محتوى غير
      // عام ما يتسربش بمعرّفه لا لصاحبه ولا لغيره؛ «محتواك» للمحتوى العام بس.
      let targetAccountId = 0;
      if (args.targetType === "footprint") {
        const rows = await db.select().from(schema.footprints).where(eq(schema.footprints.id, args.targetId));
        const row = rows[0];
        if (!row || row.status !== "approved" || (await isAuthorSuspended(db, row.accountId))) {
          return { ok: false, error: "المحتوى ده مش موجود" };
        }
        targetAccountId = row.accountId;
      } else if (args.targetType === "manar") {
        const rows = await db.select().from(schema.manarQuestions).where(eq(schema.manarQuestions.id, args.targetId));
        const row = rows[0];
        if (!row || row.status !== "answered" || row.published !== 1 || (await isAuthorSuspended(db, row.accountId))) {
          return { ok: false, error: "المحتوى ده مش موجود" };
        }
        targetAccountId = row.accountId;
      } else {
        const row = await accountRowById(db, args.targetId);
        if (!row) return { ok: false, error: "الحساب ده مش موجود" };
        targetAccountId = row.id;
      }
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
    description: "Blocks another account for the signed-in caller: the blocked account's footprints, published Manar Q&As, and entries in both leaderboards («فليتنافس المتنافسون» and «مسابقات دينية») disappear for the caller, and neither side can react to the other's footprints.",
    request: z.object({ token: z.string().min(1).max(200), targetAccountId: z.number().int().min(1) }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR };
      const myId = scope.accountId;
      if (!isRegisteredAccountId(myId)) return { ok: false, error: "سجّل الدخول الأول عشان تحظر" };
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
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR };
      const myId = scope.accountId;
      if (!isRegisteredAccountId(myId)) return { ok: false, error: "سجّل الدخول الأول" };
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
      if (!isRegisteredAccountId(myId)) return { blocked: [] };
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
    description: "Returns one page (fixed 100, pass offset for the next page; defaults to 0) of the signed-in account's in-app notifications (newest first by createdAt then id) and the total unread count: footprint approval/rejection, Manar answers, and account suspension changes. Additive pagination fields total/hasMore/nextOffset/pageSize/offset — use total for the counter and nextOffset for the next fetch; existing fields are unchanged and older clients get the first page as before.",
    request: z.object({ token: z.string().max(200).default(""), offset: z.number().int().min(0).max(1000000).default(0) }),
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
      ...publicPageFields,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myId = await accountIdForToken(ctx, args.token);
      if (!isRegisteredAccountId(myId)) {
        return { notifications: [], unread: 0, total: 0, hasMore: false, nextOffset: args.offset, pageSize: PUBLIC_PAGE_SIZE, offset: args.offset };
      }
      const rows = await db.select().from(schema.appNotifications).where(eq(schema.appNotifications.accountId, myId));
      const { page: sorted, ...pageMeta } = publicPage(newestFirst(rows), args.offset);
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
        ...pageMeta,
      };
    },
  }),

  markNotificationsRead: defineAction({
    description: "Marks in-app notifications as read: one notification by id, or all of the signed-in account's notifications when no id is given.",
    request: z.object({ token: z.string().min(1).max(200), notificationId: z.number().int().min(0).default(0) }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const myId = await writeAccountId(ctx, args.token);
      if (isRegisteredAccountId(myId)) {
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
    description: "Admin-only: returns one page (fixed 200 items, pass offset for the next page; offset defaults to 0) of the «الإبلاغات والأمان» user-report review queue — pending first, then reviewed, then dismissed, newest first within each status (id descending as the stable tie-break) — with reporter and reported-author names/photos, the reported content snippet, reason, and status. The response adds total (all reports), pendingTotal (open: status pending), hasMore, nextOffset, offset, and pageSize. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default(""), offset: z.number().int().min(0).max(1000000).default(0) }),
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
      ...reviewPageFields,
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
      const { page, ...meta } = reviewPage(sorted, args.offset, (r) => r.status === "pending");
      const items = await Promise.all(page.map(async (r) => {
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
      return { items, ...meta };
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
    description: "Admin-only: suspends a user account for a number of days (0 = permanent) with a reason. A suspended account cannot sign in anew or post/react/ask, its public footprints and published Manar Q&As are hidden from everyone, and it leaves both leaderboards («فليتنافس المتنافسون» and «مسابقات دينية»), until the suspension ends or the admin lifts it. The user gets an in-app notification. Requires a valid admin session.",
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
    description: "Public: stores an automatic crash/error report sent by the app itself when it hits an unexpected error, so the owner sees failures in the admin «تقارير الأعطال» folder with the app version and device — without the user reporting anything. Linked to the signed-in account when a valid session token is given, stored under the anonymous 0 bucket for guests (empty or guest-<uuid> token — crash reports are diagnostic and are never tied to a guest scope), and dropped when the session token is dead. Rate-limited server-side (no client IP is available in the action context): at most 20 reports per hour per account/guest scope and 300 per hour globally, and an identical report from the same scope within 10 minutes is stored once (quotas are checked before the duplicate marker is consumed, so a quota-rejected report is never later refused as a duplicate of a report that was not stored); excess reports return ok:false with an Arabic error stating the wait.",
    request: z.object({
      token: z.string().max(200).default(""),
      message: z.string().trim().min(1).max(1000),
      stack: z.string().max(4000).default(""),
      appVersion: z.string().trim().max(30).default(""),
      platform: z.string().trim().max(300).default(""),
    }),
    response: z.object({ ok: z.boolean(), error: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string }> {
      const db = ctx.db<typeof schema>();
      const scope = await resolveAccountScope(ctx, args.token);
      if (scope.deadToken) return { ok: false, error: SESSION_EXPIRED_ERROR };
      const accountId = isRegisteredAccountId(scope.accountId) ? scope.accountId : schema.GUEST_ACCOUNT_ID;
      await pruneRateLimits(db);
      // مفتاح الحد لكل نطاق: حساب مسجل بمعرّفه، زائر بمعرّف نطاقه السالب
      // المشتق من توكنه (التوكن الخام مش بيتحفظ)، وفارغ قديم بمفتاح مجهول
      // واحد — زائد نافذة عامة سخية ضد فيضان من نطاقات متغيرة.
      const scopeKey = scope.kind === "account" ? `crash:acct:${scope.accountId}`
        : scope.kind === "guest" ? `crash:guest:${scope.accountId}` : "crash:anon";
      const waitError = (retryAfterMs: number) => ({
        ok: false,
        error: `تقارير أعطال كتير في وقت قصير، التقرير ده ما اتحفظش — جرّب تاني بعد ${rateWaitLabel(retryAfterMs)}`,
      });
      // نفس التقرير (رسالة + مكدس) من نفس النطاق خلال ١٠ دقايق بيتحفظ مرة
      // واحدة: حلقة عطل متكررة ما تملاش الجدول بنسخ متطابقة.
      const dupKey = `${scopeKey}:dup:${await rateKeyHash(`${args.message}\n${args.stack}`)}`;
      // الترتيب: الحصص (النطاق والعالمية) ومنع التكرار بيتفحصوا الأول
      // من غير أي استهلاك، فتقرير هيترفض بالحصة ما بيستهلكش مفتاح
      // تكراره ويترفض بعد زمن الانتظار المعلن كمكرر وهو ما اتحفظش
      // أصلًا. الاستهلاك بيحصل بس عند القبول، ولو سباق متزامن رفض
      // جزءًا بعد استهلاك جزء قبله، المستهلك بيتحرر فلا حصة ولا مفتاح
      // تكرار بيضيعوا على تقرير ما اتحفظش.
      const scopePeek = await peekRateQuota(db, scopeKey, CRASH_PER_SCOPE_MAX_PER_HOUR, RATE_HOUR_MS);
      if (!scopePeek.allowed) return waitError(scopePeek.retryAfterMs);
      const globalPeek = await peekRateQuota(db, "crash:global", CRASH_GLOBAL_MAX_PER_HOUR, RATE_HOUR_MS);
      if (!globalPeek.allowed) return waitError(globalPeek.retryAfterMs);
      const dupPeek = await peekRateQuota(db, dupKey, 1, 10 * 60 * 1000);
      if (!dupPeek.allowed) return waitError(dupPeek.retryAfterMs);
      const consumed: { key: string; windowStartedAt: number }[] = [];
      const releaseConsumed = async () => {
        for (const c of consumed) await releaseRateQuota(db, c.key, c.windowStartedAt);
      };
      for (const [key, max, windowMs] of [
        [scopeKey, CRASH_PER_SCOPE_MAX_PER_HOUR, RATE_HOUR_MS],
        ["crash:global", CRASH_GLOBAL_MAX_PER_HOUR, RATE_HOUR_MS],
        [dupKey, 1, 10 * 60 * 1000],
      ] as const) {
        const quota = await consumeRateQuota(db, key, max, windowMs);
        if (!quota.allowed) {
          await releaseConsumed();
          return waitError(quota.retryAfterMs);
        }
        consumed.push({ key, windowStartedAt: quota.windowStartedAt });
      }
      try {
        await db.insert(schema.crashReports).values({
          accountId,
          message: args.message,
          stack: args.stack,
          appVersion: args.appVersion,
          platform: args.platform,
        });
      } catch (err) {
        // الحفظ نفسه فشل: الاستهلاك بيتحرر فإعادة المحاولة ما تترفضش
        // كمكرر ولا تتحسب على الحصة وهي ما اتحفظتش
        await releaseConsumed();
        throw err;
      }
      ctx.invalidateQueries();
      return { ok: true, error: "" };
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

  // ---------- مساعد «سيهدين»: بلاغات «الرد غلط» وتحكم الإدارة في المصادر ----------
  // قائمة المصادر الخارجية المعتمدة الـ١٥ مرآةً لقائمة assistant-sources.ts
  // في الخادم الخفيف (نسخة العميل من الملف ده ما عندهاش assistant-sources
  // فالقائمة مكررة هنا عشان الأنواع تطابق، واختبار في الخادم الخفيف
  // بيقارن المعرّفات بالقائمة الأصلية عشان ما تنحرفش). دار الإفتاء
  // المصرية مش في القائمة بقرار المالك وما ترجعش من باب التحكم ده:
  // setAssistantSourceEnabled بيرفض أي معرّف برّه القائمة.
  listAssistantFeedback: defineAction({
    description: "Admin-only: returns user «الرد غلط» (wrong answer) reports on the Sayahdin assistant, newest first (up to 100 per page with offset), each with the question, the assistant answer that was reported, its source labels, the client time when sent, and the server time, plus the total count — for the admin review folder. Reports are stored without IP or account. Requires a valid admin session.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      offset: z.number().int().min(0).max(1000000).default(0),
    }),
    response: z.object({
      items: z.array(z.object({
        id: z.number(),
        question: z.string(),
        answer: z.string(),
        sources: z.array(z.string()),
        at: z.string(),
        createdAt: z.string(),
      })),
      total: z.number(),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const all = await db.select().from(schema.assistantFeedback);
      const rows = await db
        .select()
        .from(schema.assistantFeedback)
        .orderBy(desc(schema.assistantFeedback.id))
        .limit(100)
        .offset(args.offset);
      return {
        items: rows.map((r: typeof schema.assistantFeedback.$inferSelect) => {
          let sources: string[] = [];
          try {
            const parsed: unknown = JSON.parse(r.sources);
            if (Array.isArray(parsed)) {
              sources = parsed.filter((s): s is string => typeof s === "string");
            }
          } catch { /* مصادر تالفة في صف قديم: قائمة فاضية بدل ما نوقّع الرد */ }
          return {
            id: r.id,
            question: r.question,
            answer: r.answer,
            sources,
            at: r.clientAt || r.createdAt.toISOString(),
            createdAt: r.createdAt.toISOString(),
          };
        }),
        total: all.length,
      };
    },
  }),
  deleteAssistantFeedback: defineAction({
    description: "Admin-only: deletes one «الرد غلط» assistant feedback report by id after the owner has reviewed it. Requires a valid admin session.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      id: z.number().int().min(1),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.assistantFeedback).where(eq(schema.assistantFeedback.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  listAssistantSources: defineAction({
    description: "Admin-only: returns the 15 approved external sources of the Sayahdin assistant (id, Arabic name, mode: api-open/api-token/reference) with each source's current enabled state from the server (default: all enabled). A disabled source is neither searched nor shown as a reference in assistant answers. Dar al-Ifta is not in the list by the owner's decision. Requires a valid admin session.",
    request: z.object({ adminToken: z.string().max(200).default("") }),
    response: z.object({
      sources: z.array(z.object({
        id: z.string(),
        name: z.string(),
        category: z.string(),
        mode: z.string(),
        enabled: z.boolean(),
      })),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.assistantSourceSettings);
      const disabled = new Set(
        rows
          .filter((r: typeof schema.assistantSourceSettings.$inferSelect) => r.enabled === 0)
          .map((r: typeof schema.assistantSourceSettings.$inferSelect) => r.sourceId),
      );
      return {
        sources: ASSISTANT_APPROVED_SOURCES.map((s) => ({
          id: s.id,
          name: s.name,
          category: s.category,
          mode: s.mode,
          enabled: !disabled.has(s.id),
        })),
      };
    },
  }),
  setAssistantSourceEnabled: defineAction({
    description: "Admin-only: enables or disables one of the 15 approved external assistant sources by id, persisted on the server. A disabled source is neither searched nor shown as a reference in assistant answers until re-enabled. Unknown ids (including Dar al-Ifta, which is not an approved source) are rejected. Requires a valid admin session.",
    request: z.object({
      adminToken: z.string().max(200).default(""),
      id: z.string().trim().min(1).max(100),
      enabled: z.boolean(),
    }),
    response: z.object({ ok: z.literal(true), id: z.string(), enabled: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; id: string; enabled: boolean }> {
      await requireAdmin(ctx, args.adminToken);
      if (!ASSISTANT_APPROVED_SOURCES.some((s) => s.id === args.id)) {
        throw new Error("المصدر ده مش من مصادر المساعد المعتمدة");
      }
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.assistantSourceSettings)
        .values({ sourceId: args.id, enabled: args.enabled ? 1 : 0, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.assistantSourceSettings.sourceId,
          set: { enabled: args.enabled ? 1 : 0, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true, id: args.id, enabled: args.enabled };
    },
  }),

  // ---------- بندا قائمة التعديلات ١٣ و١٤ (١١ ديسمبر ٢٠٢٦): فحص الزائر والنسخة الاحتياطية للخادم ----------
  guestCheck: defineAction({
    description: "Public guest-mode verification: exercises a fresh per-device guest scope (a random guest-<uuid> probe token generated server-side for this check only, never the legacy shared scope and never any real visitor's data) — guest favorites/preferences/progress readability, the shared admin content, the public «اترك بصمة» feed, the published «اسأل منار» feed, and guest backup readiness (Mushaf bookmarks are device-only and are outside the guest synced progress and backup) — and returns a per-check pass/fail list with live counts (publicFootprints/publishedManar count only what a guest actually sees: approved/published content with suspended authors hidden, and each detail states the public read's 100-item page with total/nextOffset pagination), so the owner (or any visitor) can prove before publishing that every core section opens without an account and only publishing/interaction actions require one.",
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
      // ١) نطاق زائر جديد تمامًا: توكن فحص عشوائي بيتولّد هنا للفحص بس
      // (مش توكن زائر حقيقي ولا النطاق المشترك القديم 0 المقفول)، ونطاقه
      // لازم يرد فارغًا — كل زائر بياناته على جهازه وحده ومش بيقرأ غيره
      let guestFavorites = 0;
      let probeScopeId = 0;
      try {
        probeScopeId = await guestScopeIdForToken(`guest-${crypto.randomUUID()}`);
        const favs = await db.select().from(schema.favorites).where(eq(schema.favorites.accountId, probeScopeId));
        guestFavorites = favs.length;
        const rows = await db.select().from(schema.userData).where(eq(schema.userData.accountId, probeScopeId));
        const isolated = guestFavorites === 0 && rows.length === 0;
        checks.push({
          id: "guest-data",
          label: "بيانات الزائر (مفضلة وإعدادات وتقدم)",
          ok: isolated,
          detail: isolated
            ? "كل زائر ليه نطاقه المستقل بتوكن جهازه: نطاق جديد بيرد فارغًا من الخادم، والأقسام الأساسية بتشتغل عليه من غير حساب، وعلامات المصحف على الجهاز بس وخارج التقدم المزامَن"
            : "نطاق زائر جديد رجع فيه بيانات — العزل بين الزوار مش سليم",
        });
      } catch {
        checks.push({ id: "guest-data", label: "بيانات الزائر (مفضلة وإعدادات وتقدم)", ok: false, detail: "الخادم ما ردش على نطاق الزائر" });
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
      // ٣) البصمات المنشورة بتتقرا من غير حساب (النشر بس هو اللي بيحتاج حساب).
      // العدّ بنفس منطق القراءة العامة للزائر حرفيًا (getFootprints بلا حساب):
      // approved ومحتوى الموقوفين مخفي عنه (بذور الإدارة بحساب 0 ظاهرة لأنها
      // مش موقوفة)، والقراءة بترجع دفعة 100 بـoffset مع total/nextOffset — فالنص بيقول الإجمالي الظاهر
      // وعدد المعروض فعلًا من غير مبالغة، وpublicFootprints هو الإجمالي الظاهر.
      let publicFootprints = 0;
      try {
        const all = await db.select().from(schema.footprints);
        const suspendedIds = await suspendedAccountIds(db);
        publicFootprints = all.filter((f) => f.status === "approved" && !suspendedIds.has(f.accountId)).length;
        const shownFootprints = Math.min(publicFootprints, 100);
        checks.push({
          id: "footprints-public",
          label: "قراءة «اترك بصمة» كزائر",
          ok: true,
          detail: publicFootprints > 100
            ? `الزائر شايف أحدث ${shownFootprints} من أصل ${publicFootprints} بصمة منشورة ظاهرة له (محتوى الموقوفين مخفي عنه، والقراءة العامة دفعات 100 بـoffset وtotal/nextOffset فالباقي بيتجاب بالتصفح) — كتابة بصمة أو تفاعل بيطلب حساب بس`
            : `${publicFootprints} بصمة منشورة ظاهرة للزائر للقراءة (محتوى الموقوفين مخفي عنه، والقراءة العامة دفعات 100 بـoffset وtotal/nextOffset) — كتابة بصمة أو تفاعل بيطلب حساب بس`,
        });
      } catch {
        checks.push({ id: "footprints-public", label: "قراءة «اترك بصمة» كزائر", ok: false, detail: "تعذّرت قراءة البصمات المنشورة" });
      }
      // ٤) أسئلة منار المنشورة بتتقرا من غير حساب (السؤال بس هو اللي بيحتاج حساب).
      // نفس منطق القراءة العامة للزائر (getManarQuestions بلا حساب):
      // answered+published ومحتوى الموقوفين مخفي عنه، ودفعات 100 بـoffset —
      // وpublishedManar هو الإجمالي الظاهر للزائر.
      let publishedManar = 0;
      try {
        const all = await db.select().from(schema.manarQuestions);
        const suspendedIds = await suspendedAccountIds(db);
        publishedManar = all.filter((q) => q.status === "answered" && q.published === 1 && !suspendedIds.has(q.accountId)).length;
        const shownManar = Math.min(publishedManar, 100);
        checks.push({
          id: "manar-public",
          label: "قراءة «اسأل منار» كزائر",
          ok: true,
          detail: publishedManar > 100
            ? `الزائر شايف أحدث ${shownManar} من أصل ${publishedManar} سؤال وجواب منشور ظاهر له (محتوى الموقوفين مخفي عنه، والقراءة العامة دفعات 100 بـoffset وtotal/nextOffset فالباقي بيتجاب بالتصفح) — إرسال سؤال جديد بيطلب حساب بس`
            : `${publishedManar} سؤال وجواب منشور ظاهر للزائر (محتوى الموقوفين مخفي عنه، والقراءة العامة دفعات 100 بـoffset وtotal/nextOffset) — إرسال سؤال جديد بيطلب حساب بس`,
        });
      } catch {
        checks.push({ id: "manar-public", label: "قراءة «اسأل منار» كزائر", ok: false, detail: "تعذّرت قراءة الأسئلة المنشورة" });
      }
      // ٥) النسخة الاحتياطية للزائر: تصدير/استيراد نطاقه هو بتوكن جهازه
      // (exportBackup/importBackup)، والفارغ القديم مرفوض — الفحص هنا
      // بيأكد إن نطاق الفحص الجديد لسه فارغًا وقابلًا للتصدير كافتراضي
      try {
        const rows = probeScopeId
          ? await db.select().from(schema.userData).where(eq(schema.userData.accountId, probeScopeId))
          : [];
        checks.push({
          id: "guest-backup",
          label: "النسخة الاحتياطية للزائر",
          ok: rows.length === 0 && guestFavorites === 0,
          detail: "بيانات كل زائر قابلة للتصدير والاستيراد من كارت النسخة الاحتياطية بتوكن جهازه وحده — وعلامات المصحف على الجهاز بس ومش داخلة النسخة",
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
    description: "Admin-only: returns the server-archive status for the Publishing Center card — when the last server data archive (a reference file for download outside the server, with no in-app restore from it) was exported from inside the app (stored in the shared server_backup_meta record), how many days ago that was, whether a new one is due (never done or older than 7 days), and live row counts of registered accounts' data (accounts, their favorites, footprints, Manar questions, both leaderboards including the «مسابقات دينية» quiz leaderboard, and crash reports; guest scopes are never counted as accounts and their data is not in the archive). The archive itself never contains Mushaf bookmarks (device-only), photo bytes, or any secret, and no secret is ever returned here.",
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
        quizLeaderboard: z.number(),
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
      const [accounts, favorites, footprints, manarQuestions, leaderboard, quizLeaderboard, crashReports] = await Promise.all([
        db.select().from(schema.accounts),
        db.select().from(schema.favorites),
        db.select().from(schema.footprints),
        db.select().from(schema.manarQuestions),
        db.select().from(schema.leaderboard),
        db.select().from(schema.quizLeaderboard),
        db.select().from(schema.crashReports),
      ]);
      return {
        lastExportAt,
        daysSince,
        due: !lastExportAt || daysSince >= 7,
        counts: {
          accounts: accounts.length,
          favorites: favorites.filter((f) => isRegisteredAccountId(f.accountId)).length,
          footprints: footprints.filter((f) => isRegisteredAccountId(f.accountId)).length,
          manarQuestions: manarQuestions.filter((q) => isRegisteredAccountId(q.accountId)).length,
          leaderboard: leaderboard.filter((r) => isRegisteredAccountId(r.accountId)).length,
          quizLeaderboard: quizLeaderboard.filter((r) => isRegisteredAccountId(r.accountId)).length,
          crashReports: crashReports.length,
        },
      };
    },
  }),

  exportServerBackup: defineAction({
    description: "Admin-only: builds one server data archive JSON for «سيهدين» — a reference file for the owner to download and keep outside the server, with no in-app restore from it — accounts metadata (never password hashes or security answers), registered accounts' favorites and preferences/progress only (guest scopes and the legacy shared scope never leak into the archive) and the shared admin content (password hash stripped), footprints with reaction counts, Manar questions, both leaderboards («فليتنافس المتنافسون» under leaderboard and «مسابقات دينية» under quiz_leaderboard), reports/blocks/notifications counts, and the public publishing identity (never the VAPID private key, the FCM service-account JSON, session tokens, push endpoints/keys, or FCM device tokens). Mushaf bookmarks are device-only and outside the synced progress, so they are not in the archive, and photo bytes are not exported either (only hasPhoto flags). Records the export time as the last server archive export and returns the JSON string for the owner to download and keep outside the server.",
    request: z.object({ adminToken: z.string().min(1).max(200) }),
    response: z.object({ ok: z.boolean(), error: z.string(), backupJson: z.string(), exportedAt: z.string() }),
    async handler(ctx, args): Promise<{ ok: boolean; error: string; backupJson: string; exportedAt: string }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const exportedAt = new Date().toISOString();
      const [accounts, favorites, userDataRows, footprints, reactions, manarQuestions, leaderboard, quizLeaderboard, reports, blocks, notifications, pushSubs, fcmTokenRows, crashReports] = await Promise.all([
        db.select().from(schema.accounts),
        db.select().from(schema.favorites),
        db.select().from(schema.userData),
        db.select().from(schema.footprints),
        db.select().from(schema.footprintReactions),
        db.select().from(schema.manarQuestions),
        db.select().from(schema.leaderboard),
        db.select().from(schema.quizLeaderboard),
        db.select().from(schema.reports),
        db.select().from(schema.blocks),
        db.select().from(schema.appNotifications),
        db.select().from(schema.pushSubscriptions),
        db.select().from(schema.fcmTokens),
        db.select().from(schema.crashReports),
      ]);
      // الأرشيف للمسجلين والمشترك العام بس: نطاقات الزوار السالبة
      // والمهجور 0 برّه الأرشيف وعدّاداته نهائيًا (مفضلة/إعدادات/تقدم
      // الزائر — وفيها إحداثيات «موقعي» — ما بتتسرّبش في ملف الأرشيف)،
      // وعدّادات Push/FCM أجهزة بس من غير عناوين ولا توكنات
      const regFavorites = favorites.filter((f) => isRegisteredAccountId(f.accountId));
      const regUserDataRows = userDataRows.filter((r) => isRegisteredAccountId(r.accountId));
      const regFootprints = footprints.filter((f) => isRegisteredAccountId(f.accountId));
      const regManarQuestions = manarQuestions.filter((q) => isRegisteredAccountId(q.accountId));
      const regLeaderboard = leaderboard.filter((r) => isRegisteredAccountId(r.accountId));
      const regQuizLeaderboard = quizLeaderboard.filter((r) => isRegisteredAccountId(r.accountId));
      const regReports = reports.filter((r) => isRegisteredAccountId(r.reporterAccountId));
      const regBlocks = blocks.filter((b) => isRegisteredAccountId(b.blockerAccountId));
      const regNotifications = notifications.filter((n) => isRegisteredAccountId(n.accountId));
      const reactionCounts = new Map<number, number>();
      for (const r of reactions) {
        if (isRegisteredAccountId(r.accountId)) reactionCounts.set(r.itemId, (reactionCounts.get(r.itemId) ?? 0) + 1);
      }
      const cfg = await publishConfigValues(db);
      const adminRow = userDataRows.find((r) => r.key === "admin" && r.accountId === schema.GUEST_ACCOUNT_ID);
      const adminStripped = stripAdminPasswordHash(adminRow?.value ?? "{}");
      let adminContent: unknown = null;
      try { adminContent = JSON.parse(adminStripped.json); } catch { adminContent = null; }
      const backup = {
        format: "sayahdin-server-backup",
        version: 1,
        exportedAt,
        note: "ملف أرشيف مرجعي لبيانات خادم سيهدين من مركز النشر، للتنزيل والحفظ برّه الخادم، ومفيش استعادة منه داخل التطبيق حاليًا — لا يحتوي أبدًا على بصمات كلمات المرور ولا إجابات أسئلة الأمان ولا رموز الجلسات ولا مفاتيح VAPID/FCM السرية ولا عناوين اشتراكات Push ولا توكنات أجهزة FCM ولا بايتات الصور، ولا بيانات نطاقات الزوار، وعلامات المصحف على الجهاز بس ومش داخلة الأرشيف.",
        counts: {
          accounts: accounts.length,
          favorites: regFavorites.length,
          userDataRows: regUserDataRows.length,
          footprints: regFootprints.length,
          manarQuestions: regManarQuestions.length,
          leaderboard: regLeaderboard.length,
          quizLeaderboard: regQuizLeaderboard.length,
          reports: regReports.length,
          blocks: regBlocks.length,
          notifications: regNotifications.length,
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
        favorites: regFavorites.map((f) => ({
          accountId: f.accountId,
          itemKey: f.itemKey,
          itemType: f.itemType,
          title: f.title,
          body: f.body,
          meta: f.meta,
          createdAt: f.createdAt.toISOString(),
        })),
        userData: regUserDataRows
          .map((r) => ({ key: r.key, accountId: r.accountId, value: r.key === "progress" ? sanitizeProgressJson(r.value) : r.key === "prefs" ? sanitizePrefsJson(r.value) : r.value, updatedAt: r.updatedAt.toISOString() })),
        adminContent,
        footprints: regFootprints.map((f) => ({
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
        manarQuestions: regManarQuestions.map((q) => ({
          id: q.id,
          accountId: q.accountId,
          question: q.question,
          answer: q.answer,
          published: q.published === 1,
          status: q.status,
          createdAt: q.createdAt.toISOString(),
        })),
        leaderboard: regLeaderboard.map((l) => ({
          accountId: l.accountId,
          weekKey: l.weekKey,
          points: l.points,
          visible: l.visible === 1,
          updatedAt: l.updatedAt.toISOString(),
        })),
        quiz_leaderboard: regQuizLeaderboard.map((l) => ({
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
      // تسجيل وقت التصدير كآخر نسخة احتياطية للخادم (سجل مشترك عام في 0)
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
