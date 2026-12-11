// lib/storage.js - Storage management, clean migrations, and excludedGroups API (Phase 6)
// Fully compatible with both Browser (Chrome Extension MV3) and Node.js

import { cleanGroupName, isPollutedName, isBetterGroupName, repairPollutedGroupNames } from './group-names.js';
export { cleanGroupName, isPollutedName, isBetterGroupName, repairPollutedGroupNames };
import { getDefaultSettings, mergeWithDefaults } from './settings-schema.js';

// In-memory fallback for Node.js / non-extension test environments
const memoryStore = {};
const mockChromeStorage = {
  local: {
    async get(keys) {
      if (!keys) return { ...memoryStore };
      const res = {};
      const keyList = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(keys));
      for (const k of keyList) {
        if (k in memoryStore) {
          res[k] = JSON.parse(JSON.stringify(memoryStore[k]));
        }
      }
      return res;
    },
    async set(items) {
      for (const k of Object.keys(items)) {
        memoryStore[k] = JSON.parse(JSON.stringify(items[k]));
      }
    },
    async remove(keys) {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const k of keyList) {
        delete memoryStore[k];
      }
    },
    async clear() {
      for (const k of Object.keys(memoryStore)) {
        delete memoryStore[k];
      }
    }
  }
};

export const storageArea = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local)
  ? chrome.storage.local
  : mockChromeStorage.local;

// ==========================================
// DEFAULT STATES (Phase 6)
// ==========================================

export const DEFAULT_SETTINGS = getDefaultSettings();

export const DEFAULT_FETCH_STATE = {
  isFetching: false,
  tabId: null,
  count: 0,
  error: null,
  lastFetchedAt: null
};

export const DEFAULT_POST_STATE = {
  isPosting: false,
  stage: null,             // "opening_tab" | "preparing_composer" | "filled" | "error"
  groupUrl: null,
  groupName: null,
  error: null,
  lastPostAt: null
};

export const DEFAULT_RUN_STATE = {
  status: "idle",          // "idle" | "running" | "paused" | "stopped" | "finished"
  pauseReason: null,       // null | "BLOCK_SUSPECTED" | "USER_PAUSE"
  mode: "auto",            // "auto" | "semi" | "dry"
  startedAt: null,
  text: "",
  items: [],               // [{ id, name, url, status, error, ts, resolvedText }]
  processed: 0,
  currentIndex: 0,
  lastWaitSec: null,       // previous wait in seconds for cumulative formula
  waiting: null,           // { type: "delay", until: number, plannedSec: number, startTs: number }
  nextRunAt: null,
  currentStage: "جاهز",
  scheduleToken: null,
  tabId: null,
  anchorTabId: null,
  windowId: null,
  lastProgressAt: null
};

// ==========================================
// STRING & SAFETY UTILITIES (Phases 1-4)
// ==========================================

/**
 * Clean Markdown without placeholders:
 * Splits text into URL and non-URL parts, strips markdown only on non-URL parts,
 * preserves leading '* ' bullets, Arabic text, and emojis.
 */
export function cleanPostText(rawText, stripMarkdown = true) {
  if (!rawText) return "";
  let text = String(rawText).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!stripMarkdown) return text;

  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = text.split(urlRegex);

  for (let i = 0; i < parts.length; i++) {
    if (urlRegex.test(parts[i])) {
      urlRegex.lastIndex = 0;
      continue;
    }

    let segment = parts[i];
    segment = segment.replace(/\*\*(.*?)\*\*/g, '$1');
    segment = segment.replace(/__(.*?)__/g, '$1');

    const lines = segment.split('\n');
    const processedLines = lines.map((line) => {
      let bullet = '';
      let content = line;
      if (/^\s*\*\s+/.test(line)) {
        const match = line.match(/^(\s*\*\s+)(.*)$/);
        bullet = match[1];
        content = match[2];
      }
      content = content.replace(/(?<!\*)\*([^\*\n]+)\*(?!\*)/g, '$1');
      content = content.replace(/(?<!_)_([^_\n]+)_(?!_)/g, '$1');
      return bullet + content;
    });
    parts[i] = processedLines.join('\n');
  }

  const result = parts.join('');
  if (/FBGP.*URL\d*/i.test(result)) {
    throw new Error("TEXT_CORRUPTED: Placeholder detected in cleaned text");
  }

  return result;
}

/**
 * Resolves Spintax syntax {A|B|C} supporting up to 2 nested levels.
 * Skips URLs completely.
 */
export function resolveSpintax(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';

  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = rawText.split(urlRegex);

  for (let p = 0; p < parts.length; p++) {
    if (urlRegex.test(parts[p])) {
      urlRegex.lastIndex = 0;
      continue;
    }

    let segment = parts[p];
    const innermostRegex = /\{([^{}]+)\}/g;
    let iterations = 0;
    while (innermostRegex.test(segment) && iterations < 5) {
      segment = segment.replace(innermostRegex, (_, choices) => {
        const options = choices.split('|');
        return options[Math.floor(Math.random() * options.length)];
      });
      iterations++;
    }

    parts[p] = segment;
  }

  return parts.join('');
}

// ==========================================
// MIGRATION & STORAGE INITIALIZATION
// ==========================================

/**
 * Safe migration helper for individual group objects.
 */
export function migrateGroup(g) {
  if (!g || typeof g !== 'object') {
    return {
      id: String(Date.now()),
      name: "مجموعة غير معروفة",
      url: "",
      selected: true,
      listIds: [],
      override: { blacklist: false, delayMultiplier: 1, customTemplateId: null, note: "" },
      lastPostedAt: null,
      totalPosts: 0,
      unpostable: false,
      unpostableReason: null,
      needsNameFix: false
    };
  }

  const id = String(g.id || g.url || Date.now());
  const rawName = String(g.name || "مجموعة بدون اسم");
  const cleanedName = cleanGroupName(rawName);
  const isPolluted = isPollutedName(cleanedName);
  const finalName = isPolluted ? `جروب ${id}` : cleanedName;
  const needsNameFix = isPolluted || !!g.needsNameFix;

  return {
    id,
    name: finalName,
    url: String(g.url || ""),
    selected: g.selected !== false,
    listIds: Array.isArray(g.listIds) ? g.listIds : [],
    override: Object.assign({
      blacklist: false,
      delayMultiplier: 1,
      customTemplateId: null,
      note: ""
    }, g.override || {}),
    lastPostedAt: g.lastPostedAt ? Number(g.lastPostedAt) : null,
    totalPosts: Number(g.totalPosts) || 0,
    unpostable: !!g.unpostable,
    unpostableReason: g.unpostableReason || null,
    needsNameFix
  };
}

/**
 * Initializes default storage items on installation/startup and performs Phase 6 simplification migration:
 * - Deletes all removed keys (scheduler, jobs, jobQueue, profiles, dailyLimit, breaks, activeHours, human waits).
 * - Moves groups with pending_approval in lastRunResults/run.items to excludedGroups ("بتحتاج موافقة الأدمن").
 * - Preserves untouched: groups (and lists), posts library, images, drafts, logs, current/last run results, content settings.
 */
export async function initStorage() {
  const keys = [
    'settings',
    'lists',
    'groups',
    'posts',
    'images',
    'logs',
    'fetchState',
    'postState',
    'draft',
    'run',
    'history',
    'runHistory',
    'excludedGroups',
    'lastRunResults'
  ];

  const data = await storageArea.get(null); // Read everything to safely clean obsolete keys
  const updates = {};

  // 1. Delete removed keys from chrome.storage.local (Part A.1 - A.7)
  const REMOVED_KEYS = [
    'jobs',
    'jobQueue',
    'scheduledRuns',
    'activeJob',
    'profiles',
    'selectedProfileId',
    'dailyLimit',
    'hourlyCap',
    'breaks',
    'breakEnabled',
    'breakEvery',
    'breakMin',
    'breakMax',
    'maxPerHour',
    'maxPerRun',
    'perGroupCooldownDays',
    'activeHours',
    'activeDays',
    'activeHoursEnabled',
    'activeFrom',
    'activeTo',
    'delayMode',
    'maxDelaySec',
    'jitterSec',
    'delayMin',
    'delayMax',
    'customList',
    'pageReadWait',
    'scrollEnabled',
    'scrollCount',
    'scrollDistance',
    'scrollPause',
    'beforeComposerClick',
    'afterDialogOpen',
    'afterFillWait',
    'linkPreviewWait',
    'imageUploadExtraWait',
    'beforePostClick',
    'afterPostStay',
    'speedFactor',
    'stepTimeouts',
    'consecutiveFailureLimit',
    'pauseOnUnexpectedDialog',
    'notifyOnStart',
    'notifyOnFinish',
    'notifyOnPause',
    'notifyOnSchedule',
    'keepComputerAwake'
  ];

  await storageArea.remove(REMOVED_KEYS);

  // Also clear any stale concurrency locks left over from a previous run
  await storageArea.remove(['fbgp_posting_lock', 'fbgp_queue_lock']);

  // 2. Settings - Validate and retain ONLY the supported Phase 6.2 keys
  const mergedSettings = mergeWithDefaults(data.settings || {});
  if (!data.migrationV62Done) {
    // One-time migration on update: fast close after posting + fixed delay by default + attach all images
    mergedSettings.verifyPosts = false;
    mergedSettings.cumulativeDelayEnabled = false;
    if (mergedSettings.imageMode !== 'skip') {
      mergedSettings.imageMode = 'all';
    }
    updates.migrationV62Done = true;
  }
  updates.settings = mergedSettings;

  // 3. Lists
  updates.lists = Array.isArray(data.lists) ? data.lists : [];

  // 4. Excluded Groups & Migration of pending_approval groups (Part C.5)
  let excludedGroups = Array.isArray(data.excludedGroups) ? data.excludedGroups : [];
  let rawGroups = Array.isArray(data.groups) ? data.groups.map(migrateGroup) : [];

  // Check last-run results or run.items for pending_approval
  const lastResults = Array.isArray(data.lastRunResults)
    ? data.lastRunResults
    : (data.run && Array.isArray(data.run.items) ? data.run.items : []);

  for (const item of lastResults) {
    const targetId = item?.id || item?.groupId;
    if (item && item.status === "pending_approval" && targetId) {
      const matchIndex = rawGroups.findIndex((g) => g.id === targetId);
      let grpName = item.name || "مجموعة";
      let grpUrl = item.url || "";
      if (matchIndex !== -1) {
        const grp = rawGroups[matchIndex];
        grpName = grp.name || grpName;
        grpUrl = grp.url || grpUrl;
        rawGroups.splice(matchIndex, 1);
      }
      if (!excludedGroups.some((e) => e.id === targetId)) {
        excludedGroups.push({
          id: targetId,
          name: grpName,
          url: grpUrl,
          reason: "بتحتاج موافقة الأدمن",
          ts: Date.now()
        });
      }
    }
  }

  // Ensure groups does not contain any ID that is already in excludedGroups (Part C.2)
  const excludedIdSet = new Set(excludedGroups.map((e) => e.id));
  updates.groups = rawGroups.filter((g) => !excludedIdSet.has(g.id));
  updates.excludedGroups = excludedGroups;

  // 5. Posts & Draft mapping
  const draftText = typeof data.draft === 'string' ? data.draft : '';
  let posts = Array.isArray(data.posts) ? data.posts : [];
  let draftPostIndex = posts.findIndex((p) => p.title === "مسودة" || p.id === "draft_post");

  if (draftPostIndex === -1) {
    const now = Date.now();
    posts.unshift({
      id: "draft_post",
      title: "مسودة",
      text: draftText,
      imageIds: [],
      createdAt: now,
      updatedAt: now
    });
    updates.posts = posts;
  } else {
    if (draftText && !posts[draftPostIndex].text) {
      posts[draftPostIndex].text = draftText;
      updates.posts = posts;
    }
  }
  updates.draft = draftText;

  // 6. Images
  updates.images = Array.isArray(data.images) ? data.images : [];

  // 7. RunHistory
  updates.runHistory = Array.isArray(data.runHistory) ? data.runHistory : [];

  // 8. Logs
  const rawLogs = Array.isArray(data.logs) ? data.logs : [];
  updates.logs = rawLogs.slice(-1000);

  // 9. History (per-group last posted stats)
  const rawHistory = Array.isArray(data.history) ? data.history : [];
  updates.history = rawHistory.map((h) => ({
    groupId: String(h.groupId || ''),
    ts: Number(h.ts) || Date.now(),
    ok: !!h.ok,
    status: h.status || (h.ok ? 'posted' : 'failed'),
    templateId: h.templateId || null
  })).slice(-2000);

  // 10. State machines (reset transient in-progress flags on startup/reload)
  updates.fetchState = Object.assign({}, DEFAULT_FETCH_STATE, data.fetchState || {}, { isFetching: false, tabId: null });
  updates.postState = Object.assign({}, DEFAULT_POST_STATE, data.postState || {}, { isPosting: false });
  const initialRun = Object.assign({}, DEFAULT_RUN_STATE, data.run || {});
  if (initialRun.status === 'running') {
    initialRun.status = 'idle';
  }
  updates.run = initialRun;

  await storageArea.set(updates);
  return updates;
}

// ==========================================
// SETTINGS HELPERS
// ==========================================

export async function getSettings() {
  const result = await storageArea.get(['settings']);
  return mergeWithDefaults(result.settings || {});
}

export async function saveSettings(newSettings) {
  const validated = mergeWithDefaults(newSettings);
  await storageArea.set({ settings: validated });
  return validated;
}

// ==========================================
// EXCLUDED GROUPS API (Part C)
// ==========================================

export async function getExcludedGroups() {
  const result = await storageArea.get(['excludedGroups']);
  return Array.isArray(result.excludedGroups) ? result.excludedGroups : [];
}

export async function saveExcludedGroups(excludedGroups) {
  const valid = Array.isArray(excludedGroups) ? excludedGroups : [];
  await storageArea.set({ excludedGroups: valid });
  return valid;
}

/**
 * Excludes a group by deleting it from stored groups and list memberships,
 * and saving it in excludedGroups with an Arabic reason label.
 * 
 * @param {string} groupId 
 * @param {string} reason e.g. "بتحتاج موافقة الأدمن", "النشر للأدمن فقط", "مش عضو"
 * @param {string} groupName 
 * @param {string} groupUrl 
 */
export async function excludeGroup(groupId, reason, groupName = "", groupUrl = "") {
  const data = await storageArea.get(['groups', 'lists', 'excludedGroups']);
  let groups = Array.isArray(data.groups) ? data.groups : [];
  let lists = Array.isArray(data.lists) ? data.lists : [];
  let excludedGroups = Array.isArray(data.excludedGroups) ? data.excludedGroups : [];

  const found = groups.find((g) => g.id === groupId);
  const name = groupName || found?.name || "مجموعة";
  const url = groupUrl || found?.url || "";

  // 1. Remove from groups
  groups = groups.filter((g) => g.id !== groupId);

  // 2. Remove from lists
  lists = lists.map((l) => {
    if (Array.isArray(l.groupIds)) {
      l.groupIds = l.groupIds.filter((id) => id !== groupId);
    }
    return l;
  });

  // 3. Add to excludedGroups (avoid duplicate)
  excludedGroups = excludedGroups.filter((eg) => eg.id !== groupId);
  excludedGroups.push({
    id: groupId,
    name,
    url,
    reason,
    ts: Date.now()
  });

  await storageArea.set({ groups, lists, excludedGroups });
  await addLog("warn", `[استبعاد] ${name}: ${reason}`);
  return { groups, excludedGroups };
}

/**
 * Restores a single excluded group back to the active groups list.
 * 
 * @param {string} groupId 
 */
export async function restoreExcludedGroup(groupId) {
  const data = await storageArea.get(['groups', 'excludedGroups']);
  let groups = Array.isArray(data.groups) ? data.groups : [];
  let excludedGroups = Array.isArray(data.excludedGroups) ? data.excludedGroups : [];

  const item = excludedGroups.find((eg) => eg.id === groupId);
  if (!item) return { groups, excludedGroups };

  excludedGroups = excludedGroups.filter((eg) => eg.id !== groupId);
  if (!groups.some((g) => g.id === groupId)) {
    groups.push(migrateGroup({
      id: item.id,
      name: item.name,
      url: item.url,
      selected: false,
      listIds: [],
      totalPosts: 0
    }));
  }

  await storageArea.set({ groups, excludedGroups });
  await addLog("info", `[استعادة] تم استعادة المجموعة: ${item.name}`);
  return { groups, excludedGroups };
}

/**
 * Restores all excluded groups back to the active groups list.
 */
export async function restoreAllExcludedGroups() {
  const data = await storageArea.get(['groups', 'excludedGroups']);
  let groups = Array.isArray(data.groups) ? data.groups : [];
  let excludedGroups = Array.isArray(data.excludedGroups) ? data.excludedGroups : [];

  const count = excludedGroups.length;
  for (const item of excludedGroups) {
    if (!groups.some((g) => g.id === item.id)) {
      groups.push(migrateGroup({
        id: item.id,
        name: item.name,
        url: item.url,
        selected: false,
        listIds: [],
        totalPosts: 0
      }));
    }
  }

  excludedGroups = [];
  await storageArea.set({ groups, excludedGroups });
  await addLog("info", `[استعادة] تم استعادة جميع المجموعات المستبعدة (${count})`);
  return { groups, excludedGroups };
}

// ==========================================
// LISTS HELPERS
// ==========================================

export async function getLists() {
  const result = await storageArea.get(['lists']);
  return Array.isArray(result.lists) ? result.lists : [];
}

export async function saveLists(lists) {
  const valid = Array.isArray(lists) ? lists : [];
  await storageArea.set({ lists: valid });
  return valid;
}

export async function createList(name) {
  const lists = await getLists();
  const newList = {
    id: "list_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
    name: String(name || "قائمة جديدة").trim(),
    groupIds: [],
    createdAt: Date.now()
  };
  lists.push(newList);
  await saveLists(lists);
  return newList;
}

export async function renameList(id, newName) {
  const lists = await getLists();
  const list = lists.find((l) => l.id === id);
  if (list) {
    list.name = String(newName || "").trim();
    await saveLists(lists);
  }
  return list;
}

export async function deleteList(id) {
  let lists = await getLists();
  lists = lists.filter((l) => l.id !== id);
  await saveLists(lists);

  const groups = await getGroups();
  let modified = false;
  for (const g of groups) {
    if (Array.isArray(g.listIds) && g.listIds.includes(id)) {
      g.listIds = g.listIds.filter((lid) => lid !== id);
      modified = true;
    }
  }
  if (modified) {
    await saveGroups(groups);
  }
  return true;
}

// ==========================================
// GROUPS HELPERS
// ==========================================

export async function getGroups() {
  const result = await storageArea.get(['groups', 'excludedGroups']);
  const raw = Array.isArray(result.groups) ? result.groups : [];
  const excludedIds = new Set(Array.isArray(result.excludedGroups) ? result.excludedGroups.map((e) => e.id) : []);
  return raw.filter((g) => !excludedIds.has(g.id));
}

export async function saveGroups(groups) {
  const valid = Array.isArray(groups) ? groups.map(migrateGroup) : [];
  await storageArea.set({ groups: valid });
  return valid;
}

export async function repairExistingGroupNames() {
  const groups = await getGroups();
  const { repaired, count } = repairPollutedGroupNames(groups);
  if (count > 0) {
    await saveGroups(repaired);
    await addLog("info", `[إصلاح الأسماء] تم إصلاح ${count} أسماء مجموعات مشوهة بنجاح.`);
  }
  return count;
}

export async function clearGroups() {
  await storageArea.set({ groups: [] });
}

export async function updateGroup(groupId, updates) {
  const groups = await getGroups();
  const group = groups.find((g) => g.id === groupId);
  if (group) {
    Object.assign(group, updates);
    await saveGroups(groups);
  }
  return group;
}

export async function updateGroupOverride(groupId, overrideUpdates) {
  const groups = await getGroups();
  const group = groups.find((g) => g.id === groupId);
  if (group) {
    group.override = Object.assign(group.override || {}, overrideUpdates);
    await saveGroups(groups);
  }
  return group;
}

export async function recordGroupPosted(groupId, ok = true) {
  const groups = await getGroups();
  const group = groups.find((g) => g.id === groupId);
  if (group) {
    group.lastPostedAt = Date.now();
    if (ok) {
      group.totalPosts = (group.totalPosts || 0) + 1;
    }
    await saveGroups(groups);
  }
  return group;
}

// ==========================================
// POSTS LIBRARY HELPERS
// ==========================================

export async function getPosts() {
  const result = await storageArea.get(['posts']);
  let posts = Array.isArray(result.posts) ? result.posts : [];
  if (posts.length === 0) {
    const draft = await getDraft();
    const now = Date.now();
    const initialPost = {
      id: "draft_post",
      title: "مسودة",
      text: draft,
      imageIds: [],
      createdAt: now,
      updatedAt: now
    };
    posts = [initialPost];
    await savePosts(posts);
  }
  return posts;
}

export async function savePosts(posts) {
  const valid = Array.isArray(posts) ? posts : [];
  await storageArea.set({ posts: valid });

  const draftPost = valid.find((p) => p.title === "مسودة" || p.id === "draft_post");
  if (draftPost && draftPost.text !== undefined) {
    await saveDraft(draftPost.text);
  }
  return valid;
}

export async function getPostById(id) {
  const posts = await getPosts();
  return posts.find((p) => p.id === id) || null;
}

export async function createPost({ title, text, imageIds = [] }) {
  const posts = await getPosts();
  const now = Date.now();
  const newPost = {
    id: "post_" + now + "_" + Math.random().toString(36).slice(2, 6),
    title: String(title || "منشور جديد").trim(),
    text: String(text || ""),
    imageIds: Array.isArray(imageIds) ? imageIds : [],
    createdAt: now,
    updatedAt: now
  };
  posts.push(newPost);
  await savePosts(posts);
  return newPost;
}

export async function updatePost(id, updates) {
  const posts = await getPosts();
  const post = posts.find((p) => p.id === id);
  if (post) {
    Object.assign(post, updates, { updatedAt: Date.now() });
    await savePosts(posts);
  }
  return post;
}

export async function deletePost(id) {
  let posts = await getPosts();
  const post = posts.find((p) => p.id === id);
  if (post && post.id === "draft_post") {
    post.text = "";
    post.imageIds = [];
    post.updatedAt = Date.now();
    await savePosts(posts);
    await saveDraft("");
    return false;
  }
  posts = posts.filter((p) => p.id !== id);
  await savePosts(posts);
  return true;
}

// ==========================================
// DRAFT HELPERS
// ==========================================

export async function getDraft() {
  const result = await storageArea.get(['draft']);
  return typeof result.draft === 'string' ? result.draft : '';
}

export async function saveDraft(draft) {
  const text = typeof draft === 'string' ? draft : '';
  await storageArea.set({ draft: text });

  const result = await storageArea.get(['posts']);
  const posts = Array.isArray(result.posts) ? result.posts : [];
  const draftPost = posts.find((p) => p.title === "مسودة" || p.id === "draft_post");
  if (draftPost) {
    draftPost.text = text;
    draftPost.updatedAt = Date.now();
    await storageArea.set({ posts });
  }
}

// ==========================================
// RUN HISTORY HELPERS
// ==========================================

export async function getRunHistory() {
  const result = await storageArea.get(['runHistory']);
  return Array.isArray(result.runHistory) ? result.runHistory : [];
}

export async function saveRunHistory(runHistory) {
  const valid = Array.isArray(runHistory) ? runHistory : [];
  const capped = valid.slice(-100);
  await storageArea.set({ runHistory: capped });
  return capped;
}

export async function addRunHistoryEntry(entry) {
  const history = await getRunHistory();
  const newEntry = {
    id: "run_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
    mode: entry.mode || "auto",
    startedAt: entry.startedAt || Date.now(),
    endedAt: entry.endedAt || Date.now(),
    postedCount: Number(entry.postedCount) || 0,
    pendingCount: Number(entry.pendingCount) || 0,
    failedCount: Number(entry.failedCount) || 0,
    skippedCount: Number(entry.skippedCount) || 0,
    items: Array.isArray(entry.items) ? entry.items : []
  };
  history.push(newEntry);
  return saveRunHistory(history);
}

export async function clearRunHistory() {
  await storageArea.set({ runHistory: [] });
}

// ==========================================
// LOGS HELPERS
// ==========================================

export async function addLog(type, message, details = null) {
  const result = await storageArea.get(['logs']);
  const logs = Array.isArray(result.logs) ? result.logs : [];

  let formattedDetails = null;
  if (details) {
    if (typeof details === 'string') {
      formattedDetails = details;
    } else {
      try {
        formattedDetails = JSON.stringify(details, null, 2);
      } catch (_) {
        formattedDetails = String(details);
      }
    }
  }

  logs.push({
    time: Date.now(),
    ts: Date.now(),
    type: type || 'info', // "info" | "warn" | "error" | "success"
    message: String(message || ''),
    details: formattedDetails
  });

  const capped = logs.slice(-1000);
  await storageArea.set({ logs: capped });
}

export async function getLogs() {
  const result = await storageArea.get(['logs']);
  return Array.isArray(result.logs) ? result.logs : [];
}

export async function clearLogs() {
  await storageArea.set({ logs: [] });
}

export async function exportLogsJSON() {
  const logs = await getLogs();
  return JSON.stringify(logs, null, 2);
}

export async function exportLogsCSV() {
  const logs = await getLogs();
  const header = "Time,ISO Date,Type,Message,Details\n";
  const rows = logs.map((l) => {
    const iso = new Date(l.time).toISOString();
    const msg = `"${(l.message || '').replace(/"/g, '""')}"`;
    const det = `"${(l.details || '').replace(/"/g, '""')}"`;
    return `${l.time},${iso},${l.type},${msg},${det}`;
  });
  return header + rows.join("\n");
}

// ==========================================
// HISTORY HELPERS (Per-Group Stats)
// ==========================================

export async function getHistory() {
  const result = await storageArea.get(['history']);
  return Array.isArray(result.history) ? result.history : [];
}

export async function addHistory(groupId, ok, status = null, templateId = null) {
  const history = await getHistory();
  history.push({
    groupId: String(groupId),
    ts: Date.now(),
    ok: !!ok,
    status: status || (ok ? 'posted' : 'failed'),
    templateId: templateId || null
  });
  const capped = history.slice(-2000);
  await storageArea.set({ history: capped });
  await recordGroupPosted(groupId, ok);
  return capped;
}

export async function clearHistory() {
  await storageArea.set({ history: [] });
}

// ==========================================
// STATE MACHINES & ENGINE STATES
// ==========================================

export async function getFetchState() {
  const result = await storageArea.get(['fetchState']);
  return Object.assign({}, DEFAULT_FETCH_STATE, result.fetchState || {});
}

export async function saveFetchState(state) {
  const updated = Object.assign({}, DEFAULT_FETCH_STATE, state || {});
  await storageArea.set({ fetchState: updated });
  return updated;
}

export async function getPostState() {
  const result = await storageArea.get(['postState']);
  return Object.assign({}, DEFAULT_POST_STATE, result.postState || {});
}

export async function savePostState(state) {
  const updated = Object.assign({}, DEFAULT_POST_STATE, state || {});
  await storageArea.set({ postState: updated });
  return updated;
}

export async function getRunState() {
  const result = await storageArea.get(['run']);
  return Object.assign({}, DEFAULT_RUN_STATE, result.run || {});
}

export async function saveRunState(state) {
  const updated = Object.assign({}, DEFAULT_RUN_STATE, state || {});
  await storageArea.set({ run: updated });
  return updated;
}

export async function resetRunState() {
  const updated = { ...DEFAULT_RUN_STATE };
  await storageArea.set({ run: updated });
  return updated;
}

// ==========================================
// IMAGES HELPERS
// ==========================================

export async function getImages() {
  const result = await storageArea.get(['images']);
  return Array.isArray(result.images) ? result.images : [];
}

export async function saveImages(images) {
  const valid = Array.isArray(images) ? images : [];
  await storageArea.set({ images: valid });
  return valid;
}

export async function addImage({ dataUrl, name, size }) {
  const images = await getImages();
  if (images.length >= 5) {
    throw new Error("MAX_IMAGES_REACHED: يمكنك إرفاق 5 صور كحد أقصى.");
  }
  const newImg = {
    id: "img_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
    dataUrl,
    name: name || "image.png",
    size: size || 0,
    createdAt: Date.now()
  };
  images.push(newImg);
  await saveImages(images);
  return newImg;
}

export async function removeImage(id) {
  let images = await getImages();
  images = images.filter((img) => img.id !== id);
  await saveImages(images);
  return images;
}

export async function clearImages() {
  await storageArea.set({ images: [] });
}
