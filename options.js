// options.js - Master Dashboard Controller for FB Group Poster (Phase 6 Simplified)

import * as storage from './lib/storage.js';
import {
  SETTINGS_SCHEMA,
  getDefaultSettings,
  validateSettings,
  mergeWithDefaults
} from './lib/settings-schema.js';
import {
  generateDelayPreview,
  calculateTotalEstimatedTime,
  formatDurationArabic,
  sleep
} from './lib/delays.js';
import { summarizeRunItems, isPostedStatus } from './lib/constants.js';

// ========================================================
// STATE & CACHE
// ========================================================
let currentTab = 'dashboard';
let appSettings = {};
let allGroups = [];
let allExcludedGroups = [];
let allLists = [];
let allPosts = [];
let allImages = [];
let allLogs = [];
let allRunHistory = [];
let activeRunState = null;

let liveCountdownInterval = null;
let currentLogsSubtab = 'eventLogs';

// ========================================================
// DOM ELEMENT REFS
// ========================================================
const el = {
  // Navigation
  navButtons: document.querySelectorAll('.sidebar-nav .nav-item'),
  tabPanes: document.querySelectorAll('.tab-pane'),
  headerCurrentTabTitle: document.getElementById('headerCurrentTabTitle'),
  headerCurrentTabSubtitle: document.getElementById('headerCurrentTabSubtitle'),
  headerRunIndicator: document.getElementById('headerRunIndicator'),
  headerRunStatusText: document.getElementById('headerRunStatusText'),
  btnOpenManualRunModal: document.getElementById('btnOpenManualRunModal'),

  // Dashboard Tab
  dashRunStatusBadge: document.getElementById('dashRunStatusBadge'),
  dashCurrentStageBadge: document.getElementById('dashCurrentStageBadge'),
  dashCountdownTimer: document.getElementById('dashCountdownTimer'),
  dashCurrentGroupName: document.getElementById('dashCurrentGroupName'),
  dashProgressPercent: document.getElementById('dashProgressPercent'),
  dashProgressBarFill: document.getElementById('dashProgressBarFill'),

  dashStatVerified: document.getElementById('dashStatVerified'),
  dashStatFailed: document.getElementById('dashStatFailed'),
  dashStatRemaining: document.getElementById('dashStatRemaining'),

  dashBtnPause: document.getElementById('dashBtnPause'),
  dashBtnResume: document.getElementById('dashBtnResume'),
  dashBtnSkip: document.getElementById('dashBtnSkip'),
  dashBtnStop: document.getElementById('dashBtnStop'),
  dashResultsTbody: document.getElementById('dashResultsTbody'),

  // Groups Tab
  groupSearchInput: document.getElementById('groupSearchInput'),
  groupSearchClear: document.getElementById('groupSearchClear'),
  groupListFilter: document.getElementById('groupListFilter'),
  groupStatusFilter: document.getElementById('groupStatusFilter'),
  btnFetchGroups: document.getElementById('btnFetchGroups'),
  groupsFetchProgressBox: document.getElementById('groupsFetchProgressBox'),
  groupsFetchProgressMsg: document.getElementById('groupsFetchProgressMsg'),
  groupsFetchCount: document.getElementById('groupsFetchCount'),

  newListNameInput: document.getElementById('newListNameInput'),
  btnCreateList: document.getElementById('btnCreateList'),
  namedListsTagsContainer: document.getElementById('namedListsTagsContainer'),

  btnSelectAllGroups: document.getElementById('btnSelectAllGroups'),
  btnDeselectAllGroups: document.getElementById('btnDeselectAllGroups'),
  btnInvertSelection: document.getElementById('btnInvertSelection'),
  btnSelectVisibleOnly: document.getElementById('btnSelectVisibleOnly'),

  bulkAssignListSelect: document.getElementById('bulkAssignListSelect'),
  btnBulkAssignList: document.getElementById('btnBulkAssignList'),
  bulkRemoveListSelect: document.getElementById('bulkRemoveListSelect'),
  btnBulkRemoveList: document.getElementById('btnBulkRemoveList'),
  btnBulkDeleteGroups: document.getElementById('btnBulkDeleteGroups'),

  groupsDisplayedCount: document.getElementById('groupsDisplayedCount'),
  groupsTotalCount: document.getElementById('groupsTotalCount'),
  groupsSelectedCount: document.getElementById('groupsSelectedCount'),
  thSelectAllCheckbox: document.getElementById('thSelectAllCheckbox'),
  groupsTableTbody: document.getElementById('groupsTableTbody'),

  // Excluded Groups Card (Part C.4)
  excludedGroupsCount: document.getElementById('excludedGroupsCount'),
  btnRestoreAllExcluded: document.getElementById('btnRestoreAllExcluded'),
  excludedGroupsTbody: document.getElementById('excludedGroupsTbody'),

  // Posts Tab
  btnCreatePost: document.getElementById('btnCreatePost'),
  postsTotalCount: document.getElementById('postsTotalCount'),
  postsCardsContainer: document.getElementById('postsCardsContainer'),
  imageUploadInput: document.getElementById('imageUploadInput'),
  imagesCount: document.getElementById('imagesCount'),
  imagesLibraryGrid: document.getElementById('imagesLibraryGrid'),

  // Settings Tab
  settingsForm: document.getElementById('settingsForm'),
  settingCumulativeDelayEnabled: document.getElementById('settingCumulativeDelayEnabled'),
  groupAddMinSecWrap: document.getElementById('groupAddMinSecWrap'),
  groupAddMaxSecWrap: document.getElementById('groupAddMaxSecWrap'),
  settingBaseDelaySec: document.getElementById('settingBaseDelaySec'),
  settingAddMinSec: document.getElementById('settingAddMinSec'),
  settingAddMaxSec: document.getElementById('settingAddMaxSec'),
  btnRerollPreview: document.getElementById('btnRerollPreview'),
  previewSampleWaitsStrip: document.getElementById('previewSampleWaitsStrip'),
  previewAvgAdd: document.getElementById('previewAvgAdd'),
  previewGroupCount: document.getElementById('previewGroupCount'),
  previewEstTotal: document.getElementById('previewEstTotal'),

  settingMode: document.getElementById('settingMode'),
  settingImageMode: document.getElementById('settingImageMode'),
  settingTemplateRotation: document.getElementById('settingTemplateRotation'),
  settingStripMarkdown: document.getElementById('settingStripMarkdown'),
  settingAllowTextOnlyFallback: document.getElementById('settingAllowTextOnlyFallback'),
  settingSpintaxEnabled: document.getElementById('settingSpintaxEnabled'),
  settingShuffleOrder: document.getElementById('settingShuffleOrder'),
  settingVerifyPosts: document.getElementById('settingVerifyPosts'),
  btnSaveSettings: document.getElementById('btnSaveSettings'),

  // Logs Tab
  btnSubtabEventLogs: document.getElementById('btnSubtabEventLogs'),
  btnSubtabRunHistory: document.getElementById('btnSubtabRunHistory'),
  eventLogsControls: document.getElementById('eventLogsControls'),
  logTypeFilter: document.getElementById('logTypeFilter'),
  logSearchInput: document.getElementById('logSearchInput'),
  btnCopyLast50Logs: document.getElementById('btnCopyLast50Logs'),
  btnExportLogsCSV: document.getElementById('btnExportLogsCSV'),
  btnExportLogsJSON: document.getElementById('btnExportLogsJSON'),
  btnClearLogs: document.getElementById('btnClearLogs'),
  logsPaneEventLogs: document.getElementById('logsPaneEventLogs'),
  logsTotalLinesCount: document.getElementById('logsTotalLinesCount'),
  eventLogsFeedContainer: document.getElementById('eventLogsFeedContainer'),
  logsPaneRunHistory: document.getElementById('logsPaneRunHistory'),
  runHistoryCountBadge: document.getElementById('runHistoryCountBadge'),
  runHistoryListContainer: document.getElementById('runHistoryListContainer'),

  // Modals
  manualRunModal: document.getElementById('manualRunModal'),
  preflightTargetCount: document.getElementById('preflightTargetCount'),
  preflightEstTime: document.getElementById('preflightEstTime'),
  manualRunModeSelect: document.getElementById('manualRunModeSelect'),
  btnConfirmStartManualRun: document.getElementById('btnConfirmStartManualRun'),

  postModal: document.getElementById('postModal'),
  postModalTitle: document.getElementById('postModalTitle'),
  postModalId: document.getElementById('postModalId'),
  postModalTitleInput: document.getElementById('postModalTitleInput'),
  postModalTextInput: document.getElementById('postModalTextInput'),
  postModalCharCount: document.getElementById('postModalCharCount'),
  btnPreviewSpintaxInsideModal: document.getElementById('btnPreviewSpintaxInsideModal'),
  btnSavePostModal: document.getElementById('btnSavePostModal'),

  spintaxModal: document.getElementById('spintaxModal'),
  spintaxModalVariants: document.getElementById('spintaxModalVariants')
};

// ========================================================
// INITIALIZATION
// ========================================================
document.addEventListener('DOMContentLoaded', async () => {
  setupNavigation();
  setupModalEvents();
  setupDashboardControls();
  setupGroupsEvents();
  setupPostsEvents();
  setupSettingsEvents();
  setupLogsEvents();

  await loadAllData();
  setupStorageListeners();
});

// ========================================================
// NAVIGATION CONTROLLER
// ========================================================
const TAB_TITLES = {
  dashboard: { title: 'لوحة المتابعة', subtitle: 'متابعة طابور النشر المباشر وإحصائيات الجلسة الحالية' },
  groups: { title: 'إدارة المجموعات', subtitle: 'استعراض المجموعات المنضم إليها، القوائم، والمجموعات المستبعدة' },
  posts: { title: 'مكتبة المنشورات', subtitle: 'كتابة وتنسيق المنشورات وإرفاق الصور مع دعم تنويع Spintax' },
  settings: { title: 'إعدادات النشر', subtitle: 'التحكم في فواصل الانتظار التراكمية، وضع النشر، وضوابط المحتوى' },
  logs: { title: 'السجل والتقارير', subtitle: 'سجلات العمليات الفورية وجرد جلسات النشر السابقة' }
};

function setupNavigation() {
  el.navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const tabId = btn.dataset.tab;
      if (tabId) switchTab(tabId);
    });
  });
}

function switchTab(tabId) {
  currentTab = tabId;

  el.navButtons.forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });

  el.tabPanes.forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabId}`);
  });

  if (TAB_TITLES[tabId]) {
    el.headerCurrentTabTitle.textContent = TAB_TITLES[tabId].title;
    el.headerCurrentTabSubtitle.textContent = TAB_TITLES[tabId].subtitle;
  }

  if (tabId === 'groups') renderGroupsTable();
  else if (tabId === 'posts') renderPostsView();
  else if (tabId === 'settings') renderSettingsForm();
  else if (tabId === 'logs') renderLogsView();
}

// ========================================================
// DATA LOADING & STORAGE LISTENER
// ========================================================
async function loadAllData() {
  const data = await storage.storageArea.get([
    'settings', 'groups', 'excludedGroups', 'lists', 'posts', 'images', 'logs', 'run', 'runHistory', 'fetchState'
  ]);

  appSettings = mergeWithDefaults(data.settings || {});
  allGroups = Array.isArray(data.groups) ? data.groups : [];
  allExcludedGroups = Array.isArray(data.excludedGroups) ? data.excludedGroups : [];
  allLists = Array.isArray(data.lists) ? data.lists : [];
  allPosts = Array.isArray(data.posts) ? data.posts : [];
  allImages = Array.isArray(data.images) ? data.images : [];
  allLogs = Array.isArray(data.logs) ? data.logs : [];
  allRunHistory = Array.isArray(data.runHistory) ? data.runHistory : [];
  activeRunState = data.run || storage.DEFAULT_RUN_STATE;

  updateDashboardRunState(activeRunState);
  renderGroupsTable();
  renderExcludedGroups();
  renderNamedListsBar();
  renderPostsView();
  renderSettingsForm();
  renderLogsView();

  if (data.fetchState && data.fetchState.isFetching) {
    el.groupsFetchProgressBox.classList.remove('hidden');
    el.groupsFetchCount.textContent = `تم العثور على: ${data.fetchState.count || 0} مجموعة`;
  } else {
    el.groupsFetchProgressBox.classList.add('hidden');
  }
}

function setupStorageListeners() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) return;

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;

    if (changes.settings) {
      appSettings = mergeWithDefaults(changes.settings.newValue || {});
      if (currentTab === 'settings') renderSettingsForm();
    }
    if (changes.groups) {
      allGroups = Array.isArray(changes.groups.newValue) ? changes.groups.newValue : [];
      if (currentTab === 'groups') renderGroupsTable();
      updateSelectedCountsBadge();
    }
    if (changes.excludedGroups) {
      allExcludedGroups = Array.isArray(changes.excludedGroups.newValue) ? changes.excludedGroups.newValue : [];
      renderExcludedGroups();
    }
    if (changes.lists) {
      allLists = Array.isArray(changes.lists.newValue) ? changes.lists.newValue : [];
      renderNamedListsBar();
      if (currentTab === 'groups') renderGroupsTable();
    }
    if (changes.posts) {
      allPosts = Array.isArray(changes.posts.newValue) ? changes.posts.newValue : [];
      if (currentTab === 'posts') renderPostsView();
    }
    if (changes.images) {
      allImages = Array.isArray(changes.images.newValue) ? changes.images.newValue : [];
      if (currentTab === 'posts') renderImagesLibrary();
    }
    if (changes.logs) {
      allLogs = Array.isArray(changes.logs.newValue) ? changes.logs.newValue : [];
      if (currentTab === 'logs') renderEventLogsFeed();
    }
    if (changes.runHistory) {
      allRunHistory = Array.isArray(changes.runHistory.newValue) ? changes.runHistory.newValue : [];
      if (currentTab === 'logs') renderRunHistoryFeed();
    }
    if (changes.run) {
      activeRunState = changes.run.newValue || storage.DEFAULT_RUN_STATE;
      updateDashboardRunState(activeRunState);
    }
    if (changes.fetchState) {
      const fs = changes.fetchState.newValue || {};
      if (fs.isFetching) {
        el.groupsFetchProgressBox.classList.remove('hidden');
        el.groupsFetchCount.textContent = `تم العثور على: ${fs.count || 0} مجموعة`;
      } else {
        el.groupsFetchProgressBox.classList.add('hidden');
      }
    }
  });
}

// ========================================================
// TAB 1: DASHBOARD CONTROLLER (Live Run & Countdown)
// ========================================================
function setupDashboardControls() {
  el.dashBtnPause.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: "PAUSE_QUEUE" });
  });

  el.dashBtnResume.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: "RESUME_QUEUE" });
  });

  el.dashBtnSkip.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: "SKIP_CURRENT_GROUP" });
  });

  el.dashBtnStop.addEventListener('click', () => {
    if (confirm("هل أنت متأكد من إلغاء طابور النشر نهائيًا؟")) {
      chrome.runtime.sendMessage({ type: "STOP_QUEUE" });
    }
  });

  el.btnOpenManualRunModal.addEventListener('click', () => {
    openManualRunModal();
  });
}

function updateDashboardRunState(run) {
  if (!run) run = storage.DEFAULT_RUN_STATE;

  // Header status indicator
  el.headerRunIndicator.className = `run-indicator-badge ${run.status}`;
  if (run.status === 'running') el.headerRunStatusText.textContent = 'النشر: جاري الآن';
  else if (run.status === 'paused') el.headerRunStatusText.textContent = `النشر: متوقف مؤقتًا (${run.pauseReason || ''})`;
  else el.headerRunStatusText.textContent = 'النشر: خامل';

  // Dashboard card badges
  el.dashRunStatusBadge.className = `badge badge-${run.status}`;
  if (run.status === 'running') el.dashRunStatusBadge.textContent = 'قيد التشغيل 🚀';
  else if (run.status === 'paused') el.dashRunStatusBadge.textContent = `إيقاف مؤقت ⏸️`;
  else if (run.status === 'finished') el.dashRunStatusBadge.textContent = 'اكتمل الطابور 🎉';
  else el.dashRunStatusBadge.textContent = 'جاهز (خامل)';

  if (run.currentStage && run.status === 'running') {
    el.dashCurrentStageBadge.textContent = run.currentStage;
    el.dashCurrentStageBadge.classList.remove('hidden');
  } else {
    el.dashCurrentStageBadge.classList.add('hidden');
  }

  // Active group & Progress
  const items = run.items || [];
  const total = items.length;
  const processed = run.processed || 0;
  const currentItem = items.find((i) => i.status === 'posting') || items.find((i) => i.status === 'pending');

  if (currentItem && run.status === 'running') {
    el.dashCurrentGroupName.textContent = `جاري العمل على: "${currentItem.name}" (${processed + 1} من ${total})`;
  } else if (run.status === 'finished') {
    el.dashCurrentGroupName.textContent = `اكتمل النشر على جميع المجموعات (${total} مجموعة)`;
  } else if (run.status === 'paused') {
    el.dashCurrentGroupName.textContent = `متوقف مؤقتًا عند المجموعة ${processed} من ${total}`;
  } else {
    el.dashCurrentGroupName.textContent = 'لا توجد عملية نشر جارية حالياً';
  }

  const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
  el.dashProgressPercent.textContent = `${percent}%`;
  el.dashProgressBarFill.style.width = `${percent}%`;

  // Mini stats (Two post statuses only: تم النشر & كانسل)
  const verifyPosts = Boolean(appSettings && appSettings.verifyPosts);
  const { posted, canceled, remaining } = summarizeRunItems(items, verifyPosts);

  el.dashStatVerified.textContent = posted;
  el.dashStatFailed.textContent = canceled;
  el.dashStatRemaining.textContent = remaining;

  // Buttons visibility
  if (run.status === 'running') {
    el.dashBtnPause.classList.remove('hidden');
    el.dashBtnResume.classList.add('hidden');
    el.dashBtnSkip.classList.remove('hidden');
    el.dashBtnStop.classList.remove('hidden');
  } else if (run.status === 'paused') {
    el.dashBtnPause.classList.add('hidden');
    el.dashBtnResume.classList.remove('hidden');
    el.dashBtnSkip.classList.remove('hidden');
    el.dashBtnStop.classList.remove('hidden');
  } else {
    el.dashBtnPause.classList.add('hidden');
    el.dashBtnResume.classList.add('hidden');
    el.dashBtnSkip.classList.add('hidden');
    el.dashBtnStop.classList.add('hidden');
  }

  // Countdown from run.waiting (Part E.3)
  clearInterval(liveCountdownInterval);
  const waitingUntil = (run.waiting && run.waiting.until) ? run.waiting.until : run.nextRunAt;

  if (waitingUntil && waitingUntil > Date.now()) {
    el.dashCountdownTimer.classList.remove('hidden');
    const tick = () => {
      const diffSec = Math.max(0, Math.ceil((waitingUntil - Date.now()) / 1000));
      const mm = String(Math.floor(diffSec / 60)).padStart(2, '0');
      const ss = String(diffSec % 60).padStart(2, '0');
      el.dashCountdownTimer.textContent = `بانتظار الجروب التالي بعد: ${mm}:${ss}`;
      if (diffSec <= 0) {
        clearInterval(liveCountdownInterval);
        el.dashCountdownTimer.classList.add('hidden');
      }
    };
    tick();
    liveCountdownInterval = setInterval(tick, 1000);
  } else {
    el.dashCountdownTimer.classList.add('hidden');
  }

  // Render recent results table
  renderDashboardResults(items);
}

function renderDashboardResults(items = []) {
  if (items.length === 0) {
    el.dashResultsTbody.innerHTML = `
      <tr class="empty-row">
        <td colspan="4" class="text-center text-muted">لا توجد نتائج مسجلة حتى الآن</td>
      </tr>
    `;
    return;
  }

  const verifyPosts = Boolean(appSettings && appSettings.verifyPosts);

  el.dashResultsTbody.innerHTML = items.slice().reverse().map((item) => {
    let statusBadge = '<span class="badge badge-subtle">قيد الانتظار</span>';
    if (item.status === 'posting') statusBadge = '<span class="badge badge-warning">جاري النشر الآن... ⏳</span>';
    else if (isPostedStatus(item.status, verifyPosts)) statusBadge = '<span class="badge badge-success">تم النشر ✓</span>';
    else if (item.status !== 'pending') statusBadge = '<span class="badge badge-danger">كانسل ❌</span>';

    const timeStr = item.ts ? new Date(item.ts).toLocaleTimeString('ar-EG') : '-';
    const note = item.error ? `<span class="text-danger text-xs">${escapeHtml(item.error)}</span>` : (item.resolvedText ? `<span class="text-muted text-xs">${escapeHtml(item.resolvedText.slice(0, 60))}...</span>` : '-');

    return `
      <tr>
        <td><strong>${escapeHtml(item.name || item.id)}</strong></td>
        <td>${statusBadge}</td>
        <td><small class="text-muted">${timeStr}</small></td>
        <td>${note}</td>
      </tr>
    `;
  }).join('');
}

// ========================================================
// TAB 2: GROUPS & EXCLUDED GROUPS CONTROLLER
// ========================================================
function setupGroupsEvents() {
  el.groupSearchInput.addEventListener('input', () => {
    el.groupSearchClear.classList.toggle('hidden', !el.groupSearchInput.value);
    renderGroupsTable();
  });

  el.groupSearchClear.addEventListener('click', () => {
    el.groupSearchInput.value = '';
    el.groupSearchClear.classList.add('hidden');
    renderGroupsTable();
  });

  el.groupListFilter.addEventListener('change', renderGroupsTable);
  el.groupStatusFilter.addEventListener('change', renderGroupsTable);

  el.btnFetchGroups.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: "START_FETCH_GROUPS" });
  });

  el.btnCreateList.addEventListener('click', async () => {
    const name = el.newListNameInput.value.trim();
    if (!name) return;
    await storage.createList(name);
    el.newListNameInput.value = '';
    allLists = await storage.getLists();
    renderNamedListsBar();
  });

  el.thSelectAllCheckbox.addEventListener('change', () => {
    const checked = el.thSelectAllCheckbox.checked;
    const displayed = getFilteredGroups();
    for (const g of displayed) {
      g.selected = checked;
    }
    storage.saveGroups(allGroups);
    renderGroupsTable();
  });

  el.btnSelectAllGroups.addEventListener('click', () => {
    allGroups.forEach((g) => { g.selected = true; });
    storage.saveGroups(allGroups);
    renderGroupsTable();
  });

  el.btnDeselectAllGroups.addEventListener('click', () => {
    allGroups.forEach((g) => { g.selected = false; });
    storage.saveGroups(allGroups);
    renderGroupsTable();
  });

  el.btnInvertSelection.addEventListener('click', () => {
    allGroups.forEach((g) => { g.selected = !g.selected; });
    storage.saveGroups(allGroups);
    renderGroupsTable();
  });

  el.btnSelectVisibleOnly.addEventListener('click', () => {
    const visible = getFilteredGroups();
    const visibleIds = new Set(visible.map((g) => g.id));
    allGroups.forEach((g) => {
      g.selected = visibleIds.has(g.id);
    });
    storage.saveGroups(allGroups);
    renderGroupsTable();
  });

  el.btnBulkAssignList.addEventListener('click', () => {
    const listId = el.bulkAssignListSelect.value;
    if (!listId) return;
    const selected = allGroups.filter((g) => g.selected);
    selected.forEach((g) => {
      if (!Array.isArray(g.listIds)) g.listIds = [];
      if (!g.listIds.includes(listId)) g.listIds.push(listId);
    });
    storage.saveGroups(allGroups);
    renderGroupsTable();
  });

  el.btnBulkRemoveList.addEventListener('click', () => {
    const listId = el.bulkRemoveListSelect.value;
    if (!listId) return;
    const selected = allGroups.filter((g) => g.selected);
    selected.forEach((g) => {
      if (Array.isArray(g.listIds)) {
        g.listIds = g.listIds.filter((id) => id !== listId);
      }
    });
    storage.saveGroups(allGroups);
    renderGroupsTable();
  });

  el.btnBulkDeleteGroups.addEventListener('click', () => {
    const selected = allGroups.filter((g) => g.selected);
    if (selected.length === 0) return;
    if (confirm(`هل أنت متأكد من حذف ${selected.length} مجموعة نهائياً؟`)) {
      const selectedIds = new Set(selected.map((g) => g.id));
      allGroups = allGroups.filter((g) => !selectedIds.has(g.id));
      storage.saveGroups(allGroups);
      renderGroupsTable();
    }
  });

  // Restore All Excluded Groups (Part C.4)
  el.btnRestoreAllExcluded.addEventListener('click', async () => {
    if (allExcludedGroups.length === 0) return;
    if (confirm(`هل أنت متأكد من استعادة جميع المجموعات المستبعدة (${allExcludedGroups.length}) إلى قائمة المجموعات النشطة؟`)) {
      await storage.restoreAllExcludedGroups();
      await loadAllData();
    }
  });
}

function getFilteredGroups() {
  const q = el.groupSearchInput.value.toLowerCase().trim();
  const listFilter = el.groupListFilter.value;
  const statusFilter = el.groupStatusFilter.value;

  return allGroups.filter((g) => {
    if (q) {
      const name = (g.name || '').toLowerCase();
      const url = (g.url || '').toLowerCase();
      if (!name.includes(q) && !url.includes(q)) return false;
    }

    if (listFilter !== 'all') {
      if (!Array.isArray(g.listIds) || !g.listIds.includes(listFilter)) return false;
    }

    if (statusFilter === 'selected' && !g.selected) return false;
    if (statusFilter === 'unselected' && g.selected) return false;
    if (statusFilter === 'override' && (!g.override || g.override.delayMultiplier === 1)) return false;

    return true;
  });
}

function renderGroupsTable() {
  const displayed = getFilteredGroups();
  const selectedCount = allGroups.filter((g) => g.selected).length;

  el.groupsDisplayedCount.textContent = displayed.length;
  el.groupsTotalCount.textContent = allGroups.length;
  el.groupsSelectedCount.textContent = selectedCount;

  if (displayed.length === 0) {
    el.groupsTableTbody.innerHTML = `
      <tr class="empty-row">
        <td colspan="7" class="text-center text-muted">لا توجد مجموعات مطابقة للتصفية الحالية.</td>
      </tr>
    `;
    return;
  }

  el.groupsTableTbody.innerHTML = displayed.map((group) => {
    const isChecked = group.selected ? 'checked' : '';
    const lastPosted = group.lastPostedAt ? new Date(group.lastPostedAt).toLocaleDateString('ar-EG') : 'لم ينشر';
    const total = group.totalPosts || 0;
    const multiplier = (group.override && group.override.delayMultiplier !== 1) ? `x${group.override.delayMultiplier}` : '1x';

    const groupLists = (group.listIds || []).map((lid) => {
      const found = allLists.find((l) => l.id === lid);
      return found ? `<span class="badge badge-list-tag">${escapeHtml(found.name)}</span>` : '';
    }).join(' ');

    return `
      <tr data-group-id="${escapeHtml(group.id)}">
        <td><input type="checkbox" class="group-select-checkbox" data-group-id="${escapeHtml(group.id)}" ${isChecked}></td>
        <td>
          <a href="${escapeHtml(group.url)}" target="_blank" class="group-table-title" title="${escapeHtml(group.name)}">
            ${escapeHtml(group.name)}
          </a>
        </td>
        <td>${groupLists || '<span class="text-muted text-xs">عام</span>'}</td>
        <td><small class="text-muted">${lastPosted}</small></td>
        <td><small>${total}</small></td>
        <td><span class="badge badge-subtle">${multiplier}</span></td>
        <td>
          <button class="btn btn-xs btn-outline btn-test-single" data-group-id="${escapeHtml(group.id)}" title="تجربة شبه تلقائية على هذا الجروب">🧪 تجربة</button>
        </td>
      </tr>
    `;
  }).join('');

  // Row checkbox events
  el.groupsTableTbody.querySelectorAll('.group-select-checkbox').forEach((chk) => {
    chk.addEventListener('change', () => {
      const g = allGroups.find((grp) => grp.id === chk.dataset.groupId);
      if (g) {
        g.selected = chk.checked;
        storage.saveGroups(allGroups);
        updateSelectedCountsBadge();
      }
    });
  });

  // Single test events
  el.groupsTableTbody.querySelectorAll('.btn-test-single').forEach((btn) => {
    btn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: "START_SINGLE_TEST", groupId: btn.dataset.groupId });
    });
  });
}

function renderExcludedGroups() {
  el.excludedGroupsCount.textContent = allExcludedGroups.length;

  if (allExcludedGroups.length === 0) {
    el.excludedGroupsTbody.innerHTML = `
      <tr class="empty-row">
        <td colspan="5" class="text-center text-muted">لا توجد مجموعات مستبعدة حالياً. (تُستبعد المجموعات التي تتطلب موافقة الأدمن تلقائيًا عند النشر).</td>
      </tr>
    `;
    return;
  }

  el.excludedGroupsTbody.innerHTML = allExcludedGroups.slice().reverse().map((item) => {
    const dateStr = item.ts ? new Date(item.ts).toLocaleDateString('ar-EG') : '-';
    let reasonBadge = `<span class="badge badge-warning">${escapeHtml(item.reason || 'مستبعدة')}</span>`;
    if (item.reason === "النشر للأدمن فقط") reasonBadge = `<span class="badge badge-danger">النشر للأدمن فقط</span>`;
    else if (item.reason === "مش عضو") reasonBadge = `<span class="badge badge-subtle">مش عضو</span>`;

    return `
      <tr>
        <td><strong>${escapeHtml(item.name || item.id)}</strong></td>
        <td>${reasonBadge}</td>
        <td><small class="text-muted">${dateStr}</small></td>
        <td>
          <a href="${escapeHtml(item.url)}" target="_blank" class="text-xs text-primary" style="word-break: break-all;">
            ${escapeHtml(item.url ? item.url.slice(0, 45) + '...' : '')}
          </a>
        </td>
        <td>
          <button class="btn btn-xs btn-outline btn-restore-single" data-group-id="${escapeHtml(item.id)}">
            🔄 استعادة
          </button>
        </td>
      </tr>
    `;
  }).join('');

  el.excludedGroupsTbody.querySelectorAll('.btn-restore-single').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await storage.restoreExcludedGroup(btn.dataset.groupId);
      await loadAllData();
    });
  });
}

function renderNamedListsBar() {
  // Update select options in filters
  el.groupListFilter.innerHTML = '<option value="all">جميع القوائم</option>' +
    allLists.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join('');

  el.bulkAssignListSelect.innerHTML = '<option value="">-- إضافة لقائمة --</option>' +
    allLists.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join('');

  el.bulkRemoveListSelect.innerHTML = '<option value="">-- إزالة من قائمة --</option>' +
    allLists.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join('');

  // Render chips
  el.namedListsTagsContainer.innerHTML = allLists.map((l) => {
    const count = allGroups.filter((g) => Array.isArray(g.listIds) && g.listIds.includes(l.id)).length;
    return `
      <div class="list-chip" data-list-id="${escapeHtml(l.id)}">
        <span class="chip-name">${escapeHtml(l.name)} (${count})</span>
        <button class="btn-delete-chip" data-delete-list="${escapeHtml(l.id)}" title="حذف القائمة">✕</button>
      </div>
    `;
  }).join('');

  el.namedListsTagsContainer.querySelectorAll('.btn-delete-chip').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.deleteList;
      if (confirm("هل تريد حذف هذه القائمة؟ (لن يتم حذف المجموعات نفسها)")) {
        await storage.deleteList(id);
        allLists = await storage.getLists();
        renderNamedListsBar();
        renderGroupsTable();
      }
    });
  });
}

function updateSelectedCountsBadge() {
  const selectedCount = allGroups.filter((g) => g.selected).length;
  el.groupsSelectedCount.textContent = selectedCount;
  updateLiveDelayPreview();
}

// ========================================================
// TAB 3: POSTS LIBRARY & IMAGES
// ========================================================
function setupPostsEvents() {
  el.btnCreatePost.addEventListener('click', () => {
    openPostModal();
  });

  el.postModalTextInput.addEventListener('input', () => {
    el.postModalCharCount.textContent = el.postModalTextInput.value.length;
  });

  el.btnPreviewSpintaxInsideModal.addEventListener('click', () => {
    const text = el.postModalTextInput.value;
    openSpintaxModal(text);
  });

  el.btnSavePostModal.addEventListener('click', async () => {
    const id = el.postModalId.value;
    const title = el.postModalTitleInput.value.trim() || 'منشور بدون عنوان';
    const text = el.postModalTextInput.value;

    if (id) {
      await storage.updatePost(id, { title, text });
    } else {
      await storage.createPost({ title, text });
    }

    closeModal('postModal');
    allPosts = await storage.getPosts();
    renderPostsView();
  });

  el.imageUploadInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      if (allImages.length >= 5) break;
      const reader = new FileReader();
      reader.onload = async (evt) => {
        try {
          await storage.addImage({
            name: file.name,
            size: file.size,
            dataUrl: evt.target.result
          });
          allImages = await storage.getImages();
          renderImagesLibrary();
        } catch (err) {
          alert(err.message);
        }
      };
      reader.readAsDataURL(file);
    }
    el.imageUploadInput.value = '';
  });
}

function renderPostsView() {
  el.postsTotalCount.textContent = allPosts.length;

  el.postsCardsContainer.innerHTML = allPosts.map((post) => {
    const isDraft = post.id === 'draft_post';
    const preview = post.text ? escapeHtml(post.text.slice(0, 150)) + (post.text.length > 150 ? '...' : '') : '<span class="text-muted">لا يوجد نص</span>';

    return `
      <div class="post-card ${isDraft ? 'border-primary' : ''}">
        <div class="post-card-header flex justify-between items-center mb-2">
          <strong>${escapeHtml(post.title)}</strong>
          ${isDraft ? '<span class="badge badge-primary">مسودة Popup</span>' : ''}
        </div>
        <div class="post-card-body text-sm mb-3">
          ${preview}
        </div>
        <div class="post-card-footer flex justify-between">
          <button class="btn btn-xs btn-outline btn-edit-post" data-post-id="${escapeHtml(post.id)}">✏️ تعديل</button>
          ${!isDraft ? `<button class="btn btn-xs btn-danger-outline btn-delete-post" data-post-id="${escapeHtml(post.id)}">🗑️ حذف</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  el.postsCardsContainer.querySelectorAll('.btn-edit-post').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = allPosts.find((post) => post.id === btn.dataset.postId);
      if (p) openPostModal(p);
    });
  });

  el.postsCardsContainer.querySelectorAll('.btn-delete-post').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (confirm("هل تريد حذف هذا المنشور؟")) {
        await storage.deletePost(btn.dataset.postId);
        allPosts = await storage.getPosts();
        renderPostsView();
      }
    });
  });

  renderImagesLibrary();
}

function renderImagesLibrary() {
  el.imagesCount.textContent = allImages.length;

  if (allImages.length === 0) {
    el.imagesLibraryGrid.innerHTML = `
      <div class="text-muted text-xs p-3 text-center">لا توجد صور مرفقة حالياً. يمكنك رفع حتى 5 صور لاستخدامها في النشر.</div>
    `;
    return;
  }

  el.imagesLibraryGrid.innerHTML = allImages.map((img) => `
    <div class="image-thumb-card" style="position: relative; display: inline-block; margin: 4px;">
      <img src="${img.dataUrl}" style="width: 80px; height: 80px; object-fit: cover; border-radius: 6px; border: 1px solid #cbd5e1;">
      <button class="btn-delete-img" data-img-id="${img.id}" style="position: absolute; top: 2px; right: 2px; background: rgba(0,0,0,0.6); color: white; border: none; border-radius: 50%; width: 20px; height: 20px; font-size: 11px; cursor: pointer;">✕</button>
    </div>
  `).join('');

  el.imagesLibraryGrid.querySelectorAll('.btn-delete-img').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await storage.removeImage(btn.dataset.imgId);
      allImages = await storage.getImages();
      renderImagesLibrary();
    });
  });
}

function openPostModal(post = null) {
  if (post) {
    el.postModalTitle.textContent = "تعديل المنشور";
    el.postModalId.value = post.id;
    el.postModalTitleInput.value = post.title || '';
    el.postModalTextInput.value = post.text || '';
  } else {
    el.postModalTitle.textContent = "إنشاء منشور جديد";
    el.postModalId.value = '';
    el.postModalTitleInput.value = '';
    el.postModalTextInput.value = '';
  }
  el.postModalCharCount.textContent = el.postModalTextInput.value.length;
  openModal('postModal');
}

function openSpintaxModal(text) {
  if (!text || !text.includes('{')) {
    alert("يرجى كتابة نص يحتوي على Spintax بصيغة {خيار 1|خيار 2} للمعاينة.");
    return;
  }

  const samples = [];
  for (let i = 0; i < 3; i++) {
    samples.push(storage.resolveSpintax(text));
  }

  el.spintaxModalVariants.innerHTML = samples.map((s, idx) => `
    <div class="spintax-sample-item p-2 mb-2 bg-white rounded border">
      <strong class="text-xs text-primary mb-1 block">نموذج ${idx + 1}:</strong>
      <p class="text-sm">${escapeHtml(s)}</p>
    </div>
  `).join('');

  openModal('spintaxModal');
}

// ========================================================
// TAB 4: SETTINGS CONTROLLER (Part B & G)
// ========================================================
function syncOptionsCumulativeInputsState() {
  const isCum = Boolean(el.settingCumulativeDelayEnabled && el.settingCumulativeDelayEnabled.checked);
  if (el.settingAddMinSec) el.settingAddMinSec.disabled = !isCum;
  if (el.settingAddMaxSec) el.settingAddMaxSec.disabled = !isCum;
  if (el.groupAddMinSecWrap) el.groupAddMinSecWrap.style.opacity = isCum ? '1' : '0.45';
  if (el.groupAddMaxSecWrap) el.groupAddMaxSecWrap.style.opacity = isCum ? '1' : '0.45';
}

function setupSettingsEvents() {
  // Input changes update live preview
  el.settingBaseDelaySec.addEventListener('input', updateLiveDelayPreview);
  el.settingAddMinSec.addEventListener('input', updateLiveDelayPreview);
  el.settingAddMaxSec.addEventListener('input', updateLiveDelayPreview);

  if (el.settingCumulativeDelayEnabled) {
    el.settingCumulativeDelayEnabled.addEventListener('change', async () => {
      syncOptionsCumulativeInputsState();
      updateLiveDelayPreview();
      appSettings = await storage.saveSettings({
        ...appSettings,
        cumulativeDelayEnabled: el.settingCumulativeDelayEnabled.checked
      });
    });
  }

  el.btnRerollPreview.addEventListener('click', () => {
    updateLiveDelayPreview();
  });

  el.btnSaveSettings.addEventListener('click', async () => {
    const base = Math.max(1, Math.round(Number(el.settingBaseDelaySec.value) || 90));
    let min = Math.max(0, Math.round((Number(el.settingAddMinSec.value) || 0) * 10) / 10);
    let max = Math.max(0, Math.round((Number(el.settingAddMaxSec.value) || 0) * 10) / 10);
    if (min > max) {
      const t = min;
      min = max;
      max = t;
    }

    const newSettings = {
      cumulativeDelayEnabled: Boolean(el.settingCumulativeDelayEnabled && el.settingCumulativeDelayEnabled.checked),
      baseDelaySec: base,
      addMinSec: min,
      addMaxSec: max,
      mode: el.settingMode.value,
      imageMode: el.settingImageMode.value,
      templateRotation: el.settingTemplateRotation.value,
      stripMarkdown: el.settingStripMarkdown.checked,
      allowTextOnlyFallback: el.settingAllowTextOnlyFallback.checked,
      spintaxEnabled: el.settingSpintaxEnabled.checked,
      shuffleOrder: el.settingShuffleOrder.checked,
      verifyPosts: el.settingVerifyPosts.checked
    };

    appSettings = await storage.saveSettings(newSettings);
    renderSettingsForm();
    alert("تم حفظ الإعدادات بنجاح ✓");
  });
}

function renderSettingsForm() {
  if (el.settingCumulativeDelayEnabled) {
    el.settingCumulativeDelayEnabled.checked = Boolean(appSettings.cumulativeDelayEnabled);
  }
  el.settingBaseDelaySec.value = appSettings.baseDelaySec ?? 90;
  el.settingAddMinSec.value = appSettings.addMinSec ?? 1;
  el.settingAddMaxSec.value = appSettings.addMaxSec ?? 10;

  el.settingMode.value = appSettings.mode || 'auto';
  el.settingImageMode.value = appSettings.imageMode || 'all';
  el.settingTemplateRotation.value = appSettings.templateRotation || 'none';

  el.settingStripMarkdown.checked = appSettings.stripMarkdown !== false;
  el.settingAllowTextOnlyFallback.checked = appSettings.allowTextOnlyFallback !== false;
  el.settingSpintaxEnabled.checked = appSettings.spintaxEnabled !== false;
  el.settingShuffleOrder.checked = Boolean(appSettings.shuffleOrder);
  el.settingVerifyPosts.checked = Boolean(appSettings.verifyPosts);

  syncOptionsCumulativeInputsState();
  updateLiveDelayPreview();
}

function updateLiveDelayPreview() {
  const isCum = Boolean(el.settingCumulativeDelayEnabled && el.settingCumulativeDelayEnabled.checked);
  const base = Math.max(1, Number(el.settingBaseDelaySec.value) || 90);
  const min = Math.max(0, Number(el.settingAddMinSec.value) || 0);
  const max = Math.max(min, Number(el.settingAddMaxSec.value) || min);
  const selectedCount = allGroups.filter((g) => g.selected).length;

  const preview = generateDelayPreview(base, min, max, 8, selectedCount, isCum);

  el.previewSampleWaitsStrip.textContent = preview.sampleWaits.map((w) => `${w}s`).join(' → ');
  el.previewAvgAdd.textContent = preview.avgAdd;
  el.previewGroupCount.textContent = selectedCount;
  el.previewEstTotal.textContent = preview.estimatedTotalFormatted;
}

// ========================================================
// TAB 5: LOGS & RUN HISTORY CONTROLLER
// ========================================================
function setupLogsEvents() {
  el.btnSubtabEventLogs.addEventListener('click', () => {
    currentLogsSubtab = 'eventLogs';
    el.btnSubtabEventLogs.className = 'btn btn-sm btn-primary';
    el.btnSubtabRunHistory.className = 'btn btn-sm btn-outline';
    el.logsPaneEventLogs.classList.remove('hidden');
    el.logsPaneRunHistory.classList.add('hidden');
    el.eventLogsControls.classList.remove('hidden');
    renderEventLogsFeed();
  });

  el.btnSubtabRunHistory.addEventListener('click', () => {
    currentLogsSubtab = 'runHistory';
    el.btnSubtabEventLogs.className = 'btn btn-sm btn-outline';
    el.btnSubtabRunHistory.className = 'btn btn-sm btn-primary';
    el.logsPaneEventLogs.classList.add('hidden');
    el.logsPaneRunHistory.classList.remove('hidden');
    el.eventLogsControls.classList.add('hidden');
    renderRunHistoryFeed();
  });

  el.logTypeFilter.addEventListener('change', renderEventLogsFeed);
  el.logSearchInput.addEventListener('input', renderEventLogsFeed);

  el.btnCopyLast50Logs.addEventListener('click', () => {
    const recent = allLogs.slice(-50).map((l) => `[${new Date(l.time).toLocaleTimeString()}] [${l.type}] ${l.message}`).join('\n');
    navigator.clipboard.writeText(recent).then(() => alert("تم نسخ آخر 50 سجل للحافظة ✓"));
  });

  el.btnExportLogsCSV.addEventListener('click', async () => {
    const csv = await storage.exportLogsCSV();
    downloadBlob(csv, `fbgp-logs-${Date.now()}.csv`, 'text/csv');
  });

  el.btnExportLogsJSON.addEventListener('click', async () => {
    const json = await storage.exportLogsJSON();
    downloadBlob(json, `fbgp-logs-${Date.now()}.json`, 'application/json');
  });

  el.btnClearLogs.addEventListener('click', async () => {
    if (confirm("هل أنت متأكد من مسح جميع السجلات؟")) {
      await storage.clearLogs();
      allLogs = [];
      renderEventLogsFeed();
    }
  });
}

function renderLogsView() {
  if (currentLogsSubtab === 'eventLogs') {
    renderEventLogsFeed();
  } else {
    renderRunHistoryFeed();
  }
}

function renderEventLogsFeed() {
  const filterType = el.logTypeFilter.value;
  const q = el.logSearchInput.value.toLowerCase().trim();

  const filtered = allLogs.filter((l) => {
    if (filterType !== 'all' && l.type !== filterType) return false;
    if (q) {
      const msg = (l.message || '').toLowerCase();
      const det = (l.details || '').toLowerCase();
      if (!msg.includes(q) && !det.includes(q)) return false;
    }
    return true;
  });

  el.logsTotalLinesCount.textContent = filtered.length;

  if (filtered.length === 0) {
    el.eventLogsFeedContainer.innerHTML = `
      <div class="empty-state-box">
        <span class="empty-icon">📜</span>
        <p class="empty-title">لا توجد سجلات مطابقة</p>
      </div>
    `;
    return;
  }

  el.eventLogsFeedContainer.innerHTML = filtered.slice(-200).reverse().map((l) => {
    const timeStr = new Date(l.time).toLocaleTimeString('ar-EG');
    const badgeClass = l.type === 'error' ? 'badge-danger' : (l.type === 'warn' ? 'badge-warning' : (l.type === 'success' ? 'badge-success' : 'badge-subtle'));

    return `
      <div class="log-entry ${l.type}" style="padding: 6px 12px; border-bottom: 1px solid #f1f5f9; font-size: 13px;">
        <span class="text-muted text-xs" style="margin-left: 8px;">${timeStr}</span>
        <span class="badge ${badgeClass}" style="margin-left: 8px;">${l.type}</span>
        <span>${escapeHtml(l.message)}</span>
        ${l.details ? `<pre style="background: #f8fafc; padding: 4px; font-size: 11px; margin-top: 4px; overflow-x: auto;">${escapeHtml(l.details)}</pre>` : ''}
      </div>
    `;
  }).join('');
}

function renderRunHistoryFeed() {
  el.runHistoryCountBadge.textContent = `${allRunHistory.length} جلسة`;

  if (allRunHistory.length === 0) {
    el.runHistoryListContainer.innerHTML = `
      <div class="empty-state-box">
        <span class="empty-icon">📊</span>
        <p class="empty-title">لا توجد جلسات نشر سابقة مسجلة</p>
      </div>
    `;
    return;
  }

  el.runHistoryListContainer.innerHTML = allRunHistory.slice().reverse().map((run) => {
    const startDate = new Date(run.startedAt).toLocaleString('ar-EG');
    const durationMin = Math.round(((run.endedAt || run.startedAt) - run.startedAt) / 60000);

    return `
      <div class="run-history-card p-3 mb-3 bg-white rounded border">
        <div class="flex justify-between items-center mb-2">
          <strong>طابور نشر (${escapeHtml(run.mode || 'auto')})</strong>
          <span class="text-xs text-muted">${startDate} (${durationMin} دقيقة)</span>
        </div>
        <div class="flex gap-2 text-xs">
          <span class="badge badge-success">تم النشر: ${run.postedCount || 0}</span>
          <span class="badge badge-danger">كانسل: ${run.canceledCount ?? ((run.failedCount || 0) + (run.pendingCount || 0) + (run.skippedCount || 0))}</span>
        </div>
      </div>
    `;
  }).join('');
}

// ========================================================
// START RUN CONFIRMATION MODAL (Part B.6)
// ========================================================
function setupModalEvents() {
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modalId = btn.dataset.closeModal;
      if (modalId) closeModal(modalId);
    });
  });

  el.btnConfirmStartManualRun.addEventListener('click', () => {
    const mode = el.manualRunModeSelect.value;
    closeModal('manualRunModal');
    chrome.runtime.sendMessage({
      type: "START_QUEUE",
      mode
    });
    switchTab('dashboard');
  });
}

function openManualRunModal() {
  const selectedCount = allGroups.filter((g) => g.selected).length;
  if (selectedCount === 0) {
    alert("لم تقم بتحديد أي مجموعات للنشر عليها! يرجى تحديد مجموعة واحدة على الأقل من تبويب 'الجروبات'.");
    return;
  }

  const base = Number(appSettings.baseDelaySec) || 90;
  const min = Number(appSettings.addMinSec) || 1;
  const max = Number(appSettings.addMaxSec) || 10;
  const cumulativeEnabled = Boolean(appSettings.cumulativeDelayEnabled);

  const preview = generateDelayPreview(base, min, max, 1, selectedCount, cumulativeEnabled);

  // Start confirmation shows ONLY: number of groups, estimated total time, mode (Part B.6)
  el.preflightTargetCount.textContent = `${selectedCount} مجموعة`;
  el.preflightEstTime.textContent = preview.estimatedTotalFormatted;
  el.manualRunModeSelect.value = appSettings.mode || 'auto';

  openModal('manualRunModal');
}

function openModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.remove('hidden');
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.add('hidden');
}

// ========================================================
// UTILS
// ========================================================
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function downloadBlob(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
