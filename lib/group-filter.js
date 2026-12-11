// lib/group-filter.js - Pure functions for group filtering, Arabic normalization, and selection (Phase 4.1)

/**
 * Normalizes Arabic text by removing diacritics (tashkeel), tatweel,
 * unifying hamza and alif variants, taa marbouta, and yaa variants.
 * Also trims and collapses whitespace and converts to lower case.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeArabic(text) {
  if (!text) return "";
  return String(text)
    // Remove diacritics / tashkeel
    .replace(/[\u064B-\u065F\u0670]/g, "")
    // Remove tatweel (kashida)
    .replace(/\u0640/g, "")
    // Normalize alif variants
    .replace(/[أإآآ]/g, "ا")
    // Normalize taa marbouta -> haa
    .replace(/ة/g, "ه")
    // Normalize alif maqsoura / yaa variants
    .replace(/[ىي]/g, "ي")
    // Normalize waw with hamza
    .replace(/ؤ/g, "و")
    // Normalize yaa with hamza
    .replace(/ئ/g, "ي")
    // Collapse whitespace
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Parses a comma-separated or newline-separated string into a clean array of normalized keywords.
 *
 * @param {string|string[]} input
 * @returns {string[]}
 */
export function parseKeywords(input) {
  if (!input) return [];
  const rawList = Array.isArray(input)
    ? input
    : String(input).split(/[\n,،]+/).map((s) => s.trim()).filter(Boolean);

  return rawList
    .map((k) => normalizeArabic(k))
    .filter((k) => k.length > 0);
}

/**
 * Matches a single group against keyword criteria.
 *
 * @param {Object} group
 * @param {Object} opts
 * @param {string[]} opts.keywords - Positive keywords (already normalized or raw)
 * @param {string} opts.matchMode - "any" | "all"
 * @param {string[]} opts.excludeKeywords - Negative keywords (already normalized or raw)
 * @returns {boolean}
 */
export function isGroupMatch(group, { keywords = [], matchMode = "any", excludeKeywords = [] } = {}) {
  const normName = normalizeArabic(group.name || "");
  const normUrl = normalizeArabic(group.url || "");
  const combined = `${normName} ${normUrl}`;

  const normExcludes = Array.isArray(excludeKeywords) ? excludeKeywords.map(normalizeArabic).filter(Boolean) : [];
  for (const ex of normExcludes) {
    if (combined.includes(ex)) {
      return false;
    }
  }

  const normKeys = Array.isArray(keywords) ? keywords.map(normalizeArabic).filter(Boolean) : [];
  if (normKeys.length === 0) {
    return true; // No positive keyword filter means all non-excluded groups match
  }

  if (matchMode === "all") {
    return normKeys.every((k) => combined.includes(k));
  }

  // Default: "any"
  return normKeys.some((k) => combined.includes(k));
}

/**
 * Filters a list of groups according to positive and negative keyword options.
 *
 * @param {Array} groups
 * @param {Object} opts
 * @param {string|string[]} opts.keywords
 * @param {string} opts.matchMode - "any" | "all"
 * @param {string|string[]} opts.excludeKeywords
 * @returns {Array} Matched groups
 */
export function matchGroups(groups, opts = {}) {
  if (!Array.isArray(groups)) return [];
  const keywords = parseKeywords(opts.keywords);
  const excludeKeywords = parseKeywords(opts.excludeKeywords);
  const matchMode = opts.matchMode === "all" ? "all" : "any";

  return groups.filter((g) => isGroupMatch(g, { keywords, matchMode, excludeKeywords }));
}

/**
 * Selects N groups from a matched list according to the chosen count mode:
 * - "first_n" | "first": as listed
 * - "random_n" | "random": random sample of N
 * - "least_recent" | "oldest": least recently posted first according to history (never-posted first)
 *
 * @param {Array} matchedGroups
 * @param {Object} opts
 * @param {number} opts.count - Number to pick (if 0 or null, returns all)
 * @param {string} opts.countMode - "first_n" | "random_n" | "least_recent"
 * @param {Array} [history=[]] - History entries [{ groupId, ts, ok }]
 * @returns {Array} Selected groups subset
 */
export function pickCount(matchedGroups, { count = 0, countMode = "first_n" } = {}, history = []) {
  if (!Array.isArray(matchedGroups)) return [];
  const total = matchedGroups.length;
  const num = Number(count);

  if (!num || num <= 0 || num >= total) {
    return [...matchedGroups];
  }

  if (countMode === "random_n" || countMode === "random") {
    const copy = [...matchedGroups];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, num);
  }

  if (countMode === "least_recent" || countMode === "oldest") {
    // Build map of last posted timestamp per groupId
    const lastPostedMap = new Map();
    if (Array.isArray(history)) {
      for (const h of history) {
        if (h && h.groupId && h.ts) {
          const prev = lastPostedMap.get(h.groupId) || 0;
          if (h.ts > prev) lastPostedMap.set(h.groupId, h.ts);
        }
      }
    }

    const sorted = [...matchedGroups].sort((a, b) => {
      const tsA = a.lastPostedAt || lastPostedMap.get(a.id) || 0;
      const tsB = b.lastPostedAt || lastPostedMap.get(b.id) || 0;
      return tsA - tsB; // Ascending: 0 (never posted) comes first
    });

    return sorted.slice(0, num);
  }

  // Default: first N as listed
  return matchedGroups.slice(0, num);
}

/**
 * Sorts or shuffles groups array.
 * 
 * @param {Array} groups 
 * @param {string} mode "random" | "as_is"
 * @returns {Array}
 */
export function sortGroups(groups, mode = "random") {
  if (!Array.isArray(groups)) return [];
  if (mode === "random") {
    const copy = [...groups];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  return [...groups];
}

// Global browser fallback if needed
if (typeof window !== "undefined") {
  window.FBGPGroupFilter = {
    normalizeArabic,
    parseKeywords,
    isGroupMatch,
    matchGroups,
    pickCount
  };
}
