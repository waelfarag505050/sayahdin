// المصادر الخارجية المعتمدة لمساعد «سيهدين» — اعتمدها وائل ٢٠٢٦-١٢-٢٢
// (مجموعتين، ودار الإفتاء المصرية مشالة بقراره وما ترجعش).
//
// القاعدة: محتوى سيهدين أولًا، ولو مش كافي الخادم يبحث هنا بس — لا بحث
// ويب مفتوح ولا مواقع من عند النموذج. اللي ليه API رسمي مفتوح بيتبحث
// آليًا فعلًا (Quranpedia وHadeethEnc). اللي محتاج توكن/اعتماد
// (Quran Foundation وSunnah.com والدرر السنية) محوّله جاهز بمفتاح بيئة
// اختياري من غير قيم، ومن غير المفتاح بيبقى رابط مرجعي بس. وباقي
// المواقع ما لهاش API عام موثق، فهي روابط مرجعية تظهر للمستخدم وما
// بندّعيش إن المساعد قرأها، ولا كشط ولا تجاوز شروط أي موقع.
// المكتبة الشاملة: كتب مختارة بعينها للسيرة والتاريخ، لا بحث مفتوح.
// أربعة إضافية اعتمدها وائل ٢٠٢٦-١٢-٢٢: MP3Quran للتلاوة (تشغيل من
// المصدر، مفيش ملفات صوت جوه التطبيق)، وQuranEnc لترجمات المعاني بس
// (نشر بلا تعديل مع ذكر الناشر والإصدار)، وتراث العام بكتب مختارة بعينها
// في التفسير والحديث والفقه واللغة فوق كتب السيرة، وAlAdhan للمواقيت
// والهجري والقبلة للتحقق ولمدن بره نطاق التطبيق لا بديلًا عن حسابه المحلي.
// السيرة النبوية (اعتمدها وائل ٢٠٢٦-١٢-٢٢): تراث بكتب سيرة مختارة
// بحثًا آليًا في الكتب دي بس، وقسم السيرة في الدرر رابطًا مرجعيًا لحد
// التوكن، وأطلس سكينة رابط خريطة وخط زمني مرجعي لا مصدر نقل.

export type SourceCategory = "quran" | "hadith" | "fatwa" | "seera" | "azkar" | "language" | "times" | "general";
export type SourceMode = "api-open" | "api-token" | "reference";

export interface ApprovedSource {
  id: string;
  name: string;
  categories: SourceCategory[];
  mode: SourceMode;
  homeUrl: string;
  // متغيرات بيئة اختيارية للمحوّلات اللي محتاجة توكن/اعتماد — أسماء بس،
  // القيم عند وائل على الخادم ومش في الكود أبدًا.
  envKeys?: string[];
  note?: string;
}

export const APPROVED_SOURCES: ApprovedSource[] = [
  // المجموعة الأولى (بعد شيل دار الإفتاء المصرية بقرار وائل)
  { id: "quran-foundation", name: "Quran.com", categories: ["quran"], mode: "api-token", homeUrl: "https://quran.com/", envKeys: ["QURAN_FOUNDATION_CLIENT_ID", "QURAN_FOUNDATION_CLIENT_SECRET"], note: "API رسمي باعتماد OAuth من Quran Foundation" },
  { id: "dorar", name: "الدرر السنية", categories: ["hadith", "quran", "fatwa", "seera"], mode: "api-token", homeUrl: "https://dorar.net/", envKeys: ["DORAR_API_TOKEN"], note: "API الحديث الرسمي بتوكن يطلب من المؤسسة؛ وقسم السيرة والموسوعة التاريخية رابط مرجعي لحد التوكن، والمساعد ما يدّعيش إنه قرأها" },
  { id: "hadeethenc", name: "موسوعة الأحاديث النبوية", categories: ["hadith", "azkar"], mode: "api-open", homeUrl: "https://hadeethenc.com/ar/home" },
  { id: "islamweb", name: "إسلام ويب", categories: ["fatwa", "seera", "general"], mode: "reference", homeUrl: "https://www.islamweb.net/ar/" },
  { id: "azhar-fatwa", name: "مركز الأزهر العالمي للفتوى الإلكترونية", categories: ["fatwa"], mode: "reference", homeUrl: "https://service.azhar.eg/Services/fatwarequest" },
  { id: "hisn", name: "حصن المسلم — موقع الشيخ سعيد بن وهف القحطاني", categories: ["azkar"], mode: "reference", homeUrl: "https://binwahaf.com/" },
  // المجموعة التانية
  { id: "quranpedia", name: "الموسوعة القرآنية Quranpedia", categories: ["quran", "fatwa", "general"], mode: "api-open", homeUrl: "https://quranpedia.net/" },
  { id: "sunnah", name: "Sunnah.com", categories: ["hadith"], mode: "api-token", homeUrl: "https://sunnah.com/", envKeys: ["SUNNAH_API_KEY"], note: "API رسمي بمفتاح يطلب عبر GitHub" },
  { id: "islamqa", name: "الإسلام سؤال وجواب", categories: ["fatwa", "seera"], mode: "reference", homeUrl: "https://islamqa.info/ar" },
  { id: "binbaz", name: "موقع الشيخ ابن باز", categories: ["fatwa"], mode: "reference", homeUrl: "https://binbaz.org.sa/" },
  { id: "binothaimeen", name: "موقع الشيخ ابن عثيمين", categories: ["fatwa"], mode: "reference", homeUrl: "https://binothaimeen.net/" },
  { id: "shamela", name: "المكتبة الشاملة — كتب مختارة للسيرة والتاريخ", categories: ["seera"], mode: "reference", homeUrl: "https://shamela.ws/", note: "كتب مختارة بعينها بس: سيرة ابن هشام، زاد المعاد، البداية والنهاية — لا بحث مفتوح" },
  { id: "iifa", name: "مجمع الفقه الإسلامي الدولي", categories: ["fatwa"], mode: "reference", homeUrl: "https://iifa-aifi.org/ar" },
  // مصادر السيرة النبوية المعتمدة ٢٠٢٦-١٢-٢٢
  { id: "turath-seera", name: "تراث — كتب سيرة مختارة", categories: ["seera"], mode: "api-open", homeUrl: "https://app.turath.io/", note: "بحث نصي آلي في كتب السيرة السبعة المختارة بس (TURATH_SEERA_BOOKS)، لا تراث كله، واقتباس محدود منسوب للكتاب والمؤلف والموضع" },
  { id: "sakina-atlas", name: "أطلس سكينة للسيرة", categories: ["seera"], mode: "reference", homeUrl: "https://www.sakinaah.com/seerah", note: "رابط خريطة وخط زمني مرجعي يفتحه المستخدم، لا مصدر نقل للمساعد" },
  // أربعة إضافية معتمدة ٢٠٢٦-١٢-٢٢ — كلها API رسمي مفتوح بلا مفتاح
  { id: "mp3quran", name: "MP3Quran — تلاوات القرآن", categories: ["quran"], mode: "api-open", homeUrl: "https://www.mp3quran.net/", note: "زر تشغيل تلاوة سورة بقارئ يختاره المستخدم أو افتراضي، والتشغيل من خوادم MP3Quran من غير تنزيل ملفات صوت جوه التطبيق" },
  { id: "quranenc", name: "موسوعة القرآن الكريم QuranEnc — ترجمات المعاني", categories: ["quran"], mode: "api-open", homeUrl: "https://quranenc.com/", note: "للترجمة بس، التفسير العربي من Quranpedia؛ النشر بلا تعديل مع ذكر الناشر ورقم الإصدار" },
  { id: "turath-general", name: "تراث — كتب مختارة في التفسير والحديث والفقه واللغة", categories: ["quran", "hadith", "fatwa", "language"], mode: "api-open", homeUrl: "https://app.turath.io/", note: "بحث نصي آلي في كتب مختارة بعينها (TURATH_GENERAL_BOOKS) لا تراث كله، واقتباس محدود منسوب للكتاب والمؤلف والموضع" },
  { id: "aladhan", name: "AlAdhan — مواقيت وهجري وقبلة", categories: ["times"], mode: "api-open", homeUrl: "https://aladhan.com/", note: "للتحقق ولمدن بره نطاق التطبيق، مش بديل عن حساب التطبيق المحلي، وقد تختلف دقائق عن جدول المسجد المحلي" },
];

// معرّفات المصادر المعتمدة الـ١٩ — تحكم الإدارة في التشغيل/القفل
// (listAssistantSources/setAssistantSourceEnabled في actions.ts) بيشتغل
// على القائمة دي بس، ودار الإفتاء مش فيها أصلًا فما ينفعش ترجع من باب
// التحكم. نسخة actions.ts فيها مرآة للقائمة دي (عشان نسخة العميل ما
// عندهاش الملف ده) واختبار بيقارن المعرّفات عشان ما تنحرفش.
export const APPROVED_SOURCE_IDS: string[] = APPROVED_SOURCES.map((s) => s.id);
export function isApprovedSourceId(id: string): boolean {
  return APPROVED_SOURCES.some((s) => s.id === id);
}

// نطاقات الروابط المسموح تظهر للمستخدم أو تدخل الرد — أي رابط برّه دول
// بيعتبر مخترع وبيتفلتر على الخادم والعميل.
export const APPROVED_HOSTS = new Set([
  "quran.com", "dorar.net", "hadeethenc.com", "www.islamweb.net", "islamweb.net",
  "service.azhar.eg", "binwahaf.com", "quranpedia.net", "api.quranpedia.net",
  "sunnah.com", "islamqa.info", "binbaz.org.sa", "binothaimeen.net",
  "shamela.ws", "iifa-aifi.org", "app.turath.io", "turath.io", "api.turath.io",
  "www.sakinaah.com", "sakinaah.com",
  "mp3quran.net", "www.mp3quran.net", "api.mp3quran.net",
  "quranenc.com", "d.quranenc.com",
  "aladhan.com", "api.aladhan.com", "islamic.network",
]);

export function isApprovedUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    // خوادم صوت MP3Quran على نطاقات فرعية (server6.mp3quran.net مثلًا)
    return u.protocol === "https:" && (APPROVED_HOSTS.has(host) || host.endsWith(".mp3quran.net"));
  } catch {
    return false;
  }
}

export interface ExternalItem {
  id: string; // ext:<sourceId>:<n>
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
  text: string; // مقتطف محدود منسوب، مش النص الكامل
  attribution?: string; // صاحب القول/الكتاب/الجهة زي ما المصدر منسوب
  audioUrl?: string; // رابط تشغيل تلاوة من المصدر نفسه (MP3Quran) — زر تشغيل في الواجهة
}

export interface ExternalReference {
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
}

export function classifyQuestion(question: string): SourceCategory[] {
  const q = question.replace(/[ً-ٰٟ]/g, "");
  const cats = new Set<SourceCategory>();
  if (/تفسير|آية|ايه|سورة|قرآن|قران|سبب نزول|إعراب|اعراب|معنى قوله/.test(q)) cats.add("quran");
  if (/حديث|رواه|صحيح|ضعيف|تخريج|درجة الحديث|قال رسول الله|قال النبي/.test(q)) cats.add("hadith");
  if (/حكم|حلال|حرام|يجوز|فتوى|رأي|اراء|آراء|اختلاف|المذاهب|مكروه|واجب|فرض|سنة مؤكدة/.test(q)) cats.add("fatwa");
  if (/سيرة|غزوة|قصة النبي|الصحابة|الخلفاء|تاريخ|مولد النبي|الهجرة|شمائل|الغار|العنكبوت|الحمامتين|سراقة|طلع البدر|عام الحزن|المغازي|حجة الوداع|فتح مكة|وفاة النبي|أبا عمير|ابا عمير/.test(q)) cats.add("seera");
  if (/ذكر|أذكار|اذكار|دعاء|حصن المسلم|ورد/.test(q)) cats.add("azkar");
  if (/معنى كلمة|معنى لفظ|في اللغة|لسان العرب|مختار الصحاح|جذر كلمة|مرادف/.test(q)) cats.add("language");
  if (/مواقيت|أذان|اذان|صلاة الفجر|صلاة الظهر|صلاة العصر|صلاة المغرب|صلاة العشاء|التاريخ الهجري|هجري|قبلة|اتجاه القبلة/.test(q)) cats.add("times");
  if (/تلاوة|اسمع|شغّل|شغل|قارئ|بصوت|ترجمة|بالإنجليزي|بالانجليزي|بالفرنساوي|بالأردو/.test(q)) cats.add("quran");
  if (cats.size === 0) cats.add("general");
  return [...cats];
}

function stripHtml(s: string): string {
  return s.replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}
function clip(s: string, max: number): string {
  const a = Array.from(s.trim());
  return a.length <= max ? s.trim() : a.slice(0, max).join("") + "…";
}
function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function str(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
}

// تخزين مؤقت في الذاكرة لنتائج البحث الخارجي (ساعة) — بيخفف الضغط على
// المواقع المعتمدة وبيحترم حدود معدلاتها.
const cache = new Map<string, { at: number; items: ExternalItem[] }>();
const CACHE_TTL_MS = 60 * 60 * 1000;
const EXTERNAL_TIMEOUT_MS = 6000;

async function fetchJson(fetchFn: typeof fetch, url: string, headers?: Record<string, string>): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXTERNAL_TIMEOUT_MS);
  try {
    const res = await fetchFn(url, {
      headers: { Accept: "application/json", "User-Agent": "SayahdinAssistant/1.0", ...(headers ?? {}) },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Quranpedia: API رسمي مفتوح بلا مفتاح — بحث حي، حدّه ١٢٠/دقيقة.
async function searchQuranpedia(fetchFn: typeof fetch, question: string): Promise<ExternalItem[]> {
  const data = asRecord(await fetchJson(fetchFn, `https://api.quranpedia.net/v1/search/${encodeURIComponent(question)}`));
  if (!data) return [];
  const items: ExternalItem[] = [];
  const push = (title: string, text: string, attribution?: string) => {
    if (!title || !text || items.length >= 3) return;
    items.push({
      id: `ext:quranpedia:${items.length + 1}`,
      sourceId: "quranpedia",
      sourceName: "الموسوعة القرآنية Quranpedia",
      title: clip(stripHtml(title), 200),
      url: "https://quranpedia.net/",
      text: clip(stripHtml(text), 900),
      ...(attribution ? { attribution: clip(stripHtml(attribution), 200) } : {}),
    });
  };
  for (const kind of ["fatwas", "notes", "topics", "books"] as const) {
    const group = asRecord(data[kind]);
    const list = Array.isArray(group?.items) ? group.items : [];
    for (const raw of list.slice(0, 3)) {
      const it = asRecord(raw);
      if (!it) continue;
      const book = asRecord(it.book_info);
      push(
        str(it.ar_title) || str(it.title) || str(it.name) || str(book?.name),
        str(it.highlighted_text) || str(it.question_summary) || str(it.text) || str(it.content),
        str(it.author) || str(book?.author),
      );
    }
  }
  return items;
}

// HadeethEnc: API رسمي مفتوح بلا مفتاح، بس مفيهوش بحث نصي — تصنيفات
// وأحاديثها. بنطابق عنوان التصنيف مع كلمات السؤال وبنجيب حديثًا بشرحه.
let hadeethCategories: { at: number; list: { id: string; title: string }[] } | null = null;
async function searchHadeethEnc(fetchFn: typeof fetch, question: string): Promise<ExternalItem[]> {
  if (!hadeethCategories || Date.now() - hadeethCategories.at > 24 * 60 * 60 * 1000) {
    const data = await fetchJson(fetchFn, "https://hadeethenc.com/api/v1/categories/list/?language=ar");
    const list = Array.isArray(data) ? data : Array.isArray(asRecord(data)?.data) ? (asRecord(data)!.data as unknown[]) : [];
    const parsed = list.map((raw) => {
      const r = asRecord(raw);
      return r ? { id: str(r.id), title: str(r.title) } : { id: "", title: "" };
    }).filter((c) => c.id && c.title);
    if (parsed.length) hadeethCategories = { at: Date.now(), list: parsed };
  }
  if (!hadeethCategories) return [];
  const norm = (s: string) => s.replace(/[ً-ٰٟ]/g, "").replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
  const qTokens = norm(question).split(/\s+/).filter((t) => t.length >= 3);
  const matched = hadeethCategories.list
    .map((c) => ({ c, hits: qTokens.filter((t) => norm(c.title).includes(t)).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 2);
  const items: ExternalItem[] = [];
  for (const { c } of matched) {
    const listData = asRecord(await fetchJson(
      fetchFn,
      `https://hadeethenc.com/api/v1/hadeeths/list/?language=ar&category_id=${encodeURIComponent(c.id)}&page=1&per_page=3`,
    ));
    const list = Array.isArray(listData?.data) ? listData.data : [];
    const first = asRecord(list[0]);
    if (!first?.id) continue;
    const detail = asRecord(await fetchJson(
      fetchFn,
      `https://hadeethenc.com/api/v1/hadeeths/one/?id=${encodeURIComponent(str(first.id))}&language=ar`,
    ));
    if (!detail) continue;
    const text = [str(detail.hadeeth), str(detail.explanation)].filter(Boolean).join("\nشرح مبسط: ");
    if (!text) continue;
    items.push({
      id: `ext:hadeethenc:${items.length + 1}`,
      sourceId: "hadeethenc",
      sourceName: "موسوعة الأحاديث النبوية",
      title: clip(str(detail.title) || c.title, 200),
      url: "https://hadeethenc.com/ar/home",
      text: clip(stripHtml(text), 900),
      attribution: clip([str(detail.attribution), str(detail.grade)].filter(Boolean).join(" — "), 200) || undefined,
    });
  }
  return items;
}

// Sunnah.com: API رسمي بمفتاح — المحوّل جاهز وبيشتغل بس لو وائل حط
// SUNNAH_API_KEY على الخادم، ومن غيره المصدر رابط مرجعي.
async function searchSunnah(fetchFn: typeof fetch, question: string, apiKey: string): Promise<ExternalItem[]> {
  const data = asRecord(await fetchJson(
    fetchFn,
    `https://api.sunnah.com/v1/hadiths/search?query=${encodeURIComponent(question)}&limit=3`,
    { "x-api-key": apiKey },
  ));
  const list = Array.isArray(data?.data) ? data.data : [];
  const items: ExternalItem[] = [];
  for (const raw of list.slice(0, 3)) {
    const r = asRecord(raw);
    if (!r) continue;
    const hadiths = Array.isArray(r.hadith) ? r.hadith : [];
    const ar = hadiths.map(asRecord).find((h) => h?.lang === "ar") ?? asRecord(hadiths[0]);
    const text = str(ar?.body);
    if (!text) continue;
    const collection = str(r.collection);
    const number = str(r.hadithNumber);
    items.push({
      id: `ext:sunnah:${items.length + 1}`,
      sourceId: "sunnah",
      sourceName: "Sunnah.com",
      title: clip(`${collection} ${number}`.trim() || "حديث", 200),
      url: collection && number ? `https://sunnah.com/${encodeURIComponent(collection)}:${encodeURIComponent(number)}` : "https://sunnah.com/",
      text: clip(stripHtml(text), 900),
    });
  }
  return items.filter((i) => isApprovedUrl(i.url));
}

// كتب السيرة السبعة المعتمدة للبحث النصي الآلي في تراث — البحث في
// الكتب دي بس لا تراث كله، وكل نتيجة برّه معرّف كتاب من دول بتترمي
// حتى لو الـAPI رجّعها. المعرّفات من روابط الكتب على app.turath.io.
// «الرحيق المختوم» و«ما شاع ولم يثبت» موجودين على تراث نسخًا مصورة
// (PDF) من غير نص قابل للبحث الآلي المؤكد، فمعرّفهما null وبيتخطوا في
// البحث لحد ما يتوفر نصهما — والمساعد ما يدّعيش إنه قرأهما. حقوق
// الكتب المعاصرة لأصحابها وناشريها: اقتباس محدود منسوب بس.
export interface TurathSeeraBook {
  title: string;
  author: string;
  turathId: number | null;
}
export const TURATH_SEERA_BOOKS: TurathSeeraBook[] = [
  { title: "سيرة ابن هشام", author: "ابن هشام", turathId: 23833 },
  { title: "زاد المعاد في هدي خير العباد", author: "ابن قيم الجوزية", turathId: 197 },
  { title: "السيرة النبوية من البداية والنهاية", author: "ابن كثير", turathId: 1007700 },
  { title: "الرحيق المختوم", author: "صفي الرحمن المباركفوري", turathId: null },
  { title: "السيرة النبوية الصحيحة", author: "أكرم ضياء العمري", turathId: 122396 },
  { title: "ما شاع ولم يثبت في السيرة النبوية", author: "محمد بن عبد الله العوشن", turathId: null },
  { title: "الشمائل المحمدية", author: "الترمذي", turathId: 23647 },
];

// تراث: API عام بلا مفتاح — بحث نصي مقيد بمعرّف كل كتاب مختار على
// حدة. الاقتباس محدود (٧٠٠ حرف) ومنسوب للكتاب والمؤلف والموضع
// (الصفحة)، وأي نتيجة معرّف كتابها برّه القائمة بتترمي.
async function searchTurathBooks(
  fetchFn: typeof fetch,
  question: string,
  allBooks: TurathSeeraBook[],
  sourceId: string,
  sourceName: string,
): Promise<ExternalItem[]> {
  const books = allBooks.filter((b) => b.turathId !== null);
  const settled = await Promise.allSettled(
    books.map(async (book) => {
      const data = asRecord(await fetchJson(
        fetchFn,
        `https://api.turath.io/search?q=${encodeURIComponent(question)}&book=${book.turathId}&ver=3`,
      ));
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.results) ? data.results : [];
      const found: ExternalItem[] = [];
      for (const raw of list.slice(0, 2)) {
        const r = asRecord(raw);
        if (!r) continue;
        const meta = asRecord(r.meta) ?? r;
        const resultBookId = Number(str(meta.book_id) || str(meta.bookId) || str(meta.id));
        if (resultBookId && resultBookId !== book.turathId) continue;
        const text = str(r.text) || str(r.content) || str(meta.text);
        if (!text) continue;
        const page = str(meta.page) || str(r.page);
        const pageNum = /^\d+$/.test(page) ? page : "";
        found.push({
          id: `ext:${sourceId}:${book.turathId}:${found.length + 1}`,
          sourceId,
          sourceName,
          title: clip(`${book.title}${pageNum ? ` — صفحة ${pageNum}` : ""}`, 200),
          url: pageNum
            ? `https://app.turath.io/book/${book.turathId}?page=${pageNum}`
            : `https://app.turath.io/book/${book.turathId}`,
          text: clip(stripHtml(text), 700),
          attribution: clip(`${book.title} — ${book.author}${pageNum ? `، صفحة ${pageNum}` : ""}`, 200),
        });
      }
      return found;
    }),
  );
  // نتيجة واحدة على الأقل من كل كتاب لقينا فيه، عشان اختلاف الروايات
  // ودرجتها يبانوا من أكتر من كتاب (العمري وابن كثير خصوصًا).
  const perBook = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const firsts = perBook.filter((i) => i.id.endsWith(":1"));
  const seconds = perBook.filter((i) => !i.id.endsWith(":1"));
  return [...firsts, ...seconds].slice(0, 6).filter((i) => isApprovedUrl(i.url));
}

async function searchTurathSeera(fetchFn: typeof fetch, question: string): Promise<ExternalItem[]> {
  return searchTurathBooks(fetchFn, question, TURATH_SEERA_BOOKS, "turath-seera", "تراث — كتب سيرة مختارة");
}

// كتب تراث العامة المختارة بعينها (اعتمدها وائل ٢٠٢٦-١٢-٢٢) فوق كتب
// السيرة السبعة — بحث نصي في دول بس لا تراث كله، وكل قول منسوب لكتابه
// ومؤلفه وموضعه واقتباسه محدود. اختيارها: تفسير ابن كثير (تفسير بالمأثور
// محرر) والقرطبي (أحكام ولغة وقراءات) عشان اختلاف المفسرين يبان منسوبًا،
// وصحيحا البخاري ومسلم أصل الحديث وفتح الباري شرحه الأوسع، والمجموع
// للنووي فقه مقارن يعرض المذاهب بأدلتها، ولسان العرب معجم اللغة الأوسع.
// المعرّفات من روابط الكتب على turath.io. فتح الباري والمجموع نسختاهما
// على تراث نص مستخرج آليًا من النسخة المصورة، فقد يقع فيه خطأ والمعتمد
// المصورة — وده بيتنبه له في الرد. حقوق التحقيقات المعاصرة لأصحابها.
export interface TurathGeneralBook extends TurathSeeraBook {
  field: SourceCategory;
}
export const TURATH_GENERAL_BOOKS: TurathGeneralBook[] = [
  { title: "تفسير القرآن العظيم (تفسير ابن كثير)", author: "ابن كثير", turathId: 8473, field: "quran" },
  { title: "الجامع لأحكام القرآن (تفسير القرطبي)", author: "القرطبي", turathId: 20855, field: "quran" },
  { title: "صحيح البخاري", author: "البخاري", turathId: 1681, field: "hadith" },
  { title: "صحيح مسلم", author: "مسلم بن الحجاج", turathId: 1727, field: "hadith" },
  { title: "فتح الباري بشرح صحيح البخاري", author: "ابن حجر العسقلاني", turathId: 1018955, field: "hadith" },
  { title: "المجموع شرح المهذب", author: "النووي", turathId: 1005932, field: "fatwa" },
  { title: "لسان العرب", author: "ابن منظور", turathId: 1687, field: "language" },
];

async function searchTurathGeneral(
  fetchFn: typeof fetch,
  question: string,
  categories: SourceCategory[],
): Promise<ExternalItem[]> {
  // كتب المجال اللي السؤال عنه بس، عشان ما نغرقش الرد بنتائج برّه الموضوع
  const books = TURATH_GENERAL_BOOKS.filter((b) => categories.includes(b.field));
  if (!books.length) return [];
  return searchTurathBooks(
    fetchFn, question, books, "turath-general",
    "تراث — كتب مختارة في التفسير والحديث والفقه واللغة",
  );
}

// ---------- نوايا خاصة: تلاوة وترجمة ومواقيت ----------
// أسماء السور الـ١١٤ بترتيب المصحف — لتحليل «سورة الكهف» و«الآية ٢٥٥
// من البقرة» على الخادم من غير ما نحتاج بيانات العميل.
export const SURAH_NAMES = "الفاتحة،البقرة،آل عمران،النساء،المائدة،الأنعام،الأعراف،الأنفال،التوبة،يونس،هود،يوسف،الرعد،إبراهيم،الحجر،النحل،الإسراء،الكهف،مريم،طه،الأنبياء،الحج،المؤمنون،النور،الفرقان،الشعراء،النمل،القصص،العنكبوت،الروم،لقمان،السجدة،الأحزاب،سبأ،فاطر،يس،الصافات،ص،الزمر،غافر،فصلت،الشورى،الزخرف،الدخان،الجاثية،الأحقاف،محمد،الفتح،الحجرات،ق،الذاريات،الطور،النجم،القمر،الرحمن،الواقعة،الحديد،المجادلة،الحشر،الممتحنة،الصف،الجمعة،المنافقون،التغابن،الطلاق،التحريم،الملك،القلم،الحاقة،المعارج،نوح،الجن،المزمل،المدثر،القيامة،الإنسان،المرسلات،النبأ،النازعات،عبس،التكوير،الانفطار،المطففين،الانشقاق،البروج،الطارق،الأعلى،الغاشية،الفجر،البلد،الشمس،الليل،الضحى،الشرح،التين،العلق،القدر،البينة،الزلزلة،العاديات،القارعة،التكاثر،العصر،الهمزة،الفيل،قريش،الماعون،الكوثر،الكافرون،النصر،المسد،الإخلاص،الفلق،الناس".split("،");

function normalizeAr(s: string): string {
  return s.replace(/[ً-ٰٟ]/g, "").replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}

export function parseSurahAyah(question: string): { surah: number; ayah?: number } | null {
  const q = normalizeAr(question);
  const ref = q.match(/(\d{1,3})\s*[:：]\s*(\d{1,3})/);
  if (ref) {
    const surah = Number(ref[1]);
    const ayah = Number(ref[2]);
    if (surah >= 1 && surah <= 114 && ayah >= 1) return { surah, ayah };
  }
  let surah = 0;
  let bestLen = 0;
  SURAH_NAMES.forEach((name, i) => {
    const n = normalizeAr(name);
    // أطول اسم مطابق يكسب، عشان «آل عمران» ما تتخطفش بـ«عمران» وحدها
    if (n.length > bestLen && q.includes(n)) { surah = i + 1; bestLen = n.length; }
  });
  if (!surah) {
    const num = q.match(/سوره\s*(\d{1,3})/);
    if (num && Number(num[1]) >= 1 && Number(num[1]) <= 114) surah = Number(num[1]);
  }
  if (!surah) return null;
  const ayahMatch = q.match(/(?:الايه|ايه|الآيه)\s*(\d{1,3})/);
  const ayah = ayahMatch ? Number(ayahMatch[1]) : undefined;
  return ayah && ayah >= 1 ? { surah, ayah } : { surah };
}

export function isRecitationIntent(question: string): boolean {
  return /تلاوة|اسمع|شغّل|شغل|قارئ|بصوت|اقرأ لي|اقرا لي|سمّعني|سمعني/.test(normalizeAr(question));
}
export function isTranslationIntent(question: string): boolean {
  return /ترجمة|ترجم|بالإنجليزي|بالانجليزي|بالفرنساوي|بالأردو|بالاردو|معناها بالإنجليزي/.test(normalizeAr(question));
}
export function isTimesIntent(question: string): boolean {
  return /مواقيت|أذان|اذان|التاريخ الهجري|هجري|قبلة|اتجاه القبلة|صلاة (الفجر|الظهر|العصر|المغرب|العشاء) (في|ب|امتى|إمتى)/.test(normalizeAr(question));
}

// MP3Quran: API رسمي مفتوح بلا مفتاح — قائمة القراء ومصاحفهم وخوادم
// الصوت. بنختار القارئ اللي المستخدم سمّاه لو لقيناه، وإلا مشاري العفاسي
// افتراضيًا، وبنركّب رابط السورة من خادم المصحف نفسه. التشغيل من
// MP3Quran مباشرة، مفيش ملف صوت بيتنزل جوه التطبيق ولا بيعدي على خادمنا.
let mp3Reciters: { at: number; list: { name: string; server: string; surahs: Set<number> }[] } | null = null;
async function searchMp3Quran(fetchFn: typeof fetch, question: string): Promise<ExternalItem[]> {
  const parsed = parseSurahAyah(question);
  if (!parsed) return [];
  if (!mp3Reciters || Date.now() - mp3Reciters.at > 24 * 60 * 60 * 1000) {
    const data = asRecord(await fetchJson(fetchFn, "https://www.mp3quran.net/api/v3/reciters?language=ar"));
    const reciters = Array.isArray(data?.reciters) ? data.reciters : [];
    const list: { name: string; server: string; surahs: Set<number> }[] = [];
    for (const raw of reciters) {
      const r = asRecord(raw);
      if (!r) continue;
      const moshafs = Array.isArray(r.moshaf) ? r.moshaf : [];
      for (const mRaw of moshafs) {
        const m = asRecord(mRaw);
        const server = str(m?.server);
        if (!server.startsWith("https://")) continue;
        const surahs = new Set(str(m?.surah_list).split(",").map((x) => Number(x.trim())).filter((n) => n >= 1 && n <= 114));
        if (surahs.size) list.push({ name: str(r.name), server, surahs });
      }
    }
    if (list.length) mp3Reciters = { at: Date.now(), list };
  }
  if (!mp3Reciters) return [];
  const q = normalizeAr(question);
  const withSurah = mp3Reciters.list.filter((r) => r.surahs.has(parsed.surah));
  if (!withSurah.length) return [];
  const named = withSurah.find((r) => {
    const parts = normalizeAr(r.name).split(/\s+/).filter((w) => w.length >= 3);
    return parts.length > 0 && parts.every((w) => q.includes(w));
  });
  const chosen = named
    ?? withSurah.find((r) => normalizeAr(r.name).includes("العفاسي"))
    ?? withSurah[0];
  const audioUrl = `${chosen.server.replace(/\/?$/, "/")}${String(parsed.surah).padStart(3, "0")}.mp3`;
  if (!isApprovedUrl(audioUrl)) return [];
  const surahName = SURAH_NAMES[parsed.surah - 1];
  return [{
    id: `ext:mp3quran:${parsed.surah}`,
    sourceId: "mp3quran",
    sourceName: "MP3Quran — تلاوات القرآن",
    title: `تلاوة سورة ${surahName} بصوت ${chosen.name}`,
    url: "https://www.mp3quran.net/",
    text: `تلاوة سورة ${surahName} بصوت القارئ ${chosen.name} من MP3Quran. فيه زر تشغيل تحت الرد بيشغّل التلاوة من خوادم MP3Quran مباشرة.`,
    attribution: `القارئ ${chosen.name} — MP3Quran`,
    audioUrl,
  }];
}

// QuranEnc: API مفتوح بلا مفتاح لترجمات المعاني المراجعة — للترجمة بس،
// والتفسير العربي من Quranpedia زي ما هو. الترجمة بتتنقل بلا تعديل مع
// ذكر الناشر ورقم الإصدار زي ما الموسوعة بتشترط.
const QURANENC_KEYS: { match: RegExp; key: string; label: string }[] = [
  { match: /فرنساوي|français|french/, key: "french_montada", label: "الفرنسية" },
  { match: /أردو|اردو|urdu/, key: "urdu_junagarhi", label: "الأردية" },
  { match: /إسباني|اسباني|spanish/, key: "spanish_montada_eu", label: "الإسبانية" },
  { match: /./, key: "english_saheeh", label: "الإنجليزية" },
];
async function searchQuranEnc(fetchFn: typeof fetch, question: string): Promise<ExternalItem[]> {
  const parsed = parseSurahAyah(question);
  if (!parsed) return [];
  const q = normalizeAr(question);
  const chosen = QURANENC_KEYS.find((k) => k.match.test(q)) ?? QURANENC_KEYS[QURANENC_KEYS.length - 1];
  const surahName = SURAH_NAMES[parsed.surah - 1];
  const makeItem = (ayah: number, translation: string, footnotes: string): ExternalItem => ({
    id: `ext:quranenc:${parsed.surah}:${ayah}`,
    sourceId: "quranenc",
    sourceName: "موسوعة القرآن الكريم QuranEnc — ترجمات المعاني",
    title: `ترجمة معنى الآية ${ayah} من سورة ${surahName} إلى ${chosen.label}`,
    url: "https://quranenc.com/",
    // الترجمة بنصها بلا تعديل، والحواشي بعدها منسوبة للموسوعة
    text: clip(footnotes ? `${translation}\nحواشي الموسوعة: ${footnotes}` : translation, 1200),
    attribution: `موسوعة القرآن الكريم (QuranEnc)، ترجمة ${chosen.key} — تنشر بلا تعديل مع ذكر الناشر ورقم الإصدار كما في الموسوعة`,
  });
  if (parsed.ayah) {
    const data = asRecord(await fetchJson(
      fetchFn,
      `https://quranenc.com/api/v1/translation/aya/${chosen.key}/${parsed.surah}/${parsed.ayah}`,
    ));
    const result = asRecord(data?.result);
    const translation = str(result?.translation);
    if (!translation) return [];
    return [makeItem(parsed.ayah, translation, str(result?.footnotes))];
  }
  const data = asRecord(await fetchJson(
    fetchFn,
    `https://quranenc.com/api/v1/translation/sura/${chosen.key}/${parsed.surah}`,
  ));
  const list = Array.isArray(data?.result) ? data.result : [];
  const items: ExternalItem[] = [];
  for (const raw of list.slice(0, 3)) {
    const r = asRecord(raw);
    const translation = str(r?.translation);
    const ayah = Number(str(r?.aya)) || items.length + 1;
    if (translation) items.push(makeItem(ayah, translation, str(r?.footnotes)));
  }
  return items;
}

// AlAdhan/Islamic Network: API مجاني بلا مفتاح للمواقيت والهجري والقبلة
// — للتحقق ولمدن بره نطاق التطبيق، مش بديل عن حساب التطبيق المحلي،
// والمواقيت المحسوبة قد تختلف دقائق عن جدول المسجد المحلي.
async function searchAlAdhan(fetchFn: typeof fetch, question: string): Promise<ExternalItem[]> {
  const q = normalizeAr(question);
  const items: ExternalItem[] = [];
  const disclaimer = "تنبيه: دي مواقيت محسوبة من AlAdhan للتحقق أو لمدينة بره نطاق التطبيق، وقد تختلف دقائق عن جدول المسجد المحلي، ومواقيت التطبيق المحلية هي الأصل لمدينتك.";
  // القبلة بإحداثيات صريحة في السؤال بس — من غيرها ما نخمنش مكان المستخدم
  const coords = q.match(/(-?\d{1,2}\.\d+)\s*[,،]\s*(-?\d{1,3}\.\d+)/);
  if (/قبلة/.test(q) && coords) {
    const data = asRecord(await fetchJson(
      fetchFn,
      `https://api.aladhan.com/v1/qibla/${coords[1]}/${coords[2]}`,
    ));
    const direction = Number(str(asRecord(data?.data)?.direction));
    if (Number.isFinite(direction)) {
      items.push({
        id: "ext:aladhan:qibla",
        sourceId: "aladhan",
        sourceName: "AlAdhan — مواقيت وهجري وقبلة",
        title: "اتجاه القبلة من الإحداثيات المذكورة",
        url: "https://aladhan.com/",
        text: `اتجاه القبلة من الإحداثيات (${coords[1]}، ${coords[2]}) هو ${direction.toFixed(1)} درجة من الشمال بحسب AlAdhan. ${disclaimer}`,
        attribution: "AlAdhan / Islamic Network",
      });
    }
  }
  if (/هجري/.test(q)) {
    const now = new Date();
    const dd = String(now.getUTCDate()).padStart(2, "0");
    const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
    const data = asRecord(await fetchJson(
      fetchFn,
      `https://api.aladhan.com/v1/gToH/${dd}-${mm}-${now.getUTCFullYear()}`,
    ));
    const hijri = asRecord(asRecord(data?.data)?.hijri);
    const date = str(hijri?.date);
    const monthAr = str(asRecord(hijri?.month)?.ar);
    const year = str(hijri?.year);
    if (date) {
      items.push({
        id: "ext:aladhan:hijri",
        sourceId: "aladhan",
        sourceName: "AlAdhan — مواقيت وهجري وقبلة",
        title: "التاريخ الهجري اليوم",
        url: "https://aladhan.com/",
        text: `التاريخ الهجري اليوم بحسب AlAdhan: ${date}${monthAr ? ` (${monthAr} ${year} هـ)` : ""}. قد يختلف يومًا بحسب رؤية الهلال المحلية.`,
        attribution: "AlAdhan / Islamic Network",
      });
    }
  }
  // مدينة مذكورة صراحة بعد «في» — من غير مدينة ما نطلبش مواقيت مدينة مخمنة
  const cityMatch = question.match(/(?:مواقيت|أذان|اذان|صلاة[^؟?]*?)\s+(?:في|بمدينة|ب)\s+([\u0600-\u06FF ]{2,30}?)(?:\s+(?:امتى|إمتى|النهاردة|اليوم|بكرة)|[؟?]|$)/);
  const city = cityMatch?.[1]?.trim();
  if (city && /مواقيت|أذان|اذان|صلاة/.test(q)) {
    const data = asRecord(await fetchJson(
      fetchFn,
      `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=${encodeURIComponent("مصر")}&method=5`,
    ));
    const timings = asRecord(asRecord(data?.data)?.timings);
    if (timings) {
      const label: Record<string, string> = { Fajr: "الفجر", Sunrise: "الشروق", Dhuhr: "الظهر", Asr: "العصر", Maghrib: "المغرب", Isha: "العشاء" };
      const parts = Object.entries(label)
        .map(([k, ar]) => (str(timings[k]) ? `${ar} ${str(timings[k])}` : ""))
        .filter(Boolean);
      if (parts.length) {
        items.push({
          id: "ext:aladhan:timings",
          sourceId: "aladhan",
          sourceName: "AlAdhan — مواقيت وهجري وقبلة",
          title: `مواقيت الصلاة في ${city} اليوم`,
          url: "https://aladhan.com/",
          text: `مواقيت اليوم في ${city} بحسب AlAdhan (طريقة الهيئة المصرية العامة للمساحة): ${parts.join("، ")}. ${disclaimer}`,
          attribution: "AlAdhan / Islamic Network",
        });
      }
    }
  }
  return items.filter((i) => isApprovedUrl(i.url));
}

export interface ExternalRetrieval {
  items: ExternalItem[]; // اللي اتقرأ فعلًا من API معتمد
  references: ExternalReference[]; // روابط مرجعية بس، المساعد ما قرأهاش
  categories: SourceCategory[];
}

// البحث الخارجي: بيتنادى بس لما محتوى سيهدين مش كافي (العميل بيبعت
// external=true) أو سؤال حكم/اختلاف آراء أو تلاوة/ترجمة/مواقيت. أقصى
// ٤ مهام بحث بالتوازي، والنيات الخاصة (تلاوة/ترجمة/مواقيت) ليها أولوية.
// disabledSourceIds: مصادر قفلتها الإدارة من لوحة التحكم — المقفل ما
// بيتبحثش أصلًا ولا بيظهر رابطًا مرجعيًا، ونتائج الكاش القديمة منه
// بتتفلتر برّه حتى لو اتخزنت قبل القفل.
export async function retrieveExternal(
  question: string,
  deps: {
    fetchFn?: typeof fetch;
    env?: Record<string, string | undefined>;
    disabledSourceIds?: ReadonlySet<string> | readonly string[];
  } = {},
): Promise<ExternalRetrieval> {
  const fetchFn = deps.fetchFn ?? fetch;
  const env = deps.env ?? process.env;
  const disabled = new Set(deps.disabledSourceIds ?? []);
  const categories = classifyQuestion(question);
  const cacheKey = `${categories.join(",")}|${[...disabled].sort().join(",")}|${question.trim()}`;
  const cached = cache.get(cacheKey);
  const relevant = APPROVED_SOURCES.filter(
    (s) => !disabled.has(s.id) && s.categories.some((c) => categories.includes(c) || c === "general"),
  );
  const references: ExternalReference[] = relevant
    .filter(
      (s) =>
        s.mode === "reference" ||
        (s.envKeys ?? []).some((k) => !(env[k] ?? "").trim()) ||
        // قسم السيرة في الدرر رابط مرجعي دايمًا لحد التوكن، حتى لو
        // توكن الحديث موجود، لأن بحث السيرة الآلي فيها مش مفعّل.
        (s.id === "dorar" && categories.includes("seera")),
    )
    .map((s) => ({
      sourceId: s.id,
      sourceName: s.name,
      title:
        s.id === "dorar" && categories.includes("seera")
          ? "الدرر السنية — موسوعة السيرة والموسوعة التاريخية (رابط مرجعي)"
          : s.id === "sakina-atlas"
            ? "أطلس سكينة للسيرة — خريطة وخط زمني (رابط مرجعي)"
            : s.name,
      url: s.homeUrl,
    }));
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { items: cached.items.filter((i) => !disabled.has(i.sourceId)), references, categories };
  }

  const jobs: Promise<ExternalItem[]>[] = [];
  if (!disabled.has("mp3quran") && isRecitationIntent(question)) jobs.push(searchMp3Quran(fetchFn, question));
  if (!disabled.has("quranenc") && isTranslationIntent(question)) jobs.push(searchQuranEnc(fetchFn, question));
  if (!disabled.has("aladhan") && isTimesIntent(question)) jobs.push(searchAlAdhan(fetchFn, question));
  if (!disabled.has("quranpedia") && categories.some((c) => ["quran", "fatwa", "general"].includes(c))) jobs.push(searchQuranpedia(fetchFn, question));
  if (!disabled.has("hadeethenc") && categories.some((c) => ["hadith", "azkar"].includes(c))) jobs.push(searchHadeethEnc(fetchFn, question));
  if (!disabled.has("turath-seera") && categories.includes("seera")) jobs.push(searchTurathSeera(fetchFn, question));
  if (!disabled.has("turath-general") && categories.some((c) => ["quran", "hadith", "fatwa", "language"].includes(c))) jobs.push(searchTurathGeneral(fetchFn, question, categories));
  const sunnahKey = (env.SUNNAH_API_KEY ?? "").trim();
  if (!disabled.has("sunnah") && sunnahKey && categories.includes("hadith")) jobs.push(searchSunnah(fetchFn, question, sunnahKey));
  // Quran Foundation والدرر: محوّلاتهما محتاجة اعتماد/توكن وشكل وصول
  // مؤكد من الجهة، فمن غيره بيبقوا روابط مرجعية (في references فوق)
  // ومش بندّعي بحثًا آليًا فيهم.

  const settled = await Promise.allSettled(jobs.slice(0, 4));
  const items = settled
    .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
    .filter((i) => !disabled.has(i.sourceId))
    .slice(0, 8);
  cache.set(cacheKey, { at: Date.now(), items });
  return { items, references, categories };
}
