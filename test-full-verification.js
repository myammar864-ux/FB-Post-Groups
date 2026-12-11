// test-full-verification.js - Comprehensive Phase 6 Verification Test Suite
import { runSelfTests } from './background.js';
import {
  storageArea,
  initStorage,
  getSettings,
  saveSettings,
  getGroups,
  saveGroups,
  getExcludedGroups,
  saveExcludedGroups,
  excludeGroup,
  restoreExcludedGroup,
  restoreAllExcludedGroups,
  getPosts,
  getDraft,
  saveDraft,
  getImages,
  saveImages,
  getLists,
  saveLists,
  getLogs,
  addLog,
  clearLogs,
  exportLogsCSV,
  exportLogsJSON,
  getHistory,
  cleanPostText,
  resolveSpintax
} from './lib/storage.js';

import {
  SETTINGS_SCHEMA,
  getDefaultSettings,
  validateSettings,
  mergeWithDefaults
} from './lib/settings-schema.js';

import {
  sampleRandomUniform,
  calculateNextCumulativeWait,
  generateDelayPreview,
  calculateTotalEstimatedTime,
  formatDurationArabic
} from './lib/delays.js';

import { INTERNAL_WAITS } from './lib/constants.js';

let passed = 0;
let failed = 0;
const failures = [];

function assert(description, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  [PASS] ${description}`);
  } else {
    failed++;
    const msg = `  [FAIL] ${description} ${detail ? "(" + detail + ")" : ""}`;
    console.error(msg);
    failures.push(msg);
  }
}

async function runStorageMigrationTests() {
  console.log("\n--- SECTION 1: Storage Migration & Key Cleanup (Phase 6) ---");

  await storageArea.clear();

  // Legacy data containing removed keys from Phase 5
  const legacyData = {
    settings: {
      baseDelaySec: 90,
      addMinSec: 1.5,
      addMaxSec: 8.5,
      mode: "auto",
      // Obsolete settings keys to be removed:
      dailyLimit: 30,
      maxPerHour: 6,
      maxPerRun: 15,
      perGroupCooldownDays: 3,
      delayMode: "growing",
      maxDelaySec: 300,
      jitterSec: 7,
      delayMin: 30,
      delayMax: 90,
      customList: [30, 60],
      breakEnabled: true,
      breakEvery: 5,
      breakMin: 10,
      breakMax: 20,
      activeHoursEnabled: false,
      speedFactor: 1.0,
      pauseOnConsecutiveFailures: 3,
      pauseOnUnexpectedDialog: true
    },
    // Obsolete top-level keys to be removed:
    jobs: [{ id: "job_1", name: "test" }],
    jobQueue: [{ id: "job_1" }],
    profiles: [{ id: "prof_1", name: "safe" }],
    // Preserved data:
    draft: "مسودة تجريبية https://wa.me/201110955701",
    groups: [
      { id: "grp_101", name: "جروب المطورين", url: "https://facebook.com/groups/devs", selected: true },
      { id: "grp_102", name: "جروب التسويق", url: "https://facebook.com/groups/marketing", selected: false },
      { id: "grp_pending", name: "جروب معلق", url: "https://facebook.com/groups/pending", selected: true }
    ],
    run: {
      items: [
        { groupId: "grp_pending", name: "جروب معلق", status: "pending_approval" },
        { groupId: "grp_101", name: "جروب المطورين", status: "posted_verified" }
      ]
    },
    images: [{ id: "img_001", dataUrl: "data:image/png;base64,abc", name: "banner.png" }],
    logs: [{ type: "info", message: "سجل محفوظ", ts: Date.now() }]
  };

  await storageArea.set(legacyData);

  // Run initStorage to trigger migration
  await initStorage();

  // 1. Verify removed keys were cleaned from storage
  const rawStorage = await storageArea.get(null);
  assert("Obsolete key 'jobs' removed", !rawStorage.jobs);
  assert("Obsolete key 'jobQueue' removed", !rawStorage.jobQueue);
  assert("Obsolete key 'profiles' removed", !rawStorage.profiles);

  // 2. Verify settings contain ONLY the 12 Phase 6.2 keys
  const settings = await getSettings();
  const settingsKeys = Object.keys(settings);
  assert("Settings has exactly 12 keys", settingsKeys.length === 12, `got ${settingsKeys.length}: ${settingsKeys.join(', ')}`);
  assert("Default cumulativeDelayEnabled is false (fixed wait)", settings.cumulativeDelayEnabled === false);
  assert("Default verifyPosts is false (instant close after submit)", settings.verifyPosts === false);
  assert("Default imageMode is 'all'", settings.imageMode === "all");
  assert("Removed parallelEnabled/parallelCount keys are absent", settings.parallelEnabled === undefined && settings.parallelCount === undefined);
  assert("Preserves baseDelaySec (90)", settings.baseDelaySec === 90);
  assert("Preserves addMinSec (1.5)", settings.addMinSec === 1.5);
  assert("Preserves addMaxSec (8.5)", settings.addMaxSec === 8.5);
  assert("Preserves mode ('auto')", settings.mode === "auto");
  assert("dailyLimit is NOT in settings", settings.dailyLimit === undefined);
  assert("delayMode is NOT in settings", settings.delayMode === undefined);
  assert("speedFactor is NOT in settings", settings.speedFactor === undefined);

  // 3. Verify pending_approval migration into excludedGroups
  const excluded = await getExcludedGroups();
  assert("Excluded groups contains migrated pending_approval group", excluded.length === 1);
  assert("Excluded group id is 'grp_pending'", excluded[0].id === "grp_pending");
  assert("Excluded group reason is 'بتحتاج موافقة الأدمن'", excluded[0].reason === "بتحتاج موافقة الأدمن");

  // 4. Verify grp_pending removed from active groups
  const groups = await getGroups();
  assert("Active groups does not contain grp_pending", !groups.some(g => g.id === "grp_pending"));
  assert("Active groups contains grp_101 and grp_102", groups.length === 2);

  // 5. Verify preserved data
  const draft = await getDraft();
  assert("Draft preserved exactly", draft === legacyData.draft);
  const images = await getImages();
  assert("Images preserved", images.length === 1 && images[0].id === "img_001");
}

async function runCumulativeTimingTests() {
  console.log("\n--- SECTION 2: Cumulative Delay Formula & Timing ---");

  // 1. First wait equals baseDelaySec
  const res1 = calculateNextCumulativeWait(0, 90, 2, 8);
  assert("First wait wait_1 equals baseDelaySec (90s)", res1.waitSec === 90, `got ${res1.waitSec}`);

  // 2. Next wait adds random(addMin, addMax)
  const res2 = calculateNextCumulativeWait(90, 90, 2, 8);
  assert("Second wait wait_2 is between 92s and 98s", res2.waitSec >= 92 && res2.waitSec <= 98, `got ${res2.waitSec}`);

  // 3. Monotonic non-decreasing sequence across 10 steps
  let currentWait = 0;
  let isMonotonic = true;
  for (let i = 0; i < 10; i++) {
    const nextRes = calculateNextCumulativeWait(currentWait, 60, 1, 5);
    if (currentWait > 0 && nextRes.waitSec < currentWait) {
      isMonotonic = false;
      break;
    }
    currentWait = nextRes.waitSec;
  }
  assert("Sequence is strictly monotonically increasing for addMin > 0", isMonotonic);

  // 4. Edge case: addMin == addMax
  const fixedStepRes = calculateNextCumulativeWait(100, 100, 5, 5);
  assert("When addMin == addMax, next wait is exactly current + 5", fixedStepRes.waitSec === 105, `got ${fixedStepRes.waitSec}`);

  // 5. Edge case: addMin == 0 and addMax == 0
  const zeroStepRes = calculateNextCumulativeWait(90, 90, 0, 0);
  assert("When addMin == 0 and addMax == 0, wait remains 90", zeroStepRes.waitSec === 90, `got ${zeroStepRes.waitSec}`);

  // 6. Preview generator
  const preview = generateDelayPreview(90, 1, 10, 8, 10);
  assert("Preview returns 8 sample numbers", preview.sampleWaits.length === 8);
  assert("Preview first element is 90", preview.sampleWaits[0] === 90);
  assert("Preview elements are rounded to 1 decimal place", preview.sampleWaits.every(n => Number(n.toFixed(1)) === n));

  // 7. Estimated total time calculation
  // 3 groups -> 2 intervals. Average add = 5.
  // wait_1 = 90. wait_2 = 90 + 5 = 95. Total = 185s.
  const estTotal = calculateTotalEstimatedTime(3, 90, 0, 10);
  assert("Estimated total time for 3 groups is 185s", estTotal === 185, `got ${estTotal}`);

  // 8. Fixed wait toggle (cumulativeEnabled = false)
  const fixedWait1 = calculateNextCumulativeWait(90, 90, 2, 10, false);
  assert("When cumulativeEnabled is false, wait stays fixed at baseDelaySec (90s)", fixedWait1.waitSec === 90 && fixedWait1.randomAdded === 0);
  const fixedPreview = generateDelayPreview(60, 5, 15, 5, 4, false);
  assert("Fixed preview stays constant and totals (4-1)*60 = 180s", fixedPreview.sampleWaits.every((w) => w === 60) && fixedPreview.estimatedTotalSec === 180);

  // Arabic duration formatting
  assert("formatDurationArabic(90) -> 'دقيقة و30 ثانية'", formatDurationArabic(90).includes('دقيقة'));
  assert("formatDurationArabic(3660) -> includes 'ساعة'", formatDurationArabic(3660).includes('ساعة'));
}

async function runAutoExcludedGroupsTests() {
  console.log("\n--- SECTION 3: Auto-Excluded Groups API ---");

  await storageArea.clear();
  await initStorage();

  // Create groups and a list
  const testGroups = [
    { id: "g1", name: "جروب 1", url: "https://fb.com/g1", selected: true },
    { id: "g2", name: "جروب 2", url: "https://fb.com/g2", selected: true },
    { id: "g3", name: "جروب 3", url: "https://fb.com/g3", selected: false }
  ];
  await saveGroups(testGroups);

  const testLists = [
    { id: "lst_1", name: "قائمة عقارات", groupIds: ["g1", "g2", "g3"] }
  ];
  await saveLists(testLists);

  // 1. Exclude g2 with reason 'بتحتاج موافقة الأدمن'
  const exclResult = await excludeGroup("g2", "بتحتاج موافقة الأدمن", "جروب 2", "https://fb.com/g2");
  assert("excludeGroup returned excluded groups array with g2", Array.isArray(exclResult.excludedGroups) && exclResult.excludedGroups.some(g => g.id === "g2"));

  // Verify removed from active groups
  const remainingGroups = await getGroups();
  assert("g2 removed from active groups", remainingGroups.length === 2 && !remainingGroups.some(g => g.id === "g2"));

  // Verify removed from list memberships
  const updatedLists = await getLists();
  assert("g2 removed from list groupIds", updatedLists[0].groupIds.length === 2 && !updatedLists[0].groupIds.includes("g2"));

  // Verify added to excludedGroups
  const currentExcluded = await getExcludedGroups();
  assert("excludedGroups contains g2", currentExcluded.length === 1 && currentExcluded[0].id === "g2");
  assert("Reason is 'بتحتاج موافقة الأدمن'", currentExcluded[0].reason === "بتحتاج موافقة الأدمن");

  // 2. Restore g2
  const restoreResult = await restoreExcludedGroup("g2");
  assert("restoreExcludedGroup returned active groups containing g2", Array.isArray(restoreResult.groups) && restoreResult.groups.some(g => g.id === "g2"));

  const activeAfterRestore = await getGroups();
  assert("g2 added back to active groups", activeAfterRestore.some(g => g.id === "g2"));

  const excludedAfterRestore = await getExcludedGroups();
  assert("g2 removed from excludedGroups", excludedAfterRestore.length === 0);

  // 3. Exclude multiple and restoreAll
  await excludeGroup("g1", "النشر للأدمن فقط");
  await excludeGroup("g3", "مش عضو");
  const exclCount = (await getExcludedGroups()).length;
  assert("Two groups excluded", exclCount === 2);

  const restoreAllResult = await restoreAllExcludedGroups();
  assert("restoreAllExcludedGroups cleared excludedGroups", restoreAllResult.excludedGroups.length === 0);
  assert("restoreAllExcludedGroups restored active groups to 3", restoreAllResult.groups.length === 3);
  const exclAfterAll = await getExcludedGroups();
  assert("excludedGroups is now empty", exclAfterAll.length === 0);
  const activeAll = await getGroups();
  assert("Active groups has all 3 groups back", activeAll.length === 3);
}

async function runInternalWaitsAndTextSanitizationTests() {
  console.log("\n--- SECTION 4: Internal Constants & Text Sanitization ---");

  // 1. Constants verification
  assert("POLL_INTERVAL_MS is 500ms", INTERNAL_WAITS.POLL_INTERVAL_MS === 500);
  assert("PAGE_READY_TIMEOUT_MS is 25000ms", INTERNAL_WAITS.PAGE_READY_TIMEOUT_MS === 25000);
  assert("COMPOSER_DIALOG_TIMEOUT_MS is 10000ms", INTERNAL_WAITS.COMPOSER_DIALOG_TIMEOUT_MS === 10000);
  assert("AFTER_DIALOG_OPEN_MS is 1500ms", INTERNAL_WAITS.AFTER_DIALOG_OPEN_MS === 1500);
  assert("LINK_PREVIEW_WAIT_MS is 5000ms", INTERNAL_WAITS.LINK_PREVIEW_WAIT_MS === 5000);
  assert("IMAGE_UPLOAD_TIMEOUT_MS is 25000ms", INTERNAL_WAITS.IMAGE_UPLOAD_TIMEOUT_MS === 25000);
  assert("SUBMIT_ENABLED_TIMEOUT_MS is 15000ms", INTERNAL_WAITS.SUBMIT_ENABLED_TIMEOUT_MS === 15000);
  assert("CONFIRM_DIALOG_CLOSED_TIMEOUT_MS is 40000ms", INTERNAL_WAITS.CONFIRM_DIALOG_CLOSED_TIMEOUT_MS === 40000);
  assert("VERIFY_POLLING_WINDOW_MS is 25000ms", INTERNAL_WAITS.VERIFY_POLLING_WINDOW_MS === 25000);
  assert("PER_GROUP_HARD_TIMEOUT_SEC is 150s", INTERNAL_WAITS.PER_GROUP_HARD_TIMEOUT_SEC === 150);

  // 2. Text cleaning with URL preservation
  const rawText = "**عروض خاصة**\n\nتواصل عبر: https://wa.me/201110955701?text=مرحبا%20بك\n* خدمة متاحة 24 ساعة";
  const cleaned = cleanPostText(rawText, true);
  assert("WhatsApp URL untouched", cleaned.includes("https://wa.me/201110955701?text=مرحبا%20بك"));
  assert("Markdown bold ** stripped", !cleaned.includes("**"));
  assert("List bullet * preserved", cleaned.includes("* خدمة متاحة"));
  assert("No FBGPURL placeholders", !cleaned.includes("FBGPURL"));

  // 3. Spintax resolution
  const spintax = "{مرحبًا|أهلاً} بكم في {موقعنا|صفحتنا}!";
  const resolved = resolveSpintax(spintax);
  assert("Spintax resolves without curly braces", !resolved.includes("{") && !resolved.includes("}"));
  assert("Spintax resolved contains valid opening", resolved.startsWith("مرحبًا") || resolved.startsWith("أهلاً"));
}

async function main() {
  console.log("===============================================================");
  console.log("   FB GROUP POSTER - PHASE 6 COMPREHENSIVE VERIFICATION SUITE  ");
  console.log("===============================================================");

  // 1. Background runSelfTests() suite
  console.log("\n--- SECTION 0: Background runSelfTests() Suite ---");
  const bgTests = await runSelfTests();
  assert("Background runSelfTests() all passed", bgTests.ok === true && bgTests.passed === bgTests.total, `${bgTests.passed}/${bgTests.total}`);

  // 2. Storage Migration
  await runStorageMigrationTests();

  // 3. Cumulative Timing
  await runCumulativeTimingTests();

  // 4. Auto-Excluded Groups API
  await runAutoExcludedGroupsTests();

  // 5. Internal Waits & Text Sanitization
  await runInternalWaitsAndTextSanitizationTests();

  console.log("\n===============================================================");
  console.log(`VERIFICATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log("===============================================================");

  if (failed > 0) {
    console.error("FAILED TESTS DETAILS:");
    failures.forEach(f => console.error(f));
    process.exit(1);
  } else {
    console.log("ALL PHASE 6 VERIFICATION SUITES PASSED FLAWLESSLY! ✓\n");
    process.exit(0);
  }
}

main().catch(err => {
  console.error("FATAL ERROR IN TEST SUITE:", err);
  process.exit(1);
});
