import { integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// بيانات كل حساب مربوطة بحسابه: account_id هو معرّف صاحب الصف، وإشارته
// بتحدد نوع النطاق — معرّفات الحسابات المسجلة موجبة وتبدأ من 1، ونطاق كل
// زائر (توكن guest-<uuid> ثابت على جهازه) معرّف سالب مشتق حتميًا من بصمة
// SHA-256 لتوكنه في actions.ts (التوكن الخام نفسه مش محفوظ في أي جدول)،
// فمفيش تصادم ممكن مع حساب حقيقي ولا الزائر بيتحسب حسابًا في أي إحصاء.
// القيمة 0 ما بقتش نطاق زائر مشترك: هي النطاق العام القديم المهجور،
// وبيانات الزوار القديمة اللي فيه غير قابلة للنسبة لزائر بعينه فمقفولة
// عن القراءة والكتابة والتصدير والاستيراد نهائيًا (لا ترحيل). اللي لسه
// بيتحفظ في 0 هو المشترك العام بس: محتوى الإدارة وسجل أرشيف الخادم.
// لا جدول نطاقات زوار ولا ترحيل جديد: أعمدة account_id الصحيحة الحالية
// بتستوعب المعرّفات السالبة زي ما هي.
export const GUEST_ACCOUNT_ID = 0;

export const favorites = sqliteTable(
  "favorites",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemKey: text("item_key").notNull(),
    itemType: text("item_type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    meta: text("meta").notNull().default(""),
    accountId: integer("account_id").notNull().default(GUEST_ACCOUNT_ID),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    // نفس العنصر ممكن يكون مفضّلًا عند أكثر من حساب، لكن مرة واحدة لكل حساب
    uniqueIndex("favorites_account_item_unique").on(table.accountId, table.itemKey),
  ],
);

// حسابات المستخدمين: البريد فريد، وكلمة المرور لا تُحفظ نصًّا صريحًا أبدًا —
// تُحفظ بصمة PBKDF2 مع ملح عشوائي لكل حساب (password_hash بصيغة pbkdf2$iterations$salt$hash).
// الصورة الشخصية تُحفظ كبايتات في مخزن الكائنات (photo_blob_key) لا في الجدول،
// وبايتاتها بتتمسح من المخزن عند إزالتها أو حذف الحساب (مش بس المفتاح من الصف).
// استرجاع كلمة المرور بسؤال أمان بيكتبه المستخدم بنفسه مع إجابته وهو بيعمل
// الحساب (قرار المالك ١٦ ديسمبر ٢٠٢٦: لا رسالة إيميل ولا كود): السؤال نفسه
// بيتحفظ نصًّا (هو اللي بيظهر لصاحبه عند الاسترجاع)، أما الإجابة فلا تُحفظ
// نصًّا أبدًا — بصمة PBKDF2 بملح عشوائي زي كلمة المرور بالظبط
// (security_answer_hash) ومش بترجع لأي عميل ولا بتظهر للإدارة. الحسابات
// القديمة اللي اتعملت قبل سؤال الأمان قيمتها فاضية، والتطبيق بيطلب منها
// تحطه أول دخول. محاولات الإجابة الغلط محدودة: العداد
// security_answer_attempts بيزيد مع كل إجابة غلط، وعند ٥ محاولات الاسترجاع
// بيقف لحد security_answer_locked_until (٣٠ دقيقة) وبعدها العداد بيتصفّر.
export const accounts = sqliteTable("accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().default(""), // اسم المستخدم الظاهر في حسابه
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  birthDate: text("birth_date").notNull(), // تاريخ الميلاد بصيغة YYYY-MM-DD
  photoBlobKey: text("photo_blob_key"),
  securityQuestion: text("security_question").notNull().default(""), // سؤال الأمان اللي كتبه المستخدم بنفسه — فاضي = حساب قديم لسه ما حطّش سؤال
  securityAnswerHash: text("security_answer_hash").notNull().default(""), // بصمة PBKDF2 لإجابة سؤال الأمان — الإجابة نفسها مش محفوظة في أي مكان
  securityAnswerAttempts: integer("security_answer_attempts").notNull().default(0), // محاولات إجابة غلط متتالية عند الاسترجاع
  securityAnswerLockedUntil: integer("security_answer_locked_until", { mode: "timestamp_ms" }), // قفل الاسترجاع المؤقت بعد ٥ محاولات غلط
  // إيقاف الحساب من الإدارة (الأمان الاجتماعي): suspended_until فارغ = الحساب شغّال،
  // وقيمة في المستقبل = موقوف لحد التاريخ ده (تاريخ بعيد جدًا = إيقاف دائم)،
  // وsuspension_reason سبب الإيقاف اللي بيظهر للمستخدم الموقوف.
  suspendedUntil: integer("suspended_until", { mode: "timestamp_ms" }),
  suspensionReason: text("suspension_reason").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// جدول أكواد استعادة كلمة المرور القديم (كود ٦ أرقام كان بيتبعت بالإيميل أو
// بيظهر على الشاشة): الاسترجاع بقى بسؤال الأمان (قرار المالك ١٦ ديسمبر ٢٠٢٦)
// فمفيش أكواد جديدة بتتولّد ولا رسائل بتتبعت. الجدول باقي بس عشان أي صفوف
// قديمة تتنضف مع حذف الحساب أو نجاح الاسترجاع بسؤال الأمان، ومش بيُقرأ في
// أي طريق استرجاع.
export const passwordResets = sqliteTable("password_resets", {
  accountId: integer("account_id").primaryKey(),
  codeHash: text("code_hash").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// جلسات تسجيل الدخول: رمز عشوائي طويل يُحفظ عند المستخدم ويُرسل مع كل طلب حساب.
// الجلسة بتنتهي بعد ٩٠ يومًا من created_at: الخادم بيرفض التوكن المنتهي
// وبيحذف صفه أول ما يتقدّم (انظر resolveAccountScope في actions.ts)، فلا
// عمود انتهاء منفصل ولا ترحيل لهذا البند. تغيير كلمة المرور من داخل الحساب
// بينهي كل الجلسات الأخرى وبيبقي الحالية، واسترجاع سؤال الأمان بينهي الكل.
export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  accountId: integer("account_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// لوحة صدارة قسم «فليتنافس المتنافسون»: صف واحد لكل حساب فيه نقاطه في الأسبوع
// الحالي (week_key هو تاريخ السبت بداية الأسبوع بصيغة YYYY-M-D) واختياره الظهور
// في اللوحة أو إخفاء نفسه منها (visible). النقاط نفسها تُحسب وتُحفظ في تقدم كل
// حساب، وهذا الجدول مجرد مرآة أسبوعية قابلة للترتيب بين الحسابات.
export const leaderboard = sqliteTable("leaderboard", {
  accountId: integer("account_id").primaryKey(),
  weekKey: text("week_key").notNull(),
  points: integer("points").notNull().default(0),
  visible: integer("visible").notNull().default(1), // 1 ظاهر في اللوحة، 0 مخفي باختياره
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// لوحة صدارة قسم «مسابقات دينية» الأسبوعية: نفس فكرة لوحة «فليتنافس
// المتنافسون» لكن بنقاط المسابقات وحدها (سؤال اليوم وجولات المستويات)،
// صف واحد لكل حساب فيه نقاط أسبوعه الحالي واختياره الظهور أو الإخفاء.
// النقاط والنجوم والسلسلة والشارات نفسها محفوظة في تقدم كل حساب، والجدول
// ده مرآة أسبوعية للترتيب بين المسجلين بس — الضيف ما بيظهرش فيها.
export const quizLeaderboard = sqliteTable("quiz_leaderboard", {
  accountId: integer("account_id").primaryKey(),
  weekKey: text("week_key").notNull(),
  points: integer("points").notNull().default(0),
  visible: integer("visible").notNull().default(1), // 1 ظاهر في اللوحة، 0 مخفي باختياره
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// قسم «اترك بصمة»: كل ما يكتبه مستخدم (كلمة طيبة، دعاء لغيره، فايدة مقترحة — حديث أو
// دعاء أو قصة — أو صدقة جارية: إهداء ختمة أو تسبيحات بنية شخص) بيتحفظ هنا أولًا بحالة
// «pending» (قيد المراجعة) ومش بيظهر للناس غير بعد موافقة الإدارة («approved»)،
// والرفض «rejected» بيخفيه عن الناس ويفضل باين لصاحبه في صفحة «بصمتي» بحالته
// من غير صورته: بايتات الصورة بتتمسح من المخزن والمفتاح بيتصفّر عند الرفض أو
// حذف البصمة أو حذف حساب صاحبها، فلو اتقبلت بعد رفض بتتنشر من غير الصورة.
// kind: word كلمة طيبة، dua دعاء لغيرك، benefit-hadith/benefit-dua/benefit-story فايدة،
// sadaqa-khatma/sadaqa-tasbih صدقة جارية. extra: عنوان الفايدة ومصدرها، أو اسم من
// أُهديت له الصدقة الجارية (بنية مين). photo_blob_key: صورة اختيارية يرفقها صاحب
// البصمة مع أثره، بايتاتها في مخزن الكائنات لا في الجدول، وبتظهر مع البصمة بعد الموافقة.
export const footprints = sqliteTable("footprints", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  kind: text("kind").notNull(),
  body: text("body").notNull(),
  extra: text("extra").notNull().default(""),
  photoBlobKey: text("photo_blob_key"),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// تفاعلات «اترك بصمة»: «جزاك الله خيرًا» على الكلمة الطيبة والفايدة، و«آمين» على الدعاء
// والصدقة الجارية. كل حساب له تفاعل واحد على العنصر الواحد (بيتلغي بدوسة تانية).
export const footprintReactions = sqliteTable(
  "footprint_reactions",
  {
    itemId: integer("item_id").notNull(),
    accountId: integer("account_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.accountId] })],
);

// قسم «منار» — ركن «اسأل منار»: سؤال يبعته مستخدم مسجّل، وبيتحفظ أولًا بحالة
// «pending» (قيد المراجعة). الإدارة ترد عليه من مجلد «أسئلة منار» في لوحة التحكم:
// الرد إما «خاص» (published = 0: السائل بس هو اللي يشوفه في «أسئلتي») أو «منشور»
// (published = 1: يظهر سؤالًا وجوابًا لكل الناس في القسم بعد مراجعة الإدارة)،
// والحالة تصبح «answered». الرفض «rejected» بيخفي السؤال عن الناس ويفضل باين
// لصاحبه في «أسئلتي» بحالته. answer فاضي طول ما السؤال لسه قيد المراجعة.
export const manarQuestions = sqliteTable("manar_questions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  question: text("question").notNull(),
  answer: text("answer").notNull().default(""),
  published: integer("published").notNull().default(0), // 1 = الرد منشور لكل الناس، 0 = رد خاص للسائل
  status: text("status", { enum: ["pending", "answered", "rejected", "in_progress"] }).notNull().default("pending"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// اعتماد كلمة مرور الإدارة (صف واحد id = 1): كلمة المرور لا تُحفظ نصًّا أبدًا —
// بصمة PBKDF2 بملح عشوائي زي حسابات المستخدمين. الخادم وحده يتحقق منها: لا تُرسل
// البصمة لأي عميل، وكل عمليات الإدارة (حفظ المحتوى، مراجعة البصمات وأسئلة منار،
// إدارة الحسابات، رفع صور الإدارة) بتتطلب رمز جلسة إدارة صالح من admin_sessions.
export const adminCredentials = sqliteTable("admin_credentials", {
  id: integer("id").primaryKey(),
  passwordHash: text("password_hash").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// جلسات الإدارة: رمز عشوائي طويل يُصدر عند نجاح تسجيل دخول الإدارة (أو إعداد كلمة
// المرور أول مرة) وينتهي بعد ١٢ ساعة؛ يُحذف عند الخروج من قسم الإدارة، وتغيير
// كلمة مرور الإدارة بينهي كل الجلسات الأخرى وبيبقي جلسة الطلب الحالية.
export const adminSessions = sqliteTable("admin_sessions", {
  token: text("token").primaryKey(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// ---------- الأمان الاجتماعي: إبلاغ وحظر وإشعارات ----------
// إبلاغات المستخدمين عن محتوى اجتماعي (بصمة في «اترك بصمة» أو سؤال/جواب منشور في
// «اسأل منار» أو حساب نفسه): target_type footprint/manar/account، وtarget_id معرّف
// العنصر المُبلَّغ عنه (أو معرّف الحساب في حالة الإبلاغ عن حساب)، وtarget_account_id
// صاحب المحتوى. الحالة pending قيد مراجعة الإدارة، وبعد المراجعة reviewed (اتاخد
// إجراء) أو dismissed (اتحفظ من غير إجراء).
export const reports = sqliteTable("reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  reporterAccountId: integer("reporter_account_id").notNull(),
  targetType: text("target_type").notNull(), // footprint | manar | account
  targetId: integer("target_id").notNull(),
  targetAccountId: integer("target_account_id").notNull(),
  reason: text("reason").notNull().default(""),
  details: text("details").notNull().default(""),
  status: text("status", { enum: ["pending", "reviewed", "dismissed"] }).notNull().default("pending"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// حظر مستخدم لمستخدم: الحاجب ما بيشوفش بصمات المحظور ولا أسئلته المنشورة ولا اسمه
// في لوحتي الصدارة («فليتنافس المتنافسون» و«مسابقات دينية»)، والمحظور ما يقدرش يتفاعل مع بصمات الحاجب. الحظر شخصي تمامًا:
// ما بيأثرش على ظهور المحظور لباقي الناس.
export const blocks = sqliteTable(
  "blocks",
  {
    blockerAccountId: integer("blocker_account_id").notNull(),
    blockedAccountId: integer("blocked_account_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.blockerAccountId, table.blockedAccountId] })],
);

// إشعارات جوه التطبيق: صف لكل إشعار بيوصّل لحساب بعينه — قبول بصمته أو رفضها، الرد
// على سؤاله في منار، إيقاف حسابه أو فكّ إيقافه. kind بيحدد النوع، وref_type/ref_id
// بيربطوا الإشعار بالعنصر صاحب الحدث (footprint/manar/account) عشان الواجهة تقدر
// تودّي المستخدم لمكانه. is_read 0 = لسه ما اتقريش.
export const appNotifications = sqliteTable("app_notifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  kind: text("kind").notNull(), // footprint_approved | footprint_rejected | manar_answered | account_suspended | account_unsuspended
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  refType: text("ref_type").notNull().default(""),
  refId: integer("ref_id").notNull().default(0),
  isRead: integer("is_read").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// إعدادات النشر والـAPK (صف واحد id = 1): هوية النشر العامة (الرابط العام واسم
// حزمة الأندرويد وبصمة شهادة التوقيع ومفتاح VAPID العام) ومفاتيح Push/FCM
// الخادمية. عمودا email_from/email_api_key بقايا خدمة إيميل استعادة كلمة
// المرور القديمة (Brevo): الاسترجاع بقى بسؤال الأمان من ١٦ ديسمبر ٢٠٢٦ فلا
// رسائل بتتبعت ولا العمودان بيُقرأوا أو بيُكتبوا في أي طريق — باقيين في
// الجدول بس عشان ما نلمسش بيانات محفوظة، وممنوع يرجعوا لأي عميل.
export const publishConfig = sqliteTable("publish_config", {
  id: integer("id").primaryKey(),
  publicUrl: text("public_url").notNull().default(""), // الرابط العام للنشر (دومين التطبيق لما يتنشر) — فاضي لحد ما المالك يحطه
  packageName: text("package_name").notNull().default("com.sayahdin.app"), // معرّف حزمة الأندرويد في ملفات النشر المولّدة
  sha256Fingerprint: text("sha256_fingerprint").notNull().default(""), // بصمة SHA-256 لشهادة توقيع التطبيق (لملف assetlinks.json)
  emailFrom: text("email_from").notNull().default(""), // بقايا قديمة غير مستخدمة (خدمة إيميل الاستعادة اتشالت)
  emailApiKey: text("email_api_key").notNull().default(""), // بقايا قديمة غير مستخدمة — سرّ خادمي لا يُرسل لأي عميل أبدًا
  vapidPublicKey: text("vapid_public_key").notNull().default(""), // مفتاح VAPID العام لاشتراكات Web Push
  vapidPrivateKey: text("vapid_private_key").notNull().default(""), // مفتاح VAPID الخاص — سرّ خادمي صرف: بيوقّع إشعارات Web Push من الخادم بس، وممنوع يرجع في أي رد لأي عميل
  // ربط مشروع Firebase بتاع المالك لإشعارات FCM الحقيقية لغلاف الـAPK (رسائل
  // الكتكوت توصل والتطبيق مقفول): fcm_project_id معرّف مشروع Firebase،
  // وfcm_service_account_json محتوى ملف مفتاح حساب الخدمة (JSON كامل) اللي
  // المالك بينزّله من Firebase Console — سرّ خادمي صرف:
  // بيتحفظ هنا وبيُستخدم من الخادم بس في إصدار رموز OAuth2 لإرسال FCM،
  // وممنوع يرجع في أي رد لأي عميل (الحالة العامة بترجع fcm_configured بس).
  fcmProjectId: text("fcm_project_id").notNull().default(""),
  fcmServiceAccountJson: text("fcm_service_account_json").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// اشتراكات Web Push: كل جهاز/متصفح بيشترك من «مركز النشر» بيتحفظ اشتراكه هنا
// (endpoint فريد + مفاتيح التشفير) عشان خادم الإشعارات يقدر يبعت تنبيهات الأذان
// والتذكيرات للجهاز والتطبيق مقفول بعد ربط مفتاح VAPID الخاص عند النشر.
// الـendpoint مقيد خادميًا (حماية SSRF) بمضيفات خدمات الدفع المعروفة بس
// (FCM وMozilla وApple وWNS بنطاقات *.notify.windows.com) على HTTPS بلا
// منفذ غير ٤٤٣ وبلا بيانات مستخدم، وبسقف ٢٠ اشتراكًا لكل حساب/نطاق زائر؛
// وأي صف قديم برّه القائمة ما بيتبعتش له وبيتحذف عند أول محاولة إرسال.
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().default(GUEST_ACCOUNT_ID),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull().default(""),
  auth: text("auth").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// توكنات أجهزة FCM: كل تثبيت لغلاف الـAPK بياخد توكن تسجيل من Firebase
// Cloud Messaging أول ما يفتح (بعد إذن الإشعارات) وبيسجّله هنا، والخادم بيبعت
// بيه إشعارات رسائل الكتكوت (وأي دفع مستقبلي) للأجهزة والتطبيق مقفول.
// التوكن فريد لكل تثبيت، وبيتربط بحساب المستخدم لو مسجّل دخوله، أو بنطاق
// الزائر السالب المشتق من توكن guest-<uuid> بتاع جهازه لو زائر.
// التوكنات اللي FCM بيرد إنها ميتة (UNREGISTERED) بتتشال من الإرسال.
export const fcmTokens = sqliteTable("fcm_tokens", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().default(GUEST_ACCOUNT_ID),
  token: text("token").notNull().unique(),
  platform: text("platform").notNull().default("android"),
  // إصدار التطبيق اللي سجّل التوكن، بصيغة "2.8.1+78" (اسم الإصدار + رقم
  // البناء). نص فاضي = نسخة ما بعتتش إصدارها عند التسجيل (ومنها بناء 78):
  // الخادم بيعتبرها قادرة على فقاعة الكتكوت وبيبعت لها data-only، والإشعار
  // العادي بيروح بس لرقم بناء صريح أقدم من أول نسخة فيها خدمة الفقاعة.
  appVersion: text("app_version").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// تقارير الأعطال: لما التطبيق يقع أو يرمي خطأ غير متوقع عند أي مستخدم، العميل
// بيبعت تقريرًا تلقائيًا هنا (رسالة الخطأ وسياقه وإصدار التطبيق والجهاز) من غير
// ما المستخدم يبلّغ، والإدارة بتشوف التقارير من مجلد «تقارير الأعطال» في لوحة
// التحكم. account_id هو صاحب الجهاز لو مسجّل (٠ = زائر/غير مسجّل: تقارير
// الأعطال تشخيصية وما بتتربطش بنطاق زائر بعينه)، والتقارير بتتمسح من
// الإدارة بعد مراجعتها.
export const crashReports = sqliteTable("crash_reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().default(GUEST_ACCOUNT_ID),
  message: text("message").notNull().default(""),
  stack: text("stack").notNull().default(""),
  appVersion: text("app_version").notNull().default(""),
  platform: text("platform").notNull().default(""), // native (غلاف الـAPK) أو web + وصف الجهاز/المتصفح المختصر
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// بيانات المستخدم بصيغة مفتاح/قيمة: «prefs» للإعدادات و«progress» للتقدم،
// وكلٌّ منهما محفوظ لكل حساب على حدة (account_id)، أما «admin» (محتوى الإدارة)
// فعام لصاحب التطبيق ويُحفظ دائمًا في النطاق العام (account_id = 0)،
// وإعدادات/تقدم الزائر في نطاقه السالب الخاص بيه وحده. علامات
// المصحف على الجهاز فقط: مش جزء من «progress» المزامَن ولا بتدخل أي نسخة
// احتياطية، فحذف الحساب من الخادم ما بيمسّهاش.
export const userData = sqliteTable(
  "user_data",
  {
    key: text("key").notNull(),
    accountId: integer("account_id").notNull().default(GUEST_ACCOUNT_ID),
    value: text("value").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.key, table.accountId] })],
);

// حدود المحاولات (rate limiting) الدائمة: صف لكل مفتاح حدّ — دخول حساب
// (مفتاحه بصمة SHA-256 للبريد المطبّع، فالبريد الخام مش محفوظ هنا)، دخول
// الإدارة، إنشاء الحسابات (لكل بريد + نافذة عامة)، تقارير الأعطال (لكل
// حساب/نطاق زائر + نافذة عامة + منع تكرار)، ومحاولات كلمة المرور الحالية
// جوه جلسة قائمة بمفاتيح منفصلة عن الدخول والاسترجاع (تحديث الحساب
// وحذفه لكل حساب، وتغيير كلمة مرور الإدارة). حذف الحساب (ذاتيًا أو
// إداريًا) بيحذف صفوف حدوده كلها وبصمة بريده معاه، والصفوف العامة
// بتفضل. سياق الفعل ما فيهوش IP، فالمفاتيح دي هي
// المتاح؛ والنوافذ العامة سقوفها سخية عشان ما تعطّلش الاستخدام الطبيعي.
// attempts عدّاد النافذة الحالية اللي بدأت window_started_at، وlocked_until
// قفل مؤقت بعد محاولات فاشلة متكررة، وlock_count عدد مرات القفل المتتالية
// من غير نجاح بينها (القفل بيطول من ١٥ لـ٣٠ دقيقة). النجاح بيحذف الصف
// فيصفّر العداد والقفل معًا. الجدول في قاعدة البيانات لا الذاكرة، فالحدود
// بتفضل شغالة بعد إعادة تشغيل الخادم ولو بقى أكتر من نسخة.
// ترحيله: drizzle/0021_add_rate_limits_table.sql — لازم يدخل أي مزامنة
// مأذونة جاية قبل ما الخادم الجديد يشتغل على قاعدة قديمة.
export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  windowStartedAt: integer("window_started_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
  lockCount: integer("lock_count").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// بلاغات زر «الرد غلط» في مساعد «سيهدين»: المستخدم بيبلّغ إن رد المساعد
// غلط، وبيتخزن السؤال والرد ومصادره ووقته بس عشان الإدارة تراجعه من
// listAssistantFeedback وتمسحه بـdeleteAssistantFeedback — من غير IP
// ولا حساب ولا أي بيانات حساسة زايدة. sources مصفوفة نصوص JSON (أسماء/
// معرّفات مصادر الرد زي ما العميل بعتها بحدود خادمية)، وclient_at وقت
// العميل ISO لو بعتُه (فاضي لو ما بعتش)، وcreated_at وقت الخادم.
export const assistantFeedback = sqliteTable("assistant_feedback", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  sources: text("sources").notNull().default("[]"),
  clientAt: text("client_at").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// تحكم الإدارة في مصادر المساعد الخارجية المعتمدة الـ١٣ (قائمتها في
// assistant-sources.ts ومرآتها في actions.ts، ودار الإفتاء مش فيها
// أصلًا): صف لكل مصدر اتغيّرت حالته بس — غياب الصف يعني شغال
// (الافتراضي الكل شغال)، وenabled = 0 يعني مقفل: ما بيتبحثش ولا
// بيظهر رابطًا مرجعيًا في ردود المساعد لحد ما الإدارة تشغّله تاني.
export const assistantSourceSettings = sqliteTable("assistant_source_settings", {
  sourceId: text("source_id").primaryKey(),
  enabled: integer("enabled").notNull().default(1), // 1 شغال، 0 مقفل من الإدارة
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
