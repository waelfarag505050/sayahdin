// بديل محلي صغير عن ‎@hatch/space-sdk‎ لتشغيل خادم «سيهدين» مستقلًا خارج Muse.
// بيوفّر بالظبط اللي ‎actions.ts‎ بيستورده من الحزمة الأصلية: ‎defineAction‎ و‎z‎
// وأنواع ‎ActionsModule‎ و‎Ctx‎ — بنفس شكل العقد (‎__brand‎ + ‎request‎/‎response‎/
// ‎handler‎) عشان كود الأفعال نفسه يشتغل من غير أي تعديل في منطقه.
import { z } from "zod";

export { z };

export const ACTION_BRAND = "@hatch/space-sdk/action/v1";

export interface ActionDef {
  __brand: typeof ACTION_BRAND;
  description?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  request: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  response: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (ctx: Ctx, args: any) => Promise<any>;
}

export type ActionsModule = Record<string, ActionDef>;

export function defineAction(spec: {
  description?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  request: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  response: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (ctx: Ctx, args: any) => Promise<any>;
}): ActionDef {
  return {
    __brand: ACTION_BRAND,
    ...(spec.description !== undefined ? { description: spec.description } : {}),
    request: spec.request,
    response: spec.response,
    handler: spec.handler,
  };
}

// واجهة سياق التشغيل اللي الأفعال بتستخدمها فعليًا في المشروع ده:
// قاعدة بيانات Drizzle، ومخزن ملفات (blobs)، و‎invalidateQueries‎ (لا-op هنا
// لأن مفيش مضيف خارجي يبعت إشارات إبطال — العميل بيحدّث بياناته بنفسه).
export interface Ctx {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: <T = any>() => any;
  blobs: {
    put(
      key: string,
      bytes: Uint8Array,
      opts?: { contentType?: string },
    ): Promise<void>;
    getUrl(key: string): Promise<string>;
    head(
      key: string,
    ): Promise<{ contentType: string; size: number } | null>;
    delete(key: string): Promise<void>;
  };
  invalidateQueries: () => void;
}
