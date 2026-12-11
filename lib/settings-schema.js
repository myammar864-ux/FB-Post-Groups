// lib/settings-schema.js - Simplified Settings Schema (Phase 6)
// Only two timing controls + mode + content settings remain.
// All scheduler, limits, breaks, active hours, and human-like waits have been removed.

/**
 * Settings Schema definitions for Phase 6.2.
 * Total of 12 user-configurable settings keys.
 */
export const SETTINGS_SCHEMA = {
  // ==========================================
  // Timing Controls (Part B)
  // ==========================================
  baseDelaySec: {
    key: "baseDelaySec",
    type: "number",
    min: 1,
    default: 90,
    labelAr: "الانتظار بين كل بوست والتاني (بالثواني)",
    descAr: "الوقت الأساسي للانتظار بعد نشر المنشور (القيمة الافتراضية: 90 ثانية)."
  },

  cumulativeDelayEnabled: {
    key: "cumulativeDelayEnabled",
    type: "boolean",
    default: false,
    labelAr: "تفعيل الزيادة التراكمية للوقت بعد كل بوست",
    descAr: "عند التفعيل تضاف زيادة عشوائية بعد كل منشور، وعند الإغلاق يظل الانتظار ثابتاً على الوقت الأساسي فقط."
  },

  addMinSec: {
    key: "addMinSec",
    type: "number",
    min: 0,
    default: 1,
    step: 0.1,
    labelAr: "الزيادة العشوائية: الحد الأدنى (ثوانٍ)",
    descAr: "الحد الأدنى للزيادة التراكمية المضافة عشوائيًا بعد كل منشور (القيمة الافتراضية: 1 ثانية)."
  },

  addMaxSec: {
    key: "addMaxSec",
    type: "number",
    min: 0,
    default: 10,
    step: 0.1,
    labelAr: "الزيادة العشوائية: الحد الأقصى (ثوانٍ)",
    descAr: "الحد الأقصى للزيادة التراكمية المضافة عشوائيًا بعد كل منشور (القيمة الافتراضية: 10 ثوانٍ)."
  },

  // ==========================================
  // Run Mode
  // ==========================================
  mode: {
    key: "mode",
    type: "select",
    options: ["auto", "semi", "dry"],
    default: "auto",
    labelAr: "وضع النشر الافتراضي",
    descAr: "تلقائي كامل (auto) يضغط نشر بنفسه، أو نصف تلقائي (semi) يجهز المنشور لتضغط نشر يدوياً، أو تجريبي (dry).",
    optionsMeta: [
      { value: "auto", labelAr: "تلقائي بالكامل (Auto)" },
      { value: "semi", labelAr: "شبه تلقائي (تجهيز فقط - Semi)" },
      { value: "dry", labelAr: "تجريبي بدون نشر (Dry Run)" }
    ]
  },

  // ==========================================
  // Content & Media Settings
  // ==========================================
  stripMarkdown: {
    key: "stripMarkdown",
    type: "boolean",
    default: true,
    labelAr: "إزالة وسوم Markdown (عريض ومائل)",
    descAr: "تنظيف رموز النجوم (**) والشرطات السفلية مع الحفاظ التام على الروابط والأسطر والرموز التعبيرية."
  },

  imageMode: {
    key: "imageMode",
    type: "select",
    options: ["single", "all", "skip"],
    default: "all",
    labelAr: "طريقة إرفاق الصور",
    descAr: "تحديد كيفية التعامل مع الصور المرفقة في المنشور.",
    optionsMeta: [
      { value: "single", labelAr: "صورة واحدة فقط" },
      { value: "all", labelAr: "جميع الصور المرفقة" },
      { value: "skip", labelAr: "تخطي الصور والنشر نصيًا فقط" }
    ]
  },

  allowTextOnlyFallback: {
    key: "allowTextOnlyFallback",
    type: "boolean",
    default: true,
    labelAr: "النشر النصي البديل عند تعذر رفع الصورة",
    descAr: "إذا فشل رفع الصورة، يستمر في نشر النص بدلاً من إيقاف أو فشل المجموعة بالكامل."
  },

  spintaxEnabled: {
    key: "spintaxEnabled",
    type: "boolean",
    default: true,
    labelAr: "تفعيل تنويع الكلمات (Spintax)",
    descAr: "توليد نصوص مختلفة تلقائيًا باستخدام صيغة {أهلاً|مرحبًا|السلام عليكم} لتفادي تطابق المنشورات."
  },

  templateRotation: {
    key: "templateRotation",
    type: "select",
    options: ["none", "random", "round_robin"],
    default: "none",
    labelAr: "تدوير قوالب المنشورات من المكتبة",
    descAr: "طريقة اختيار المنشور إذا كان هناك عدة منشورات محددة للنشر.",
    optionsMeta: [
      { value: "none", labelAr: "بدون تدوير (أول منشور)" },
      { value: "random", labelAr: "اختيار عشوائي من المنشورات" },
      { value: "round_robin", labelAr: "بالتتابع الدوري (Round Robin)" }
    ]
  },

  shuffleOrder: {
    key: "shuffleOrder",
    type: "boolean",
    default: false,
    labelAr: "ترتيب عشوائي للمجموعات (Shuffle)",
    descAr: "خلط ترتيب المجموعات المحددة عشوائيًا عند بدء طابور النشر."
  },

  verifyPosts: {
    key: "verifyPosts",
    type: "boolean",
    default: false,
    labelAr: "التحقق من ظهور المنشور (Real Verification)",
    descAr: "فحص الخلاصة بعد النشر للتأكد من ظهور المنشور (تفعيله يُبقي تبويب المجموعة مفتوحاً حتى 25 ثانية إضافية)."
  }
};

/**
 * Returns clean default settings object containing all 12 keys.
 * 
 * @returns {object}
 */
export function getDefaultSettings() {
  const defaults = {};
  for (const [k, def] of Object.entries(SETTINGS_SCHEMA)) {
    defaults[k] = def.default;
  }
  return defaults;
}

/**
 * Merges raw settings with master defaults, retaining only supported Phase 6 keys.
 * 
 * @param {object} raw 
 * @returns {object}
 */
export function mergeWithDefaults(raw = {}) {
  const defaults = getDefaultSettings();
  const merged = { ...defaults };

  if (raw && typeof raw === "object") {
    for (const key of Object.keys(defaults)) {
      if (raw[key] !== undefined && raw[key] !== null) {
        merged[key] = raw[key];
      }
    }
  }

  return validateSettings(merged);
}

/**
 * Validates and clamps settings values according to Phase 6 rules.
 * Automatically swaps inverted addMinSec/addMaxSec ranges.
 * 
 * @param {object} settings 
 * @returns {object} Clean validated settings
 */
export function validateSettings(settings = {}) {
  const clean = { ...getDefaultSettings(), ...settings };

  // 1. baseDelaySec: number >= 1
  clean.baseDelaySec = Math.max(1, Math.round(Number(clean.baseDelaySec) || 90));

  // 2. addMinSec & addMaxSec: decimals allowed to 1 digit, addMinSec >= 0, addMinSec <= addMaxSec
  let min = Math.max(0, Math.round((Number(clean.addMinSec) || 0) * 10) / 10);
  let max = Math.max(0, Math.round((Number(clean.addMaxSec) || 0) * 10) / 10);

  if (min > max) {
    // Auto-swap inverted range
    const tmp = min;
    min = max;
    max = tmp;
  }

  clean.addMinSec = min;
  clean.addMaxSec = max;

  // 3. Mode
  if (!["auto", "semi", "dry"].includes(clean.mode)) {
    clean.mode = "auto";
  }

  // 4. Content & timing booleans & selects
  clean.cumulativeDelayEnabled = Boolean(clean.cumulativeDelayEnabled);
  clean.stripMarkdown = Boolean(clean.stripMarkdown);
  clean.allowTextOnlyFallback = Boolean(clean.allowTextOnlyFallback);
  clean.spintaxEnabled = Boolean(clean.spintaxEnabled);
  clean.shuffleOrder = Boolean(clean.shuffleOrder);
  clean.verifyPosts = Boolean(clean.verifyPosts);

  if (!["single", "all", "skip"].includes(clean.imageMode)) {
    clean.imageMode = "all";
  }

  if (!["none", "random", "round_robin"].includes(clean.templateRotation)) {
    clean.templateRotation = "none";
  }

  // Strip any removed legacy keys
  const validKeys = new Set(Object.keys(SETTINGS_SCHEMA));
  for (const k of Object.keys(clean)) {
    if (!validKeys.has(k)) {
      delete clean[k];
    }
  }

  return clean;
}
