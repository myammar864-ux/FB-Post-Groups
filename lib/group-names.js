// lib/group-names.js - Group name cleaning, validation, and repair rules (Phase 5.1)

/**
 * Invisible Unicode direction marks and control characters to strip
 * U+200E (LRM), U+200F (RLM), U+202A-U+202E (Embedding/Override), U+2066-U+2069 (Isolates)
 */
const INVISIBLE_DIRECTION_REGEX = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/**
 * Phrases that indicate notification text, welcome messages, or Facebook boilerplate
 */
const POLLUTED_NAME_PATTERNS = [
  'يمكنك الآن النشر',
  'You can now post',
  'غير مقروءة',
  'Unread',
  'Welcome to',
  'مرحبًا بك في',
  'مرحبا بك في',
  'انضم إلى المجموعة',
  'Joined group',
  'طلب الانضمام',
  'pending member'
];

/**
 * Time suffixes commonly appended to Facebook notifications (e.g., "٢ د", "5m", "1h", "٣ س")
 */
const TIME_SUFFIX_REGEX = /[\s\.\,\·\•\-]+[\d٠-٩]+[ ]*([دسmh]|دقيقة|دقائق|ساعة|ساعات|يوم|أيام|mins?|hours?|days?)\s*$/i;

/**
 * Generic words that shouldn't be preferred over specific group names
 */
const GENERIC_GROUP_WORDS = new Set([
  'view', 'visit', 'group', 'view group', 'visit group', 'join', 'joined',
  'عرض', 'زيارة', 'مجموعة', 'عرض المجموعة', 'زيارة المجموعة', 'انضمام', 'تم الانضمام'
]);

/**
 * Cleans a raw group name string:
 * - Strips invisible Unicode direction marks
 * - Takes only the first non-empty line
 * - Normalizes whitespace
 * - Strips leading unread count badges like "(2) " or "· "
 * - Strips trailing " | Facebook" or " - Facebook"
 * - Limits max length to 120 chars
 */
export function cleanGroupName(rawName) {
  if (!rawName || typeof rawName !== 'string') return '';

  // 1. Strip invisible Unicode marks
  let clean = rawName.replace(INVISIBLE_DIRECTION_REGEX, '');

  // 2. Take only the first non-empty line
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 0) {
    clean = lines[0];
  } else {
    clean = clean.trim();
  }

  // 3. Remove leading unread counter, e.g. "(3) Group Name" or "· Group Name"
  clean = clean.replace(/^\s*\(\d+\)\s*/, '');
  clean = clean.replace(/^[\·\•\-\*]\s*/, '');

  // 4. Remove trailing " | Facebook" or " - Facebook"
  clean = clean.replace(/\s*[\-\|\·\•]\s*Facebook\s*$/i, '');

  // 5. Normalize whitespace
  clean = clean.replace(/\s+/g, ' ').trim();

  // 6. Hard limit of 120 chars
  if (clean.length > 120) {
    clean = clean.slice(0, 120).trim();
  }

  return clean;
}

/**
 * Checks if a group name matches notification, boilerplate, or corrupted patterns
 */
export function isPollutedName(name) {
  if (!name || typeof name !== 'string') return true;

  const trimmed = name.trim();
  if (trimmed.length < 2) return true;
  if (trimmed.length > 120) return true;

  const lower = trimmed.toLowerCase();

  // Check notification / boilerplate keywords
  for (const phrase of POLLUTED_NAME_PATTERNS) {
    if (trimmed.includes(phrase) || lower.includes(phrase.toLowerCase())) {
      return true;
    }
  }

  // Check if it ends with Facebook notification relative time suffix (e.g. "٢ د", "5m")
  if (TIME_SUFFIX_REGEX.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Determines whether candidateName should replace currentName
 * Rules:
 * - If currentName is polluted and candidateName is clean -> candidate wins!
 * - If candidateName is polluted -> reject candidate!
 * - If currentName is generic and candidate is not generic -> candidate wins!
 * - If candidate is generic and current is not generic -> reject!
 * - If both are clean, keep the candidate if it has reasonable non-empty length
 */
export function isBetterGroupName(currentName, candidateName) {
  const cleanCand = cleanGroupName(candidateName);
  if (!cleanCand) return false;

  const cleanCur = cleanGroupName(currentName);
  if (!cleanCur) return true;

  const curPolluted = isPollutedName(cleanCur);
  const candPolluted = isPollutedName(cleanCand);

  if (curPolluted && !candPolluted) return true;
  if (!curPolluted && candPolluted) return false;
  if (curPolluted && candPolluted) return cleanCand.length < cleanCur.length; // prefer shorter if both polluted

  // Neither is polluted: check generic words
  const curLower = cleanCur.toLowerCase();
  const candLower = cleanCand.toLowerCase();

  const curIsGeneric = GENERIC_GROUP_WORDS.has(curLower);
  const candIsGeneric = GENERIC_GROUP_WORDS.has(candLower);

  if (curIsGeneric && !candIsGeneric) return true;
  if (!curIsGeneric && candIsGeneric) return false;

  // If candidate is a sensible name and current is a placeholder "جروب <id>"
  if (cleanCur.startsWith('جروب ') && !cleanCand.startsWith('جروب ')) {
    return true;
  }

  return false;
}

/**
 * Repairs a list of groups by flagging and replacing polluted names with a clean placeholder
 */
export function repairPollutedGroupNames(groups) {
  if (!Array.isArray(groups)) return { groups: [], repairedCount: 0 };

  let repairedCount = 0;
  const repairedGroups = groups.map((g) => {
    const cleaned = cleanGroupName(g.name);
    if (isPollutedName(cleaned)) {
      repairedCount++;
      return {
        ...g,
        name: `جروب ${g.id}`,
        needsNameFix: true
      };
    }
    return {
      ...g,
      name: cleaned,
      needsNameFix: false
    };
  });

  return { groups: repairedGroups, repairedCount };
}
