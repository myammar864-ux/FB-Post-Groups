// background.js - Service worker for FB Group Poster (Phase 6: Simplified Architecture)

import {
  initStorage,
  getGroups,
  saveGroups,
  updateGroup,
  recordGroupPosted,
  addLog,
  getLogs,
  clearLogs,
  exportLogsCSV,
  exportLogsJSON,
  getFetchState,
  saveFetchState,
  getPostState,
  savePostState,
  getSettings,
  saveSettings,
  getRunState,
  saveRunState,
  resetRunState,
  DEFAULT_RUN_STATE,
  getHistory,
  addHistory,
  clearHistory,
  getImages,
  saveImages,
  getDraft,
  saveDraft,
  cleanPostText,
  resolveSpintax,
  getRunHistory,
  addRunHistoryEntry,
  getPosts,
  getPostById,
  getLists,
  getExcludedGroups,
  saveExcludedGroups,
  excludeGroup,
  restoreExcludedGroup,
  restoreAllExcludedGroups,
  cleanGroupName,
  isPollutedName,
  isBetterGroupName,
  repairPollutedGroupNames,
  repairExistingGroupNames,
  storageArea
} from './lib/storage.js';

import {
  sampleRandomUniform,
  calculateNextCumulativeWait,
  generateDelayPreview,
  calculateTotalEstimatedTime,
  formatDurationArabic,
  sleep
} from './lib/delays.js';

import {
  INTERNAL_WAITS,
  summarizeRunItems,
  isPostedStatus
} from './lib/constants.js';

import {
  getDefaultSettings,
  validateSettings,
  mergeWithDefaults,
  SETTINGS_SCHEMA
} from './lib/settings-schema.js';

import * as groupFilter from './lib/group-filter.js';

const DEBUG = true;

function sendRuntimeMessage(msg) {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage(msg).catch(() => {});
    }
  } catch (_) {}
}

// ==========================================
// KEEP AWAKE HELPER (Power API)
// ==========================================

async function keepAwake() {
  try {
    if (typeof chrome !== 'undefined' && chrome.power && chrome.power.requestKeepAwake) {
      chrome.power.requestKeepAwake('display');
      if (DEBUG) console.log("[FBGP Background] Power keep-awake active.");
    }
  } catch (e) {
    if (DEBUG) console.warn("[FBGP Background] power.requestKeepAwake failed:", e);
  }
}

function releaseKeepAwake() {
  try {
    if (typeof chrome !== 'undefined' && chrome.power && chrome.power.releaseKeepAwake) {
      chrome.power.releaseKeepAwake();
      if (DEBUG) console.log("[FBGP Background] Power keep-awake released.");
    }
  } catch (e) {
    if (DEBUG) console.warn("[FBGP Background] power.releaseKeepAwake failed:", e);
  }
}

// ==========================================
// DEBUGGER API AUTO-DISMISS FOR BEFOREUNLOAD ("Leave site?")
// ==========================================

if (typeof chrome !== 'undefined' && chrome.debugger && chrome.debugger.onEvent) {
  chrome.debugger.onEvent.addListener((source, method, params) => {
    if (method === "Page.javascriptDialogOpening" && source && source.tabId) {
      if (DEBUG) console.log(`[FBGP Debugger] Auto-accepting dialog (${params?.type || 'beforeunload'}) on tab ${source.tabId}...`);
      chrome.debugger.sendCommand(
        { tabId: source.tabId },
        "Page.handleJavaScriptDialog",
        { accept: true }
      ).catch(() => {});
    }
  });
}

async function tryAttachDebugger(tabId) {
  if (typeof chrome === 'undefined' || !chrome.debugger) return false;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    await chrome.debugger.sendCommand({ tabId }, "Page.enable");
    return true;
  } catch (e) {
    return false;
  }
}

async function tryDetachDebugger(tabId) {
  if (typeof chrome === 'undefined' || !chrome.debugger) return;
  try {
    await chrome.debugger.detach({ tabId });
  } catch (e) {}
}

// ==========================================
// ALARMS LISTENER & WATCHDOG (Part E)
// ==========================================

if (typeof chrome !== 'undefined' && chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name.startsWith("fbgp-next")) {
      const token = alarm.name.replace("fbgp-next-", "");
      if (DEBUG) console.log(`[FBGP Background] Alarm '${alarm.name}' fired.`);
      await handleQueueAlarm(token);
    } else if (alarm.name === "fbgp-watchdog") {
      await handleWatchdogAlarm();
    }
  });
}

/**
 * Handles the firing of a scheduled delay alarm or instant timer wakeup.
 * Idempotent: stale-token check prevents double-runs from overlapping alarms.
 * The actual concurrency lock is inside processNextQueueItem (storage-based, 160s).
 */
async function handleQueueAlarm(token = null) {
  if (isQueueProcessing) {
    if (DEBUG) console.log("[FBGP Background] handleQueueAlarm: queue already processing, skipping.");
    return;
  }
  const run = await getRunState();
  if (run.status !== "running") return;

  // Stale alarm check
  if (token && run.scheduleToken && token !== run.scheduleToken) {
    if (DEBUG) console.log(`[FBGP Background] Ignoring stale alarm token: ${token} (active: ${run.scheduleToken})`);
    return;
  }

  const now = Date.now();

  // Log planned vs actual wait
  if (run.waiting && run.waiting.plannedSec) {
    const actualSec = Math.round(((now - (run.waiting.startTs || now)) / 1000) * 10) / 10;
    console.log(`[FBGP] الفاصل للجروب التالي: المخطط = ${run.waiting.plannedSec} ثانية، الفعلي = ${actualSec} ثانية.`);
  }

  // Invalidate scheduleToken and clear waiting state IMMEDIATELY to block duplicate wakeups
  run.scheduleToken = null;
  run.waiting = null;
  run.nextRunAt = null;
  await saveRunState(run);

  // Clear any next alarms
  if (typeof chrome !== 'undefined' && chrome.alarms) {
    try {
      const allAlarms = await chrome.alarms.getAll();
      for (const a of allAlarms) {
        if (a.name.startsWith("fbgp-next")) {
          await chrome.alarms.clear(a.name);
        }
      }
    } catch (_) {}
  }

  await processNextQueueItem();
}

/**
 * Watchdog handler (fires every 60s).
 * MUST IGNORE a run that is waiting between posts (run.waiting in the future).
 * Only applies per-group hard timeout (150s) while actively posting.
 */
async function handleWatchdogAlarm() {
  const run = await getRunState();
  if (run.status !== "running") return;

  // Ensure dedicated window and anchor tab are recreated if vanished
  await ensureDedicatedWindow(run);

  // Watchdog MUST IGNORE countdown state, EXCEPT clean up any orphan non-anchor tabs left open in dedicated window
  if (run.waiting && run.waiting.until && Date.now() < run.waiting.until) {
    if (run.windowId) {
      await closeExtraTabsInDedicatedWindow(run);
    }
    if (DEBUG) console.log("[FBGP Watchdog] Run is waiting between posts; watchdog skipping check.");
    return;
  }

  // Only apply hard timeout while a group is actually being processed!
  const postingItems = run.items ? run.items.filter((i) => i.status === "posting") : [];
  if (postingItems.length > 0 && run.lastProgressAt) {
    const elapsed = Date.now() - run.lastProgressAt;
    // Recover stalled pages (after 95s if SW restarted, or after 150s max)
    const staleThreshold = isQueueProcessing ? INTERNAL_WAITS.PER_GROUP_HARD_TIMEOUT_MS : 95000;
    if (elapsed > staleThreshold) {
      console.warn("[FBGP Watchdog] Group processing exceeded timeout! Closing stuck tabs and recovering queue...");
      await addLog("error", `[Watchdog] بقيت صفحة المجموعة "${postingItems[0].name}" مفتوحة لفترة طويلة (${Math.round(elapsed / 1000)} ثانية). تم إغلاقها تلقائياً والانتقال للمجموعة التالية.`);
      await closeExtraTabsInDedicatedWindow(run);
      if (run.tabId) {
        await safeRemoveTab(run.tabId, run);
      }
      isQueueProcessing = false;
      await releaseQueueLock();

      for (const curItem of postingItems) {
        curItem.status = "failed";
        curItem.error = `WATCHDOG_TIMEOUT: تم إغلاق الصفحة لتجاوزها المهلة (${Math.round(elapsed / 1000)} ثانية)`;
        curItem.ts = Date.now();
        run.processed++;
      }
      run.tabId = null;
      run.lastProgressAt = Date.now();
      await saveRunState(run);

      // Continue to next group (or finish if no pending groups left)
      const hasMore = run.items.some((i) => i.status === "pending");
      if (hasMore) {
        await scheduleNextStep(run);
      } else {
        await processNextQueueItem();
      }
    }
  }
}

async function checkAndResumeWorker() {
  if (isQueueProcessing) {
    if (DEBUG) console.log("[FBGP Background] checkAndResumeWorker: queue already processing, skipping.");
    return;
  }
  const run = await getRunState();
  if (run.status !== "running") return;

  // If an item is "posting" and within hard timeout, real work is in progress - do not interfere.
  const activelyPosting = run.items && run.items.find((i) => i.status === "posting");
  if (activelyPosting && activelyPosting.ts && (Date.now() - activelyPosting.ts < 150000)) {
    if (DEBUG) console.log("[FBGP Background] checkAndResumeWorker: item still in 'posting' state, not triggering processNextQueueItem.");
    return;
  }

  if (run.waiting && run.waiting.until && run.waiting.until > Date.now()) {
    // We are in a scheduled wait — just ensure the alarm exists and do nothing else.
    if (typeof chrome !== 'undefined' && chrome.alarms) {
      const alarms = await chrome.alarms.getAll();
      const hasNext = alarms.some((a) => a.name.startsWith("fbgp-next"));
      if (!hasNext && run.scheduleToken) {
        chrome.alarms.create(`fbgp-next-${run.scheduleToken}`, { when: run.waiting.until });
        if (DEBUG) console.log("[FBGP Background] checkAndResumeWorker: re-created missing alarm for scheduled wait.");
      }
    }
    return; // ← ALWAYS return here: do NOT call processNextQueueItem during a wait
  }

  // We are "running" with no active posting and no future wait — this is a stalled state.
  // Only resume if there are actually pending items left.
  const hasPending = run.items && run.items.some((i) => i.status === "pending");
  if (hasPending) {
    if (DEBUG) console.log("[FBGP Background] checkAndResumeWorker: stalled run detected, triggering processNextQueueItem.");
    processNextQueueItem();
  }
}

// Initial worker check on load - only fires to recover from stalls, not during normal operation
if (typeof chrome !== 'undefined' && chrome.runtime) {
  checkAndResumeWorker();
}

// ==========================================
// TAB & WINDOW MANAGEMENT
// ==========================================

async function isWindowAlive(windowId) {
  if (!windowId || typeof chrome === 'undefined' || !chrome.windows) return false;
  try {
    const win = await chrome.windows.get(windowId);
    return !!win;
  } catch (e) {
    return false;
  }
}

async function isTabAlive(tabId) {
  if (!tabId || typeof chrome === 'undefined' || !chrome.tabs) return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    return !!tab;
  } catch (e) {
    return false;
  }
}

async function createDedicatedRunWindow() {
  if (typeof chrome === 'undefined' || !chrome.windows || !chrome.runtime) {
    return { windowId: null, anchorTabId: null };
  }
  try {
    const runnerUrl = chrome.runtime.getURL("runner.html");
    const win = await chrome.windows.create({
      url: runnerUrl,
      type: "normal",
      focused: true,
      width: 1200,
      height: 820
    });
    let anchorTabId = null;
    if (win && win.id && typeof chrome.tabs !== 'undefined') {
      try {
        const tabs = await chrome.tabs.query({ windowId: win.id });
        if (tabs && tabs[0]) {
          anchorTabId = tabs[0].id;
        }
      } catch (_) {}
    }
    return {
      windowId: win ? win.id : null,
      anchorTabId
    };
  } catch (err) {
    console.error("[FBGP Background] createDedicatedRunWindow failed:", err);
    return { windowId: null, anchorTabId: null };
  }
}

async function ensureDedicatedWindow(run) {
  if (typeof chrome === 'undefined' || !chrome.windows) return;
  let winAlive = await isWindowAlive(run.windowId);
  if (!winAlive) {
    if (DEBUG) console.log("[FBGP Background] Dedicated window missing. Recreating window & anchor tab...");
    const { windowId, anchorTabId } = await createDedicatedRunWindow();
    run.windowId = windowId;
    run.anchorTabId = anchorTabId;
    run.tabId = null;
    await saveRunState(run);
    return;
  }

  let anchorAlive = await isTabAlive(run.anchorTabId);
  if (!anchorAlive) {
    if (DEBUG) console.log("[FBGP Background] Anchor tab missing. Creating fresh anchor tab...");
    const runnerUrl = chrome.runtime.getURL("runner.html");
    const newAnchor = await chrome.tabs.create({
      windowId: run.windowId,
      url: runnerUrl,
      active: false
    });
    run.anchorTabId = newAnchor.id;
    await saveRunState(run);
  }
}

async function safeCreateTab(run, url) {
  await ensureDedicatedWindow(run);
  if (!run || !run.windowId || typeof chrome === 'undefined' || !chrome.tabs) {
    return { id: null };
  }

  // Strict single-tab constraint: check existing tabs in dedicated window
  try {
    const tabs = await chrome.tabs.query({ windowId: run.windowId });
    const workTabs = tabs.filter((t) => t.id !== run.anchorTabId);

    // If a working tab already exists in this dedicated window, reuse it and close any extras!
    if (workTabs.length > 0) {
      const primaryTab = workTabs[0];
      for (let i = 1; i < workTabs.length; i++) {
        await safeRemoveTab(workTabs[i].id, run);
      }
      await chrome.tabs.update(primaryTab.id, { url: url, active: true });
      await sleep(600);
      return primaryTab;
    }
  } catch (err) {
    if (DEBUG) console.warn("[FBGP Background] Error in safeCreateTab tab check:", err);
  }

  // No working tab exists yet: create exactly one
  const tab = await chrome.tabs.create({
    windowId: run.windowId,
    url: url,
    active: true
  });
  return tab;
}

async function safeRemoveTab(tabId, run) {
  if (!tabId || typeof chrome === 'undefined' || !chrome.tabs) return;
  if (run && tabId === run.anchorTabId) {
    if (DEBUG) console.warn("[FBGP Background] Attempted to remove anchor tab! Blocked to prevent window destruction.");
    return;
  }
  // Pre-close MAIN-world safety scrub so "Leave site?" cannot fire on beforeunload
  try {
    if (chrome.scripting && chrome.scripting.executeScript) {
      await Promise.race([
        chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: "MAIN",
          func: () => {
            try {
              if (document.documentElement) {
                document.documentElement.dataset.fbgpRun = '1';
                document.documentElement.setAttribute('data-fbgp-run', '1');
              }
              window.onbeforeunload = null;
            } catch (_) {}
          }
        }).catch(() => {}),
        sleep(500)
      ]);
    }
  } catch (_) {}
  // Ensure debugger is attached right before closing as fail-safe in case any frame still fires beforeunload
  await Promise.race([tryAttachDebugger(tabId), sleep(300)]);
  // Keep debugger attached while removing tab so Page.javascriptDialogOpening can auto-click Leave if triggered
  try {
    await Promise.race([chrome.tabs.remove(tabId), sleep(4000)]);
  } catch (e) {}
  await tryDetachDebugger(tabId);
}

async function closeExtraTabsInDedicatedWindow(run) {
  if (!run || !run.windowId || typeof chrome === 'undefined' || !chrome.tabs) return;
  try {
    const tabs = await chrome.tabs.query({ windowId: run.windowId });
    for (const t of tabs) {
      if (t.id !== run.anchorTabId) {
        await safeRemoveTab(t.id, run);
      }
    }
  } catch (_) {}
}

async function waitForTabComplete(tabId, timeoutMs = 35000) {
  return new Promise((resolve) => {
    let resolved = false;
    let timer = null;

    function cleanup() {
      if (!resolved) {
        resolved = true;
        if (timer) clearTimeout(timer);
        if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onUpdated) {
          chrome.tabs.onUpdated.removeListener(listener);
        }
      }
    }

    timer = setTimeout(() => {
      cleanup();
      resolve({ status: "timeout" });
    }, timeoutMs);

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        cleanup();
        resolve({ status: "complete" });
      }
    }

    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onUpdated) {
      chrome.tabs.onUpdated.addListener(listener);
      chrome.tabs.get(tabId).then((tab) => {
        if (tab && tab.status === "complete") {
          cleanup();
          resolve({ status: "complete" });
        }
      }).catch(() => {});
    } else {
      cleanup();
      resolve({ status: "complete" });
    }
  });
}

// ==========================================
// FETCH GROUPS (Phase 1)
// ==========================================

async function startFetchGroups() {
  const state = await getFetchState();
  if (state.isFetching) {
    let tabAlive = false;
    if (state.tabId && typeof chrome !== 'undefined' && chrome.tabs) {
      try {
        const existingTab = await chrome.tabs.get(state.tabId);
        if (existingTab && !existingTab.discarded) {
          tabAlive = true;
          await chrome.tabs.update(state.tabId, { active: true });
          if (DEBUG) console.log("[FBGP] Fetch tab already active:", state.tabId);
          return;
        }
      } catch (_) {
        tabAlive = false;
      }
    }
    console.warn("[FBGP] Stale isFetching state detected, resetting to start fresh fetch...");
  }

  await saveFetchState({
    isFetching: true,
    tabId: null,
    count: 0,
    error: null,
    lastFetchedAt: Date.now()
  });

  try {
    const tab = await chrome.tabs.create({
      url: "https://www.facebook.com/groups/joins/?nav_source=tab",
      active: true
    });

    await saveFetchState({
      isFetching: true,
      tabId: tab.id,
      count: 0,
      error: null,
      lastFetchedAt: null
    });

    await waitForTabComplete(tab.id, 35000);
    await sleep(2000);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content-groups.js"]
    });

    await addLog("info", "بدء جلب المجموعات المنضم إليها من فيسبوك...");
  } catch (err) {
    await saveFetchState({
      isFetching: false,
      tabId: null,
      count: 0,
      error: err.message,
      lastFetchedAt: null
    });
    await addLog("error", `فشل تشغيل سكريبت الجلب: ${err.message}`);
    sendRuntimeMessage({
      type: "FETCH_ERROR",
      message: err.message
    });
  }
}

async function handleFetchDone(fetchedGroups) {
  const fetchState = await getFetchState();
  if (fetchState && fetchState.tabId) {
    try {
      if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.remove) {
        await chrome.tabs.remove(fetchState.tabId);
      }
    } catch (_) {}
  }

  const existing = await getGroups();
  const excluded = await getExcludedGroups();
  const excludedIds = new Set(excluded.map((e) => e.id));

  const map = new Map(existing.map((g) => [g.id, g]));

  let newCount = 0;
  let updatedCount = 0;

  for (const group of fetchedGroups) {
    // Skip any group in excludedGroups so re-fetching never brings them back (Part C.2)
    if (excludedIds.has(group.id)) {
      continue;
    }

    if (map.has(group.id)) {
      const item = map.get(group.id);
      if (group.name && group.name.length > item.name.length) {
        item.name = group.name;
        updatedCount++;
      }
      item.url = group.url || item.url;
    } else {
      map.set(group.id, {
        id: group.id,
        name: group.name,
        url: group.url,
        selected: false,
        listIds: [],
        override: {
          blacklist: false,
          delayMultiplier: 1,
          customTemplateId: null,
          note: ""
        },
        lastPostedAt: null,
        totalPosts: 0
      });
      newCount++;
    }
  }

  const mergedGroups = Array.from(map.values());
  await saveGroups(mergedGroups);

  await saveFetchState({
    isFetching: false,
    tabId: null,
    count: mergedGroups.length,
    error: null,
    lastFetchedAt: Date.now()
  });

  await addLog("success", `اكتمل جلب المجموعات: تم العثور على ${fetchedGroups.length}، تم إضافة ${newCount} مجموعة جديدة.`);
  sendRuntimeMessage({
    type: "FETCH_DONE",
    groups: mergedGroups,
    count: mergedGroups.length,
    newCount,
    updatedCount
  });
  sendRuntimeMessage({
    type: "FETCH_SUCCESS",
    count: mergedGroups.length,
    newCount,
    updatedCount
  });
}

async function cancelFetchGroups() {
  const state = await getFetchState();
  if (state.tabId) {
    try {
      await chrome.tabs.remove(state.tabId);
    } catch (e) {}
  }
  await saveFetchState({
    isFetching: false,
    tabId: null,
    count: state.count,
    error: "تم إلغاء الجلب بواسطة المستخدم",
    lastFetchedAt: state.lastFetchedAt
  });
  await addLog("warn", "تم إلغاء جلب المجموعات بواسطة المستخدم.");
}

// ==========================================
// SINGLE GROUP TEST (Semi-Automatic)
// ==========================================

async function startSingleTest(text, options = {}) {
  const allGroups = await getGroups();
  const targetGroup = options.groupId
    ? allGroups.find((g) => g.id === options.groupId)
    : allGroups.find((g) => g.selected);

  if (!targetGroup) {
    return { ok: false, message: "لم يتم العثور على مجموعة محددة للاختبار." };
  }

  const rawPostText = text || (await getDraft());
  if (!rawPostText || !rawPostText.trim()) {
    return { ok: false, message: "نص المنشور فارغ، يرجى كتابة نص للتجربة." };
  }

  await savePostState({
    isPosting: true,
    stage: "opening_tab",
    groupUrl: targetGroup.url,
    groupName: targetGroup.name,
    error: null,
    lastPostAt: null
  });

  sendRuntimeMessage({
    type: "POST_STATUS",
    stage: "opening_tab",
    message: `جاري فتح المجموعة: "${targetGroup.name}"...`
  });

  let testTab = null;
  try {
    testTab = await chrome.tabs.create({ url: targetGroup.url, active: true });

    await waitForTabComplete(testTab.id, 35000);
    await sleep(500);

    const settings = await getSettings();
    const storedImages = await getImages();
    let imagesToSend = [];
    if (settings.imageMode === "all") {
      imagesToSend = storedImages;
    } else if (settings.imageMode === "single" && storedImages.length > 0) {
      imagesToSend = [storedImages[0]];
    }

    await chrome.scripting.executeScript({
      target: { tabId: testTab.id },
      files: ["content-post.js"]
    });

    await chrome.tabs.sendMessage(testTab.id, {
      type: "FILL_POST",
      text: rawPostText,
      mode: "semi",
      submit: false,
      images: imagesToSend,
      allowTextOnlyFallback: settings.allowTextOnlyFallback,
      verifyPosts: false,
      settings
    });

    await addLog("info", `[تجربة] تم فتح وتجهيز المنشور في مجموعة: "${targetGroup.name}". اضغط نشر بنفسك.`);
    return { ok: true, groupName: targetGroup.name };
  } catch (err) {
    await savePostState({
      isPosting: false,
      stage: "error",
      groupUrl: targetGroup.url,
      groupName: targetGroup.name,
      error: err.message,
      lastPostAt: null
    });
    await addLog("error", `[تجربة] فشل اختبار النشر في "${targetGroup.name}": ${err.message}`);
    return { ok: false, message: err.message };
  }
}

// ==========================================
// SIMPLIFIED QUEUE ENGINE (Phases 1-6)
// ==========================================

/**
 * Starts a new queue run.
 * Shuffles groups if settings.shuffleOrder is enabled.
 */
export async function startQueueRun(postText, options = {}) {
  try {
    const currentRun = await getRunState();
    if (currentRun.status === "running") {
      let windowAlive = false;
      if (currentRun.windowId && typeof chrome !== 'undefined' && chrome.windows) {
        try {
          const win = await chrome.windows.get(currentRun.windowId);
          if (win) windowAlive = true;
        } catch (_) {
          windowAlive = false;
        }
      }
      if (windowAlive) {
        return { ok: false, message: "هناك عملية نشر جارية بالفعل في نافذة التشغيل." };
      }
      console.warn("[FBGP] Stale running state without an active window. Resetting queue...");
    }

    const allGroups = await getGroups();
    let selectedGroups = [];

    if (Array.isArray(options.groupIds) && options.groupIds.length > 0) {
      const idSet = new Set(options.groupIds.map(String));
      selectedGroups = allGroups.filter((g) => idSet.has(String(g.id)));
    } else if (options.listId) {
      selectedGroups = allGroups.filter((g) => Array.isArray(g.listIds) && g.listIds.includes(options.listId));
    } else {
      selectedGroups = allGroups.filter((g) => g.selected);
    }

    // Remove any blacklisted groups from selection
    selectedGroups = selectedGroups.filter((g) => !g.override || !g.override.blacklist);

    if (selectedGroups.length === 0) {
      return { ok: false, message: "لم يتم تحديد أي مجموعات للنشر عليها." };
    }

    const settings = await getSettings();

    // Shuffle order if enabled
    if (settings.shuffleOrder) {
      selectedGroups = groupFilter.sortGroups(selectedGroups, "random");
    }

    const initialRun = {
      ...DEFAULT_RUN_STATE,
      status: "running",
      mode: options.mode || settings.mode || "auto",
      startedAt: Date.now(),
      text: postText || (await getDraft()),
      items: selectedGroups.map((g) => ({
        id: g.id,
        name: g.name,
        url: g.url,
        status: "pending",
        error: null,
        ts: null,
        resolvedText: null
      })),
      processed: 0,
      currentIndex: 0,
      lastWaitSec: null, // First post has no previous wait
      waiting: null,
      nextRunAt: null,
      currentStage: "بدء الطابور",
      lastProgressAt: Date.now()
    };

    await keepAwake();

    // Create watchdog alarm (1 minute period)
    try {
      if (typeof chrome !== 'undefined' && chrome.alarms) {
        chrome.alarms.create("fbgp-watchdog", { periodInMinutes: 1 });
      }
    } catch (e) {}

    await saveRunState(initialRun);

    // Open dedicated run window (Part E.4)
    const { windowId, anchorTabId } = await createDedicatedRunWindow();
    initialRun.windowId = windowId;
    initialRun.anchorTabId = anchorTabId;
    await saveRunState(initialRun);

    const startMsg = `بدء طابور النشر على ${selectedGroups.length} مجموعة (الوضع: ${initialRun.mode}).`;
    await addLog("info", startMsg);

    sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run: initialRun });

    processNextQueueItem();
    return { ok: true, count: selectedGroups.length };
  } catch (fatalErr) {
    console.error("[FBGP Background] startQueueRun error:", fatalErr);
    await addLog("error", `فشل بدء الطابور: ${fatalErr.message}`);
    return { ok: false, message: `فشل بدء الطابور: ${fatalErr.message}` };
  }
}

async function pauseQueueRun(reason = "USER_PAUSE") {
  const run = await getRunState();
  if (run.status !== "running") return;

  run.status = "paused";
  run.pauseReason = reason;
  run.nextRunAt = null;
  run.waiting = null;
  run.currentStage = "إيقاف مؤقت";

  // Clear alarms
  if (typeof chrome !== 'undefined' && chrome.alarms) {
    const alarms = await chrome.alarms.getAll();
    for (const a of alarms) {
      if (a.name.startsWith("fbgp-next")) {
        await chrome.alarms.clear(a.name);
      }
    }
    await chrome.alarms.clear("fbgp-watchdog");
  }
  releaseKeepAwake();

  await saveRunState(run);
  await addLog("warn", `تم إيقاف طابور النشر مؤقتًا (${reason === "USER_PAUSE" ? "بواسطة المستخدم" : reason}).`);

  sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run });
}

async function resumeQueueRun() {
  const run = await getRunState();
  if (run.status !== "paused") return;

  await keepAwake();
  run.status = "running";
  run.pauseReason = null;
  run.waiting = null;
  run.lastProgressAt = Date.now();
  await saveRunState(run);
  await addLog("info", "تم استئناف طابور النشر...");

  try {
    chrome.alarms.create("fbgp-watchdog", { periodInMinutes: 1 });
  } catch (e) {}

  sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run });

  await ensureDedicatedWindow(run);
  processNextQueueItem();
}

async function stopQueueRun() {
  const run = await getRunState();
  if (run.status === "idle" || run.status === "stopped") return;

  run.status = "stopped";
  run.pauseReason = "USER_STOP";
  run.nextRunAt = null;
  run.waiting = null;
  run.currentStage = null;

  if (typeof chrome !== 'undefined' && chrome.alarms) {
    const alarms = await chrome.alarms.getAll();
    for (const a of alarms) {
      if (a.name.startsWith("fbgp-next")) {
        await chrome.alarms.clear(a.name);
      }
    }
    await chrome.alarms.clear("fbgp-watchdog");
  }
  releaseKeepAwake();

  // Release any stale concurrency locks so next run can start immediately
  activePostingTabId = null;
  await stageSaveInFlight;
  try { await storageArea.remove(['fbgp_posting_lock', 'fbgp_queue_lock']); } catch (_) {}
  isQueueProcessing = false;

  if (run.windowId) {
    await closeExtraTabsInDedicatedWindow(run);
    try {
      await chrome.windows.remove(run.windowId);
    } catch (e) {}
    run.windowId = null;
    run.tabId = null;
  }

  await saveRunState(run);
  await addLog("warn", "تم إيقاف طابور النشر بواسطة المستخدم.");

  // Save run history record
  const stopSettings = await getSettings();
  const stopCounts = summarizeRunItems(run.items || [], Boolean(stopSettings.verifyPosts));
  await addRunHistoryEntry({
    mode: run.mode,
    startedAt: run.startedAt || Date.now(),
    endedAt: Date.now(),
    postedCount: stopCounts.posted,
    canceledCount: stopCounts.canceled,
    failedCount: stopCounts.canceled,
    items: run.items
  });

  sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run });
}

async function skipCurrentGroup() {
  const run = await getRunState();
  if (run.status !== "running") return { ok: false, message: "لا توجد عملية نشر قيد التشغيل حالياً." };

  const postingItems = run.items.filter((i) => i.status === "posting");
  for (const currentPostingItem of postingItems) {
    currentPostingItem.status = "canceled";
    currentPostingItem.error = "تم الإلغاء (كانسل) بواسطة المستخدم";
    currentPostingItem.ts = Date.now();
  }
  run.processed = run.items.filter((i) => i.status !== "pending" && i.status !== "posting").length;

  activePostingTabId = null;
  await stageSaveInFlight;
  await closeExtraTabsInDedicatedWindow(run);
  isQueueProcessing = false;
  await releaseQueueLock();

  if (typeof chrome !== 'undefined' && chrome.alarms) {
    const alarms = await chrome.alarms.getAll();
    for (const a of alarms) {
      if (a.name.startsWith("fbgp-next")) {
        await chrome.alarms.clear(a.name);
      }
    }
  }

  run.nextRunAt = null;
  run.waiting = null;
  run.tabId = null;
  run.currentStage = "جاري الانتقال للجروب التالي";
  await saveRunState(run);
  sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run });

  await addLog("warn", "تم تخطي المجموعة الحالية، جاري الانتقال للمجموعة التالية...");
  processNextQueueItem();
  return { ok: true };
}

/**
 * Idempotent scheduleNext function (Part E.2).
 * Uses run.scheduleToken, clears previous fbgp-next alarms,
 * creates a new alarm named "fbgp-next-<token>", and logs the wait exactly ONCE.
 * 
 * @param {number} delaySec 
 * @param {object} run 
 */
export async function scheduleNext(delaySec, run) {
  const token = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  run.scheduleToken = token;

  const waitMs = Math.round(delaySec * 1000);
  const targetTs = Date.now() + waitMs;

  run.nextRunAt = targetTs;
  run.currentStage = "انتظار الفاصل الزمني";
  run.waiting = {
    type: "delay",
    until: targetTs,
    plannedSec: delaySec,
    startTs: Date.now()
  };

  // Clear previous alarms before creating a new one (Part E.2)
  if (typeof chrome !== 'undefined' && chrome.alarms) {
    const allAlarms = await chrome.alarms.getAll();
    for (const a of allAlarms) {
      if (a.name.startsWith("fbgp-next")) {
        await chrome.alarms.clear(a.name);
      }
    }

    const alarmName = `fbgp-next-${token}`;
    await chrome.alarms.create(alarmName, { when: targetTs });
  }

  // Log "الفاصل للجروب التالي" exactly ONCE per step (Part E.2)
  const timeFormatted = formatDurationArabic(delaySec);
  await addLog("info", `الفاصل للجروب التالي: ${timeFormatted} (${delaySec} ثانية).`);

  await saveRunState(run);
  sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run });
}

/**
 * Calculates next cumulative delay and schedules it.
 */
async function scheduleNextStep(run, settings = null) {
  if (!settings) {
    settings = await getSettings();
  }

  const base = Number(settings.baseDelaySec) || 90;
  const min = Number(settings.addMinSec) || 1;
  const max = Number(settings.addMaxSec) || 10;
  const cumulativeEnabled = Boolean(settings.cumulativeDelayEnabled);

  // Fixed vs cumulative formula controlled by settings.cumulativeDelayEnabled
  const nextCalc = calculateNextCumulativeWait(run.lastWaitSec, base, min, max, cumulativeEnabled);
  const delaySec = nextCalc.waitSec;
  run.lastWaitSec = delaySec;

  await scheduleNext(delaySec, run);
}

// In-process flag only guards against same-process double-entry.
// Cross-process / post-restart guard is done via storage lock + run.items status below.
let isQueueProcessing = false;
let activePostingTabId = null;
let stageSaveInFlight = Promise.resolve();

/**
 * Acquire a storage-based lock that survives service-worker restarts.
 * Returns true if the lock was acquired, false if already locked by a recent process.
 */
async function acquireQueueLock() {
  const data = await storageArea.get(["fbgp_posting_lock"]);
  const now = Date.now();
  const lock = data.fbgp_posting_lock;
  // Lock expires after 160 seconds (slightly more than the per-group hard timeout)
  if (lock && (now - lock) < 160000) {
    return false; // Already locked
  }
  await storageArea.set({ fbgp_posting_lock: now });
  return true;
}

async function releaseQueueLock() {
  try {
    await storageArea.remove(["fbgp_posting_lock"]);
  } catch (_) {}
}

/**
 * Marks queue run finished, cleans alarms & dedicated window, and writes history entry.
 */
async function finalizeCompletedQueueRun(run) {
  const settings = await getSettings();
  const { posted, canceled } = summarizeRunItems(run.items || [], Boolean(settings.verifyPosts));

  run.status = "finished";
  run.nextRunAt = null;
  run.waiting = null;
  run.tabId = null;
  run.currentStage = "اكتمل";
  await saveRunState(run);

  if (typeof chrome !== 'undefined' && chrome.alarms) {
    const allAlarms = await chrome.alarms.getAll();
    for (const a of allAlarms) {
      if (a.name.startsWith("fbgp-next")) {
        await chrome.alarms.clear(a.name);
      }
    }
    await chrome.alarms.clear("fbgp-watchdog");
  }
  releaseKeepAwake();

  if (run.windowId) {
    await closeExtraTabsInDedicatedWindow(run);
    try { await chrome.windows.remove(run.windowId); } catch (e) {}
    run.windowId = null;
    run.tabId = null;
    await saveRunState(run);
  }

  const summaryMsg = `اكتمل طابور النشر بالكامل! (تم النشر: ${posted} | كانسل: ${canceled})`;
  await addLog("success", summaryMsg);

  await addRunHistoryEntry({
    mode: run.mode,
    startedAt: run.startedAt || Date.now(),
    endedAt: Date.now(),
    postedCount: posted,
    canceledCount: canceled,
    failedCount: canceled,
    items: run.items
  });

  sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run });
}

/**
 * Main queue worker step: executes posting sequentially for the next pending group in queue.
 */
async function processNextQueueItem() {
  // ---- LAYER 1: In-memory guard (SYNCHRONOUS without any await) ----
  if (isQueueProcessing) {
    if (DEBUG) console.log("[FBGP Background] processNextQueueItem: same-process double-entry blocked.");
    return;
  }
  isQueueProcessing = true; // Lock immediately so nothing in this process can re-enter!

  // ---- LAYER 2: Storage lock (survives SW restarts) ----
  const lockAcquired = await acquireQueueLock();
  if (!lockAcquired) {
    if (DEBUG) console.log("[FBGP Background] processNextQueueItem: storage lock already held, skipping.");
    isQueueProcessing = false;
    return;
  }

  try {
    const run = await getRunState();
    if (run.status !== "running") return;

    // ---- LAYER 3: run.items status check (source of truth in storage) ----
    const alreadyPosting = run.items && run.items.find((i) => i.status === "posting");
    if (alreadyPosting && alreadyPosting.ts && (Date.now() - alreadyPosting.ts < 150000)) {
      console.log(`[FBGP Background] Item "${alreadyPosting.name}" still in 'posting' state (started ${Math.round((Date.now() - alreadyPosting.ts)/1000)}s ago). Refusing to open another tab.`);
      return;
    }

    run.waiting = null;

    const nextItem = run.items ? run.items.find((item) => item.status === "pending") : null;

    if (!nextItem) {
      const stillPosting = run.items ? run.items.filter((i) => i.status === "posting") : [];
      if (stillPosting.length > 0) {
        for (const stuck of stillPosting) {
          stuck.status = "failed";
          stuck.error = "STALLED: تم الكشف عن عملية نشر متوقفة لم تُنهِ تقريرها.";
          stuck.ts = Date.now();
        }
        await saveRunState(run);
      }
      await finalizeCompletedQueueRun(run);
      return;
    }

    const settings = await getSettings();

    // Text & Spintax resolution
    let rawText = run.text || "";
    let resolvedText = (settings.spintaxEnabled !== false) ? resolveSpintax(rawText) : rawText;
    if (settings.stripMarkdown) {
      try {
        resolvedText = cleanPostText(resolvedText, true);
      } catch (e) {}
    }

    // Atomically claim item in storage
    nextItem.status = "posting";
    nextItem.ts = Date.now();
    nextItem.resolvedText = resolvedText.slice(0, 200);
    run.lastProgressAt = Date.now();
    run.currentStage = "جاري الفتح والتجهيز";
    await saveRunState(run);
    sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run });

    // Images
    const storedImages = await getImages();
    let imagesToSend = [];
    if (settings.imageMode === "all") {
      imagesToSend = storedImages;
    } else if (settings.imageMode === "single" && storedImages.length > 0) {
      imagesToSend = [storedImages[0]];
    }

    // Ensure dedicated run window with anchor tab is active and free of stale tabs
    await ensureDedicatedWindow(run);
    await closeExtraTabsInDedicatedWindow(run);

    try {
      await chrome.windows.update(run.windowId, { state: "normal", focused: true });
    } catch (_) {}

    const effectiveMode = (run.mode === "semi" || run.mode === "dry") ? run.mode : "auto";
    const effectiveSubmit = effectiveMode === "auto";
    const MAX_PAGE_OPEN_MS = (imagesToSend.length > 0 ? 120000 : 90000) + (settings.verifyPosts ? 30000 : 0);

    console.log(`[FBGP] group ${run.processed + 1}/${run.items.length} ("${nextItem.name}") mode=${effectiveMode} submit=${effectiveSubmit}`);
    await addLog("info", `[طابور النشر] (${run.processed + 1}/${run.items.length}) جاري النشر في: "${nextItem.name}" (الوضع: ${effectiveMode})...`);

    let workingTab = null;
    let deadlineTimer = null;
    let cleanupMsgListener = null;
    let lastResult = null;

    try {
      workingTab = await safeCreateTab(run, nextItem.url);
      activePostingTabId = workingTab.id;
      run.tabId = workingTab.id;
      await saveRunState(run);

      try {
        await chrome.tabs.update(workingTab.id, { active: true });
      } catch (_) {}

      const pageWorkPromise = (async () => {
        await waitForTabComplete(workingTab.id, 25000);
        await sleep(300);

        await tryAttachDebugger(workingTab.id);

        await chrome.scripting.executeScript({
          target: { tabId: workingTab.id },
          files: ["content-post.js"]
        });

        const postPromise = new Promise((resolve) => {
          const onMsg = (msg, sender) => {
            if (sender.tab && sender.tab.id === workingTab.id && msg.type === "POST_RESULT") {
              activePostingTabId = null;
              chrome.runtime.onMessage.removeListener(onMsg);
              resolve(msg);
            }
          };
          cleanupMsgListener = () => {
            try { chrome.runtime.onMessage.removeListener(onMsg); } catch (_) {}
          };
          chrome.runtime.onMessage.addListener(onMsg);
        });

        await chrome.tabs.sendMessage(workingTab.id, {
          type: "FILL_POST",
          text: resolvedText,
          mode: effectiveMode,
          submit: effectiveSubmit,
          images: imagesToSend,
          allowTextOnlyFallback: settings.allowTextOnlyFallback,
          verifyPosts: Boolean(settings.verifyPosts),
          groupItemKey: `${run.startedAt || 'run'}_${nextItem.id}`,
          settings
        });

        return await postPromise;
      })();

      const stallDeadlinePromise = new Promise((resolve) => {
        deadlineTimer = setTimeout(() => {
          activePostingTabId = null;
          if (cleanupMsgListener) cleanupMsgListener();
          resolve({
            ok: false,
            code: "TAB_STALL_TIMEOUT",
            message: `بقيت صفحة المجموعة مفتوحة لأكثر من ${Math.round(MAX_PAGE_OPEN_MS / 1000)} ثانية دون إكمال — تم إغلاقها تلقائياً والانتقال للتالية.`
          });
        }, MAX_PAGE_OPEN_MS);
      });

      lastResult = await Promise.race([pageWorkPromise, stallDeadlinePromise]);
    } catch (tabErr) {
      lastResult = {
        ok: false,
        code: "TAB_ERROR",
        message: tabErr.message || "فشل الاتصال بتبويب المجموعة."
      };
    } finally {
      activePostingTabId = null;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      if (cleanupMsgListener) cleanupMsgListener();
      if (workingTab && workingTab.id) {
        await safeRemoveTab(workingTab.id, run);
      }
      await closeExtraTabsInDedicatedWindow(run);
      await stageSaveInFlight;
    }

    if (!lastResult) {
      lastResult = { ok: false, code: "UNKNOWN", message: "انتهت المحاولة بدون نتيجة معروفة." };
    }

    // Read fresh run state in case user paused/stopped/skipped while tab was open
    const freshRun = await getRunState();
    const targetItem = (freshRun.items || []).find((i) => i.id === nextItem.id);
    let blockSuspectedTriggered = false;

    if (lastResult.ok) {
      const finalStatus = lastResult.status || (effectiveMode === "semi" ? "semi_ready" : "posted_verified");
      if (finalStatus === "posted_verified" || (finalStatus === "submitted_unverified" && !settings.verifyPosts)) {
        if (targetItem) {
          targetItem.status = "posted_verified";
          targetItem.error = null;
          targetItem.ts = Date.now();
        }
        await addHistory(nextItem.id, true, "posted_verified");
        await addLog("success", `[${nextItem.name}] تم النشر بنجاح ✓`);
      } else if (finalStatus === "pending_approval") {
        if (targetItem) {
          targetItem.status = "canceled";
          targetItem.error = "بتحتاج موافقة الأدمن (تم الاستبعاد)";
          targetItem.ts = Date.now();
        }
        await addHistory(nextItem.id, false, "canceled");
        await addLog("warn", `[${nextItem.name}] كانسل (بتحتاج موافقة الأدمن — تم استبعاد المجموعة).`);
        await excludeGroup(nextItem.id, "بتحتاج موافقة الأدمن", nextItem.name, nextItem.url);
      } else if (finalStatus === "submitted_unverified") {
        if (targetItem) {
          targetItem.status = "canceled";
          targetItem.error = "تعذر تأكيد ظهور المنشور في الخلاصة";
          targetItem.ts = Date.now();
        }
        await addHistory(nextItem.id, false, "canceled");
        await addLog("warn", `[${nextItem.name}] كانسل: ${lastResult.message || "لم نستطع التأكد من ظهور المنشور."}`, lastResult.diagnostic);
      } else if (finalStatus === "semi_ready") {
        if (targetItem) {
          targetItem.status = "semi_ready";
          targetItem.error = null;
          targetItem.ts = Date.now();
        }
        await addHistory(nextItem.id, true, "semi_ready");
        await addLog("info", `[${nextItem.name}] تم تجهيز المنشور بنجاح (وضع شبه تلقائي).`);
      }
    } else {
      if (targetItem) {
        targetItem.status = "canceled";
        targetItem.error = lastResult.message || lastResult.code;
        targetItem.ts = Date.now();
      }
      await addHistory(nextItem.id, false, "canceled");
      await addLog("error", `[${nextItem.name}] كانسل: ${lastResult.message} (${lastResult.code || 'ERROR'})`, lastResult.diagnostic);

      if (lastResult.code === "POSTING_RESTRICTED") {
        await excludeGroup(nextItem.id, "النشر للأدمن فقط", nextItem.name, nextItem.url);
      } else if (lastResult.code === "NOT_A_MEMBER") {
        await excludeGroup(nextItem.id, "مش عضو", nextItem.name, nextItem.url);
      } else if (lastResult.code === "BLOCK_SUSPECTED") {
        blockSuspectedTriggered = true;
      }
    }

    freshRun.processed = (freshRun.items || []).filter((i) => i.status !== "pending" && i.status !== "posting").length;
    freshRun.lastProgressAt = Date.now();
    freshRun.tabId = null;
    await saveRunState(freshRun);
    sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run: freshRun });

    if (blockSuspectedTriggered) {
      freshRun.status = "paused";
      freshRun.pauseReason = "BLOCK_SUSPECTED";
      freshRun.nextRunAt = null;
      freshRun.waiting = null;
      freshRun.currentStage = "توقف أمني: تم رصد رسالة حظر من فيسبوك";
      await saveRunState(freshRun);

      if (typeof chrome !== 'undefined' && chrome.alarms) {
        const alarms = await chrome.alarms.getAll();
        for (const a of alarms) {
          if (a.name.startsWith("fbgp-next")) {
            await chrome.alarms.clear(a.name);
          }
        }
        await chrome.alarms.clear("fbgp-watchdog");
      }
      releaseKeepAwake();

      await addLog("error", "🛑 تم إيقاف النشر فورًا! فيسبوك أظهر رسالة تقييد أو حظر لحسابك. تم إيقاف الطابور تلقائيًا لحماية حسابك.");
      sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run: freshRun });
      return;
    }

    if (freshRun.status !== "running") {
      return;
    }

    const hasMore = freshRun.items && freshRun.items.some((i) => i.status === "pending");
    if (hasMore) {
      await scheduleNextStep(freshRun, settings);
    } else {
      await finalizeCompletedQueueRun(freshRun);
    }
  } finally {
    isQueueProcessing = false;
    await releaseQueueLock();
  }
}

// ==========================================
// RUNTIME MESSAGE ROUTER
// ==========================================

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // 1. Settings
    if (msg.type === "GET_SETTINGS") {
      getSettings().then((s) => sendResponse({ settings: s }));
      return true;
    }

    if (msg.type === "SAVE_SETTINGS") {
      saveSettings(msg.settings).then((s) => {
        addLog("info", "تم تحديث إعدادات الإضافة.");
        sendResponse({ ok: true, settings: s });
      }).catch((e) => sendResponse({ ok: false, error: e.message }));
      return true;
    }

    // 2. Groups
    if (msg.type === "GET_GROUPS") {
      getGroups().then((g) => sendResponse({ groups: g }));
      return true;
    }

    if (msg.type === "UPDATE_GROUP") {
      updateGroup(msg.groupId, msg.updates).then((g) => sendResponse({ ok: true, group: g }));
      return true;
    }

    if (msg.type === "TOGGLE_SELECT_ALL_GROUPS") {
      getGroups().then(async (groups) => {
        const updated = groups.map((g) => ({ ...g, selected: !!msg.selected }));
        await saveGroups(updated);
        sendResponse({ ok: true, count: updated.length });
      });
      return true;
    }

    if (msg.type === "REPAIR_GROUP_NAMES") {
      repairExistingGroupNames().then((count) => sendResponse({ ok: true, count }));
      return true;
    }

    // 3. Excluded Groups API (Part C.4)
    if (msg.type === "GET_EXCLUDED_GROUPS") {
      getExcludedGroups().then((eg) => sendResponse({ excludedGroups: eg }));
      return true;
    }

    if (msg.type === "RESTORE_EXCLUDED_GROUP") {
      restoreExcludedGroup(msg.groupId).then((r) => sendResponse({ ok: true, ...r }));
      return true;
    }

    if (msg.type === "RESTORE_ALL_EXCLUDED_GROUPS") {
      restoreAllExcludedGroups().then((r) => sendResponse({ ok: true, ...r }));
      return true;
    }

    // 4. Lists
    if (msg.type === "GET_LISTS") {
      getLists().then((l) => sendResponse({ lists: l }));
      return true;
    }

    // 5. Posts library & Draft
    if (msg.type === "GET_POSTS") {
      getPosts().then((p) => sendResponse({ posts: p }));
      return true;
    }

    if (msg.type === "GET_DRAFT") {
      getDraft().then((d) => sendResponse({ draft: d }));
      return true;
    }

    if (msg.type === "SAVE_DRAFT") {
      saveDraft(msg.draft).then(() => sendResponse({ ok: true }));
      return true;
    }

    // 6. Images
    if (msg.type === "GET_IMAGES") {
      getImages().then((imgs) => sendResponse({ images: imgs }));
      return true;
    }

    if (msg.type === "ADD_IMAGE") {
      saveImages(msg.images).then((imgs) => sendResponse({ ok: true, images: imgs }))
        .catch((e) => sendResponse({ ok: false, error: e.message }));
      return true;
    }

    // 7. Logs
    if (msg.type === "GET_LOGS") {
      getLogs().then((l) => sendResponse({ logs: l }));
      return true;
    }

    if (msg.type === "CLEAR_LOGS") {
      clearLogs().then(() => sendResponse({ ok: true }));
      return true;
    }

    // 8. Fetch groups
    if (msg.type === "START_FETCH_GROUPS" || msg.type === "FETCH_GROUPS") {
      startFetchGroups();
      sendResponse({ status: "started" });
      return true;
    }

    if (msg.type === "FETCH_DONE" || msg.type === "FETCH_RESULT") {
      if (msg.ok === false) {
        getFetchState().then(async (fs) => {
          if (fs && fs.tabId && typeof chrome !== 'undefined' && chrome.tabs) {
            try { await chrome.tabs.remove(fs.tabId); } catch (_) {}
          }
          await saveFetchState({ isFetching: false, tabId: null, error: msg.error });
          await addLog("error", `فشل جلب المجموعات: ${msg.error || "خطأ غير معروف"}`);
          sendRuntimeMessage({ type: "FETCH_ERROR", message: msg.error || "خطأ في الجلب" });
        });
      } else {
        handleFetchDone(msg.groups || []);
      }
      sendResponse({ status: "processed" });
      return true;
    }

    if (msg.type === "CANCEL_FETCH_GROUPS") {
      cancelFetchGroups();
      sendResponse({ status: "canceled" });
      return true;
    }

    // 9. Single group test
    if (msg.type === "START_SINGLE_TEST" || msg.type === "POST_TO_GROUP") {
      startSingleTest(msg.text, { groupId: msg.groupId }).then((res) => sendResponse(res));
      return true;
    }

    // 10. Queue controls (supports both START_QUEUE/START_RUN, PAUSE_QUEUE/PAUSE_RUN, etc.)
    if (msg.type === "START_QUEUE" || msg.type === "START_RUN") {
      startQueueRun(msg.text, {
        mode: msg.mode,
        groupIds: msg.groupIds,
        listId: msg.listId
      })
        .then((res) => sendResponse(res || { ok: true }))
        .catch((err) => {
          console.error("[FBGP Background] START_QUEUE error:", err);
          sendResponse({ ok: false, message: err?.message || String(err) });
        });
      return true;
    }

    if (msg.type === "PAUSE_QUEUE" || msg.type === "PAUSE_RUN") {
      pauseQueueRun(msg.reason || "USER_PAUSE").then(() => sendResponse({ ok: true }));
      return true;
    }

    if (msg.type === "RESUME_QUEUE" || msg.type === "RESUME_RUN") {
      resumeQueueRun().then(() => sendResponse({ ok: true }));
      return true;
    }

    if (msg.type === "STOP_QUEUE" || msg.type === "STOP_RUN") {
      stopQueueRun().then(() => sendResponse({ ok: true }));
      return true;
    }

    if (msg.type === "SKIP_CURRENT_GROUP") {
      skipCurrentGroup().then((r) => sendResponse(r));
      return true;
    }

    if (msg.type === "GET_RUN_STATE") {
      getRunState().then((r) => sendResponse({ run: r }));
      return true;
    }

    if (msg.type === "FOCUS_RUNNER_WINDOW") {
      getRunState().then(async (run) => {
        if (run && run.windowId && typeof chrome !== 'undefined' && chrome.windows) {
          try {
            await chrome.windows.update(run.windowId, { focused: true, state: "normal" });
          } catch (_) {}
        }
        sendResponse({ ok: true });
      });
      return true;
    }

    // 11. Timer wakeup from runner.html for short delays (< 30s) (Part B.5)
    if (msg.type === "TIMER_WAKEUP") {
      handleQueueAlarm(msg.scheduleToken);
      sendResponse({ status: "handled" });
      return true;
    }

    // 12. Live delay preview calculation
    if (msg.type === "GET_PREVIEW_WAITS") {
      const base = Number(msg.baseDelaySec) || 90;
      const min = Number(msg.addMinSec) || 1;
      const max = Number(msg.addMaxSec) || 10;
      const count = Number(msg.totalGroups) || 0;
      const cumulative = msg.cumulativeDelayEnabled !== false;
      const preview = generateDelayPreview(base, min, max, 8, count, cumulative);
      sendResponse({ ok: true, preview });
      return true;
    }

    // 13. Runtime authoritative group name update
    if (msg.type === "UPDATE_GROUP_NAME" && msg.url && msg.name) {
      getGroups().then(async (allGroups) => {
        const cleanName = cleanGroupName(msg.name);
        if (cleanName && !isPollutedName(cleanName)) {
          const matched = allGroups.find((g) => g.url === msg.url || (g.url && msg.url.startsWith(g.url)));
          if (matched && isBetterGroupName(cleanName, matched.name)) {
            matched.name = cleanName;
            matched.needsNameFix = false;
            await saveGroups(allGroups);
            if (DEBUG) console.log(`[FBGP] Updated authoritative group name to: "${cleanName}"`);
          }
        }
      });
      return false;
    }

    // 14. Live sub-stage updates from content-post.js during active group processing
    if (msg.type === "POST_STATUS" && sender && sender.tab && msg.message) {
      const tabId = sender.tab.id;
      if (tabId !== activePostingTabId) return false;

      stageSaveInFlight = stageSaveInFlight.then(async () => {
        if (tabId !== activePostingTabId) return;
        const run = await getRunState();
        if (
          run &&
          run.status === "running" &&
          run.tabId === tabId &&
          tabId === activePostingTabId &&
          Array.isArray(run.items) &&
          run.items.some((i) => i.status === "posting")
        ) {
          run.currentStage = String(msg.message);
          run.lastProgressAt = Date.now();
          await saveRunState(run);
          sendRuntimeMessage({ type: "RUN_STATE_CHANGED", run });
        }
      }).catch(() => {});
      return false;
    }
  });
}

// Initialize on install or startup
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    initStorage();
  });
}

// ==========================================
// COMPREHENSIVE SELF-TESTS (Part H)
// ==========================================

export async function runSelfTests() {
  console.log("[FBGP] Running Phase 6 Self-Tests...");
  const results = [];

  function assert(desc, condition, detail = "") {
    if (condition) {
      console.log(`[PASS] ${desc}`);
      results.push({ desc, pass: true });
    } else {
      console.error(`[FAIL] ${desc} ${detail ? "(" + detail + ")" : ""}`);
      results.push({ desc, pass: false, detail });
    }
  }

  // --- 1. URLs & Markdown ---
  const waUrl = "https://wa.me/201110955701";
  const post1 = `تواصل معنا على الواتساب: **${waUrl}** للمزيد من التفاصيل!`;
  const clean1 = cleanPostText(post1, true);
  assert("Case 1: WhatsApp link preserved without placeholders", clean1.includes(waUrl) && !clean1.includes("FBGPURL"));

  const complexUrl = "https://example.com/path?arg=1&test=true#fragment";
  const post2 = `زوروا الرابط التالي: [اضغط هنا](${complexUrl}) للتفاصيل.`;
  const clean2 = cleanPostText(post2, true);
  assert("Case 2: Complex URL with query and fragment preserved", clean2.includes(complexUrl));

  const post3 = `**نص عريض** مع رابط https://example.com/test و __خط مائل__.`;
  const clean3 = cleanPostText(post3, true);
  assert("Case 3: Markdown bold removed without touching URL", !clean3.includes("**") && !clean3.includes("__") && clean3.includes("https://example.com/test"));

  const post4 = `* عنصر قائمة 1\n* عنصر قائمة 2\n* https://example.com`;
  const clean4 = cleanPostText(post4, true);
  assert("Case 4: Leading '* ' bullet markers preserved", clean4.includes("* عنصر قائمة 1") && clean4.includes("https://example.com"));

  const post5 = "أهلاً وسهلاً بك في فيسبوك 🚀🎉🔥 مرحبًا!";
  assert("Case 5: Arabic text and emojis preserved", cleanPostText(post5, true) === post5);

  const post6 = "السطر الأول\n\nالسطر الثاني\n\n\nالسطر الثالث";
  assert("Case 6: Multiple line breaks preserved", cleanPostText(post6, true) === post6);

  // --- 2. Spintax ---
  const spintax1 = "{أهلاً|مرحبًا|السلام عليكم}";
  const resolved1 = resolveSpintax(spintax1);
  assert("Case 7: Spintax simple choice resolves correctly", ["أهلاً", "مرحبًا", "السلام عليكم"].includes(resolved1));

  const spintax2 = "{مرحبًا {يا صديقي|يا أخي}|أهلاً}";
  const resolved2 = resolveSpintax(spintax2);
  assert("Case 8: Nested Spintax resolves properly", ["مرحبًا يا صديقي", "مرحبًا يا أخي", "أهلاً"].includes(resolved2));

  const spintaxUrl = "زوروا https://example.com/{not_spintax} للتفاصيل";
  assert("Case 9: Spintax skips braces inside URLs", resolveSpintax(spintaxUrl) === spintaxUrl);

  try {
    cleanPostText("نص غير صالح FBGPURL0 خطأ", true);
    assert("Case 10: Safety check catches TEXT_CORRUPTED", false, "Should have thrown");
  } catch (err) {
    assert("Case 10: Safety check catches TEXT_CORRUPTED", err.message.includes("TEXT_CORRUPTED"));
  }

  // --- 3. Cumulative Delay Formula (Part B & Part H) ---
  const baseSec = 90;
  const addMin = 2;
  const addMax = 8;

  // Step 1: wait_1 = baseDelaySec
  const step1 = calculateNextCumulativeWait(null, baseSec, addMin, addMax);
  assert("Case 11: Step 1 wait equals baseDelaySec", step1.waitSec === baseSec && step1.randomAdded === 0);

  // Step 2: wait_2 = wait_1 + random(addMin, addMax)
  const step2 = calculateNextCumulativeWait(step1.waitSec, baseSec, addMin, addMax);
  const diff2 = Math.round((step2.waitSec - step1.waitSec) * 10) / 10;
  assert("Case 12: Step 2 adds random within [addMin, addMax]", diff2 >= addMin && diff2 <= addMax && step2.waitSec === Math.round((step1.waitSec + diff2) * 10) / 10);

  // Step 3: wait_3 = wait_2 + random(addMin, addMax)
  const step3 = calculateNextCumulativeWait(step2.waitSec, baseSec, addMin, addMax);
  const diff3 = Math.round((step3.waitSec - step2.waitSec) * 10) / 10;
  assert("Case 13: Step 3 produces a new random addition", diff3 >= addMin && diff3 <= addMax);

  // Generate sequence of 10 steps to verify randomness across steps
  const preview = generateDelayPreview(90, 1, 10, 8, 10);
  assert("Case 14: Delay preview generates 8 sample steps", preview.sampleWaits.length === 8 && preview.sampleWaits[0] === 90);
  assert("Case 15: Delay preview calculates total estimated time for 10 groups", preview.estimatedTotalSec > 0 && typeof preview.estimatedTotalFormatted === "string");

  // Verify consecutive additions in sample are distinct random numbers
  const rands = [];
  for (let i = 1; i < preview.sampleWaits.length; i++) {
    rands.push(Math.round((preview.sampleWaits[i] - preview.sampleWaits[i - 1]) * 10) / 10);
  }
  const allIdentical = rands.every((v) => v === rands[0]);
  assert("Case 16: Sample sequence produces varied random values per step", !allIdentical || addMin === addMax);

  // --- 4. Formula Edge Cases (Part H) ---
  // Edge Case A: addMin == addMax
  const fixedAdd = calculateNextCumulativeWait(50, 90, 5, 5);
  assert("Case 17: Formula edge case addMin == addMax produces exact constant addition", fixedAdd.waitSec === 55 && fixedAdd.randomAdded === 5);

  // Edge Case B: addMin == 0
  const zeroMin = calculateNextCumulativeWait(50, 90, 0, 4);
  assert("Case 18: Formula edge case addMin == 0 never produces negative additions", zeroMin.randomAdded >= 0 && zeroMin.randomAdded <= 4);

  // Edge Case C: Fixed wait toggle (cumulativeEnabled = false)
  const fixedWaitStep = calculateNextCumulativeWait(90, 90, 2, 10, false);
  assert("Case 18b: Fixed wait mode ignores addMin/addMax and returns baseDelaySec", fixedWaitStep.waitSec === 90 && fixedWaitStep.randomAdded === 0);

  // --- 5. Settings Validation (Part B) ---
  const valid1 = validateSettings({ baseDelaySec: -10, addMinSec: -5, addMaxSec: 3 });
  assert("Case 19: validateSettings clamps baseDelaySec >= 1 and addMinSec >= 0", valid1.baseDelaySec === 1 && valid1.addMinSec === 0);

  const inverted = validateSettings({ addMinSec: 15, addMaxSec: 5 });
  assert("Case 20: validateSettings auto-swaps inverted addMinSec/addMaxSec", inverted.addMinSec === 5 && inverted.addMaxSec === 15);

  const cleanedSettings = validateSettings({ obsoleteKey: "test", dailyLimit: 50, baseDelaySec: 60 });
  assert("Case 21: validateSettings removes obsolete removed keys", cleanedSettings.obsoleteKey === undefined && cleanedSettings.dailyLimit === undefined && cleanedSettings.baseDelaySec === 60);

  // --- 6. ExcludedGroups API & Fetch-Merge Skipping (Part C & Part H) ---
  await storageArea.clear();
  await initStorage();

  const testGroup1 = { id: "grp_ex_1", name: "جروب تجريبي 1", url: "https://facebook.com/groups/ex1", selected: true };
  const testGroup2 = { id: "grp_ex_2", name: "جروب تجريبي 2", url: "https://facebook.com/groups/ex2", selected: true };
  await saveGroups([testGroup1, testGroup2]);

  // Exclude grp_ex_1
  await excludeGroup("grp_ex_1", "بتحتاج موافقة الأدمن", testGroup1.name, testGroup1.url);
  const afterExcludeGroups = await getGroups();
  const excludedList = await getExcludedGroups();

  assert("Case 22: excludeGroup removes group from active groups list", !afterExcludeGroups.some((g) => g.id === "grp_ex_1") && afterExcludeGroups.some((g) => g.id === "grp_ex_2"));
  assert("Case 23: excludeGroup saves item in excludedGroups with reason", excludedList.some((e) => e.id === "grp_ex_1" && e.reason === "بتحتاج موافقة الأدمن"));

  // Fetch done skipping
  const incomingFetch = [
    { id: "grp_ex_1", name: "جروب تجريبي 1 محدث", url: "https://facebook.com/groups/ex1" },
    { id: "grp_ex_3", name: "جروب تجريبي جديد", url: "https://facebook.com/groups/ex3" }
  ];
  await handleFetchDone(incomingFetch);
  const afterFetchGroups = await getGroups();
  assert("Case 24: Fetch merge skips any ID in excludedGroups", !afterFetchGroups.some((g) => g.id === "grp_ex_1") && afterFetchGroups.some((g) => g.id === "grp_ex_3"));

  // Restore excluded group
  await restoreExcludedGroup("grp_ex_1");
  const afterRestoreGroups = await getGroups();
  const afterRestoreExcluded = await getExcludedGroups();
  assert("Case 25: restoreExcludedGroup returns group to active list", afterRestoreGroups.some((g) => g.id === "grp_ex_1"));
  assert("Case 26: restoreExcludedGroup removes item from excludedGroups", !afterRestoreExcluded.some((e) => e.id === "grp_ex_1"));

  // --- 7. Migration Deletes Removed Keys & Preserves Groups/Posts/Images (Part A.7 & Part H) ---
  await storageArea.clear();
  const seedLegacy = {
    // Removed keys
    jobs: [{ id: "job_old" }],
    jobQueue: ["job_old"],
    profiles: [{ id: "profile_old" }],
    dailyLimit: 35,
    maxPerHour: 10,
    breaks: { breakEnabled: true },
    speedFactor: 1.5,
    stepTimeouts: { pageReady: 30 },
    // Preserved keys
    groups: [
      { id: "legacy_grp", name: "جروب قديم", url: "https://facebook.com/groups/old", selected: true }
    ],
    posts: [
      { id: "post_old", title: "منشور قديم", text: "محتوى المنشور القديم" }
    ],
    images: [
      { id: "img_old", name: "img.png", dataUrl: "data:image/png;base64,xxx" }
    ],
    draft: "نص مسودة محفوظ",
    lastRunResults: [
      { id: "legacy_pending", name: "جروب موافقة معلقة", status: "pending_approval" }
    ]
  };
  await storageArea.set(seedLegacy);

  await initStorage();
  const rawDataAfterMigrate = await storageArea.get(null);

  assert("Case 27: Migration deletes 'jobs' key", rawDataAfterMigrate.jobs === undefined);
  assert("Case 28: Migration deletes 'jobQueue' key", rawDataAfterMigrate.jobQueue === undefined);
  assert("Case 29: Migration deletes 'profiles' key", rawDataAfterMigrate.profiles === undefined);
  assert("Case 30: Migration deletes 'dailyLimit' key", rawDataAfterMigrate.dailyLimit === undefined);
  assert("Case 31: Migration deletes 'speedFactor' key", rawDataAfterMigrate.speedFactor === undefined);
  assert("Case 32: Migration preserves 'groups' array", Array.isArray(rawDataAfterMigrate.groups) && rawDataAfterMigrate.groups.some((g) => g.id === "legacy_grp"));
  assert("Case 33: Migration preserves 'posts' library", Array.isArray(rawDataAfterMigrate.posts) && rawDataAfterMigrate.posts.some((p) => p.id === "post_old"));
  assert("Case 34: Migration preserves 'images' list", Array.isArray(rawDataAfterMigrate.images) && rawDataAfterMigrate.images.some((i) => i.id === "img_old"));
  assert("Case 35: Migration preserves 'draft' text", rawDataAfterMigrate.draft === "نص مسودة محفوظ");
  assert("Case 36: Migration moves pending_approval from lastRunResults to excludedGroups", Array.isArray(rawDataAfterMigrate.excludedGroups) && rawDataAfterMigrate.excludedGroups.some((e) => e.id === "legacy_pending" && e.reason === "بتحتاج موافقة الأدمن"));

  // --- 8. Watchdog Ignores a Waiting Run (Part E.1 & Part H) ---
  const waitingRun = {
    ...DEFAULT_RUN_STATE,
    status: "running",
    lastProgressAt: Date.now() - 300000, // 5 minutes ago!
    waiting: {
      type: "delay",
      until: Date.now() + 60000, // waiting for 1 more minute in future
      plannedSec: 90,
      startTs: Date.now() - 30000
    },
    items: [{ id: "grp_wait", name: "جروب منتظر", status: "posting" }]
  };
  await saveRunState(waitingRun);

  // Call watchdog handler
  await handleWatchdogAlarm();

  const runAfterWatchdog = await getRunState();
  assert("Case 37: Watchdog ignores run when run.waiting is in future", runAfterWatchdog.status === "running" && runAfterWatchdog.items[0].status === "posting");

  // --- 9. ScheduleNext Idempotency (Part E.2 & Part H) ---
  const runForSched = {
    ...DEFAULT_RUN_STATE,
    status: "running",
    items: [{ id: "g1", status: "pending" }]
  };
  await saveRunState(runForSched);

  await scheduleNext(45, runForSched);
  const tokenFirst = runForSched.scheduleToken;

  await scheduleNext(50, runForSched);
  const tokenSecond = runForSched.scheduleToken;

  assert("Case 38: scheduleNext generates fresh unique token on each call", tokenFirst !== tokenSecond);
  const alarms = (typeof chrome !== 'undefined' && chrome.alarms) ? await chrome.alarms.getAll() : [];
  const nextAlarms = alarms.filter((a) => a.name.startsWith("fbgp-next"));
  assert("Case 39: scheduleNext maintains only one active alarm with latest token", nextAlarms.length <= 1);

  // --- 10. Arabic Normalization & Group Names (Phases 1-5 retained) ---
  const norm1 = groupFilter.normalizeArabic("الْقَاهِرَةُ");
  assert("Case 40: Arabic normalization cleans tashkeel and taa marbouta", norm1 === "القاهره");

  const cleanedGName = cleanGroupName("جروب التسويق والمبيعات - Facebook");
  assert("Case 41: cleanGroupName strips Facebook suffix", cleanedGName === "جروب التسويق والمبيعات");

  const isPoll = isPollutedName("غير مقروءةمرحبًا بك في...٢ د");
  assert("Case 42: isPollutedName identifies notification boilerplate", isPoll);

  const passed = results.filter((r) => r.pass).length;
  console.log(`[FBGP] Self-Tests Finished: ${passed}/${results.length} Passed!`);
  return { passed, total: results.length, ok: passed === results.length };
}

// Global scope attachment for console invocation
if (typeof self !== 'undefined') {
  self.runSelfTests = runSelfTests;
}
