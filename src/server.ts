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
// الدائمة، الافتراضي ‎./data‎ محليًا و‎/var/data‎ في Docker/Render).
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { Actions } from "./actions";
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
