// popup.js - Controller for FB Group Poster Popup (Phase 6 Simplified)

import * as storage from './lib/storage.js';
import * as groupFilter from './lib/group-filter.js';
import {
  generateDelayPreview,
  calculateTotalEstimatedTime,
  formatDurationArabic
} from './lib/delays.js';
import { mergeWithDefaults } from './lib/settings-schema.js';
import { summarizeRunItems, isPostedStatus } from './lib/constants.js';

// DOM Elements
const blockAlertBanner = document.getElementById('blockAlertBanner');
const blockAlertMsg = document.getElementById('blockAlertMsg');
const fetchGroupsBtn = document.getElementById('fetchGroupsBtn');
const fetchBtnText = document.getElementById('fetchBtnText');

// Progress & Status Elements
const queueStatusBadge = document.getElementById('queueStatusBadge');
const currentPostingStage = document.getElementById('currentPostingStage');
const countdownTimer = document.getElementById('countdownTimer');
const currentPostingGroup = document.getElementById('currentPostingGroup');
const progressPercentText = document.getElementById('progressPercentText');
const progressBarFill = document.getElementById('progressBarFill');

// Mini Stats Pills
const statVerified = document.getElementById('statVerified');
const statFailed = document.getElementById('statFailed');
const statRemaining = document.getElementById('statRemaining');

// Queue Control Buttons
const startQueueBtn = document.getElementById('startQueueBtn');
const startQueueBtnText = document.getElementById('startQueueBtnText');
const pauseQueueBtn = document.getElementById('pauseQueueBtn');
const resumeQueueBtn = document.getElementById('resumeQueueBtn');
const stopQueueBtn = document.getElementById('stopQueueBtn');

// Draft & Post Elements
const postDraftText = document.getElementById('postDraftText');
const draftCharCount = document.getElementById('draftCharCount');
const previewSpintaxBtn = document.getElementById('previewSpintaxBtn');
const spintaxPreviewBox = document.getElementById('spintaxPreviewBox');
const closeSpintaxPreviewBtn = document.getElementById('closeSpintaxPreviewBtn');
const spintaxVariantsList = document.getElementById('spintaxVariantsList');

const imageFileInput = document.getElementById('imageFileInput');
const attachedImagesCount = document.getElementById('attachedImagesCount');
const imageThumbnailsList = document.getElementById('imageThumbnailsList');

// Single Group Test Elements
const testPostBtn = document.getElementById('testPostBtn');
const postStatusBox = document.getElementById('postStatusBox');
const postStatusDot = document.getElementById('postStatusDot');
const postStatusText = document.getElementById('postStatusText');

// Filter & Selection Elements
const filterKeywordsInput = document.getElementById('filterKeywordsInput');
const filterMatchMode = document.getElementById('filterMatchMode');
const filterExcludeInput = document.getElementById('filterExcludeInput');
const filterCountInput = document.getElementById('filterCountInput');
const filterCountMode = document.getElementById('filterCountMode');
const filterMatchCount = document.getElementById('filterMatchCount');

const btnSelectMatchedAdd = document.getElementById('btnSelectMatchedAdd');
const btnSelectMatchedReplace = document.getElementById('btnSelectMatchedReplace');
const btnDeselectMatched = document.getElementById('btnDeselectMatched');

// Groups List Elements
const popupSelectedGroupsCount = document.getElementById('popupSelectedGroupsCount');
const popupTotalGroupsCount = document.getElementById('popupTotalGroupsCount');
const selectAllGroupsBtn = document.getElementById('selectAllGroupsBtn');
const deselectAllGroupsBtn = document.getElementById('deselectAllGroupsBtn');
const invertSelectionBtn = document.getElementById('invertSelectionBtn');
const searchGroupsInput = document.getElementById('searchGroupsInput');
const groupsList = document.getElementById('groupsList');
const repairNamesRow = document.getElementById('repairNamesRow');
const repairNamesCount = document.getElementById('repairNamesCount');
const btnRepairNames = document.getElementById('btnRepairNames');

// Results Elements
const resultsSection = document.getElementById('resultsSection');
const resultsList = document.getElementById('resultsList');
const clearResultsBtn = document.getElementById('clearResultsBtn');

// Settings Elements (Phase 6 Simplified)
const settingCumulativeDelay = document.getElementById('settingCumulativeDelay');
const settingBaseDelay = document.getElementById('settingBaseDelay');
const settingAddMin = document.getElementById('settingAddMin');
const settingAddMax = document.getElementById('settingAddMax');
const popupAddMinWrap = document.getElementById('popupAddMinWrap');
const popupAddMaxWrap = document.getElementById('popupAddMaxWrap');
const btnRerollPopupPreview = document.getElementById('btnRerollPopupPreview');
const popupPreviewStrip = document.getElementById('popupPreviewStrip');
const popupPreviewSelectedCount = document.getElementById('popupPreviewSelectedCount');
const popupPreviewEstTotal = document.getElementById('popupPreviewEstTotal');
const settingStripMarkdown = document.getElementById('settingStripMarkdown');
const settingShuffleOrder = document.getElementById('settingShuffleOrder');
const settingVerifyPosts = document.getElementById('settingVerifyPosts');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');
const btnOpenDashboardFromPopup = document.getElementById('btnOpenDashboardFromPopup');
const btnOpenRunnerTab = document.getElementById('btnOpenRunnerTab');

// Logs Elements
const copyLogsBtn = document.getElementById('copyLogsBtn');
const clearLogsBtn = document.getElementById('clearLogsBtn');
const logsContainer = document.getElementById('logsContainer');

// State Variables
let allGroups = [];
let attachedImages = [];
let activeRun = { status: 'idle', items: [], processed: 0 };
let currentHistory = [];
let currentSettings = {};
let countdownTicker = null;
let matchedGroupIds = new Set();

// ========================================================
// INITIALIZATION
// ========================================================
document.addEventListener('DOMContentLoaded', async () => {
  await loadAllData();
  setupDraftEvents();
  setupQueueControls();
  setupSingleTest();
  setupSpintaxAndImages();
  setupFilterControls();
  setupGroupsListControls();
  setupSettingsControls();
  setupLogsControls();
  setupRuntimeListeners();
  startCountdownTicker();
});

// ========================================================
// DATA LOADING
// ========================================================
async function loadAllData() {
  const data = await chrome.storage.local.get([
    'draft',
    'groups',
    'run',
    'images',
    'settings',
    'history',
    'logs'
  ]);

  allGroups = Array.isArray(data.groups) ? data.groups : [];
  attachedImages = Array.isArray(data.images) ? data.images : [];
  activeRun = data.run || { status: 'idle', items: [], processed: 0 };
  currentHistory = Array.isArray(data.history) ? data.history : [];
  currentSettings = mergeWithDefaults(data.settings || {});

  // Restore draft
  if (data.draft && postDraftText) {
    postDraftText.value = data.draft;
    updateDraftCount();
  }

  // Restore attached images
  renderImageThumbnails();

  // Populate settings form
  populateSettingsForm(currentSettings);

  // Render groups list & update filters
  updateFilterMatching();
  renderGroupsList();

  // Render live run & results
  updateRunUI(activeRun);
  renderResultsList(activeRun);

  // Render logs
  renderLogs(data.logs || []);
}

// ========================================================
// RUN UI & STATS
// ========================================================
function updateRunUI(run) {
  const status = run.status || 'idle';

  // Check block alert banner
  if (status === 'paused' && run.pauseReason === 'BLOCK_SUSPECTED') {
    blockAlertBanner.classList.remove('hidden');
    if (run.items) {
      const failedItem = run.items.find((i) => i.error && i.error.includes('حظر'));
      if (failedItem) {
        blockAlertMsg.textContent = failedItem.error;
      }
    }
  } else {
    blockAlertBanner.classList.add('hidden');
  }

  // Status Badge
  const statusLabels = {
    idle: { text: 'جاهز (خامل)', cls: 'badge-idle' },
    running: { text: 'قيد النشر 🚀', cls: 'badge-running' },
    paused: { text: 'متوقف مؤقتًا ⏸', cls: 'badge-paused' },
    finished: { text: 'اكتمل الطابور ✓', cls: 'badge-success' },
    stopped: { text: 'تم الإلغاء ⏹', cls: 'badge-danger' }
  };
  const bInfo = statusLabels[status] || { text: status, cls: 'badge-idle' };
  queueStatusBadge.textContent = bInfo.text;
  queueStatusBadge.className = `badge ${bInfo.cls}`;

  if (btnOpenRunnerTab) {
    btnOpenRunnerTab.style.display = (status === 'running' || status === 'paused') ? 'inline-flex' : 'none';
  }

  // Stage Badge
  if (status === 'running' && run.currentStage) {
    currentPostingStage.textContent = run.currentStage;
    currentPostingStage.classList.remove('hidden');
  } else {
    currentPostingStage.classList.add('hidden');
  }

  // Progress Bar & Counts (Two post statuses only: تم النشر & كانسل)
  const items = Array.isArray(run.items) ? run.items : [];
  const total = items.length;
  const verifyPosts = Boolean(currentSettings && currentSettings.verifyPosts);
  const { posted, canceled, remaining } = summarizeRunItems(items, verifyPosts);
  const processed = run.processed || (total - remaining);

  const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
  progressBarFill.style.width = `${percent}%`;
  progressPercentText.textContent = `${percent}%`;

  if (status === 'running') {
    const cur = items.find((i) => i.status === 'posting') || items.find((i) => i.status === 'pending');
    currentPostingGroup.textContent = cur ? `جاري: ${cur.name} (${processed + 1}/${total})` : 'جاري المعالجة...';
  } else if (status === 'paused') {
    currentPostingGroup.textContent = `متوقف عند المجموعة ${processed} من ${total}`;
  } else if (status === 'finished') {
    currentPostingGroup.textContent = `اكتمل النشر على ${total} مجموعة`;
  } else {
    currentPostingGroup.textContent = 'لا توجد عملية نشر جارية';
  }

  statVerified.textContent = posted;
  statFailed.textContent = canceled;
  statRemaining.textContent = remaining;

  // Buttons toggle
  const isRunning = status === 'running';
  const isPaused = status === 'paused';

  startQueueBtn.classList.toggle('hidden', isRunning || isPaused);
  pauseQueueBtn.classList.toggle('hidden', !isRunning);
  resumeQueueBtn.classList.toggle('hidden', !isPaused);
  stopQueueBtn.classList.toggle('hidden', !(isRunning || isPaused));

  // Countdown timer visibility check
  const waitingUntil = run.waiting?.until || run.nextRunAt;
  if ((isRunning || isPaused) && waitingUntil && waitingUntil > Date.now()) {
    countdownTimer.classList.remove('hidden');
  } else {
    countdownTimer.classList.add('hidden');
  }

  updateSelectedCountDisplay();
}

function renderResultsList(run) {
  const items = Array.isArray(run?.items) ? run.items.filter((i) => i.status !== 'pending') : [];
  if (items.length === 0) {
    resultsSection.classList.add('hidden');
    resultsList.innerHTML = '';
    return;
  }

  resultsSection.classList.remove('hidden');
  const verifyPosts = Boolean(currentSettings && currentSettings.verifyPosts);

  resultsList.innerHTML = items.map((item) => {
    let badge = { text: '❌ كانسل', cls: 'failed' };
    if (item.status === 'posting') {
      badge = { text: '⏳ جاري النشر الآن...', cls: 'pending_approval' };
    } else if (isPostedStatus(item.status, verifyPosts)) {
      badge = { text: '✅ تم النشر', cls: 'posted_verified' };
    }
    const errMsg = item.error ? `<span class="text-xs text-danger" title="${escapeHtml(item.error)}"> (${escapeHtml(item.error.slice(0, 30))}...)</span>` : '';
    return `
      <div class="result-row">
        <span class="res-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
        <span class="res-badge ${badge.cls}">${badge.text}${errMsg}</span>
      </div>
    `;
  }).join('');
}

// ========================================================
// DRAFT SYNC & SPINTAX & IMAGES
// ========================================================
let draftDebounceTimer = null;

function setupDraftEvents() {
  postDraftText.addEventListener('input', () => {
    updateDraftCount();
    clearTimeout(draftDebounceTimer);
    draftDebounceTimer = setTimeout(async () => {
      await chrome.storage.local.set({ draft: postDraftText.value });
    }, 400);
  });
}

function updateDraftCount() {
  const len = (postDraftText.value || '').length;
  draftCharCount.textContent = `${len} حرف`;
}

function setupSpintaxAndImages() {
  previewSpintaxBtn.addEventListener('click', () => {
    const text = postDraftText.value;
    if (!text) {
      alert('يرجى كتابة نص المنشور لمعاينة Spintax');
      return;
    }

    const variants = [
      storage.resolveSpintax(text),
      storage.resolveSpintax(text),
      storage.resolveSpintax(text)
    ];

    spintaxVariantsList.innerHTML = variants.map((v, i) => `
      <div class="spintax-variant-item">
        <strong>#${i + 1}:</strong> ${escapeHtml(v)}
      </div>
    `).join('');

    spintaxPreviewBox.classList.remove('hidden');
  });

  closeSpintaxPreviewBtn.addEventListener('click', () => {
    spintaxPreviewBox.classList.add('hidden');
  });

  // Images upload
  imageFileInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    if (attachedImages.length + files.length > 5) {
      alert('الحد الأقصى للصور هو 5 صور.');
      return;
    }

    for (const f of files) {
      if (f.size > 5 * 1024 * 1024) {
        alert(`حجم الصورة ${f.name} يتجاوز 5 ميجابايت.`);
        continue;
      }
      const dataUrl = await readFileAsDataUrl(f);
      attachedImages.push({
        id: 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        name: f.name,
        type: f.type,
        dataUrl
      });
    }

    await chrome.storage.local.set({ images: attachedImages });
    renderImageThumbnails();
    imageFileInput.value = '';
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.readAsDataURL(file);
  });
}

function renderImageThumbnails() {
  attachedImagesCount.textContent = `${attachedImages.length} صور مرفقة`;
  if (attachedImages.length === 0) {
    imageThumbnailsList.innerHTML = '';
    return;
  }

  imageThumbnailsList.innerHTML = attachedImages.map((img, idx) => `
    <div class="thumb-item" title="${escapeHtml(img.name)}">
      <img src="${img.dataUrl}" alt="thumb">
      <button class="thumb-remove" data-index="${idx}">×</button>
    </div>
  `).join('');

  imageThumbnailsList.querySelectorAll('.thumb-remove').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      const idx = Number(e.currentTarget.getAttribute('data-index'));
      attachedImages.splice(idx, 1);
      await chrome.storage.local.set({ images: attachedImages });
      renderImageThumbnails();
    });
  });
}

// ========================================================
// QUEUE CONTROLS (Part B.6: Start Confirmation Dialog)
// ========================================================
function setupQueueControls() {
  startQueueBtn.addEventListener('click', () => {
    const text = (postDraftText.value || '').trim();
    if (!text) {
      alert('يرجى كتابة نص للمنشور أولاً.');
      return;
    }
    const selected = allGroups.filter((g) => g.selected);
    if (selected.length === 0) {
      alert('لم يتم تحديد أي مجموعة لبدء النشر.');
      return;
    }

    const s = currentSettings || {};
    const baseSec = Number(s.baseDelaySec) || 90;
    const addMin = Number(s.addMinSec) ?? 1;
    const addMax = Number(s.addMaxSec) ?? 10;
    const cumulativeEnabled = Boolean(s.cumulativeDelayEnabled);
    const totalSec = calculateTotalEstimatedTime(selected.length, baseSec, addMin, addMax, cumulativeEnabled);
    const estTimeText = formatDurationArabic(totalSec);
    const modeText = (s.mode === 'semi') ? 'شبه تلقائي (تعبئة فقط)' : 'تلقائي كامل (نشر مباشر)';

    // Confirmation shows ONLY: number of groups, estimated total time, mode (Part B.6)
    const confirmMessage = `تأكيد بدء النشر:\n` +
      `- عدد المجموعات: ${selected.length}\n` +
      `- الوقت الإجمالي التقديري: ${estTimeText}\n` +
      `- وضع النشر: ${modeText}\n\n` +
      `هل تريد البدء الآن؟`;

    if (!confirm(confirmMessage)) return;

    chrome.runtime.sendMessage({
      type: 'START_QUEUE',
      text,
      mode: s.mode || 'auto',
      submit: (s.mode !== 'semi'),
      groupIds: selected.map((g) => g.id)
    }, (res) => {
      if (chrome.runtime.lastError) {
        alert('تعذر الاتصال بالخلفية: ' + chrome.runtime.lastError.message);
        return;
      }
      if (res && res.ok === false) {
        alert(res.message || 'فشل بدء الطابور');
      }
    });
  });

  pauseQueueBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'PAUSE_QUEUE' }).catch(() => {});
  });

  resumeQueueBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'RESUME_QUEUE' }).catch(() => {});
  });

  stopQueueBtn.addEventListener('click', () => {
    if (confirm('هل أنت متأكد من إلغاء طابور النشر بالكامل؟')) {
      chrome.runtime.sendMessage({ type: 'STOP_QUEUE' }).catch(() => {});
    }
  });

  clearResultsBtn.addEventListener('click', () => {
    resultsSection.classList.add('hidden');
  });
}

// ========================================================
// SINGLE GROUP TEST (Semi-Automatic Mode)
// ========================================================
function setupSingleTest() {
  testPostBtn.addEventListener('click', () => {
    const text = (postDraftText.value || '').trim();
    if (!text) {
      alert('يرجى كتابة نص المنشور أولاً للتجربة.');
      return;
    }

    const firstSelected = allGroups.find((g) => g.selected);
    if (!firstSelected) {
      alert('يرجى تحديد مجموعة واحدة على الأقل للتجربة.');
      return;
    }

    postStatusBox.classList.remove('hidden');
    postStatusDot.className = 'status-dot running';
    postStatusText.textContent = `جاري التجربة على: ${firstSelected.name} (وضع شبه تلقائي - بدون نشر)...`;

    chrome.runtime.sendMessage({
      type: 'POST_TO_GROUP',
      groupId: firstSelected.id,
      groupUrl: firstSelected.url,
      groupName: firstSelected.name,
      text,
      mode: 'semi',
      submit: false
    }, (res) => {
      postStatusDot.className = 'status-dot success';
      postStatusText.textContent = `تم فتح النافذة وتجهيز المنشور في: ${firstSelected.name} (اضغط نشر بنفسك).`;
    });
  });
}

// ========================================================
// FILTER & SELECTION ENGINE
// ========================================================
function getFilterOptions() {
  return {
    keywords: filterKeywordsInput.value || '',
    matchMode: filterMatchMode.value || 'any',
    excludeKeywords: filterExcludeInput.value || '',
    count: parseInt(filterCountInput.value, 10) || 0,
    countMode: filterCountMode.value || 'first_n'
  };
}

function updateFilterMatching() {
  const opts = getFilterOptions();
  const matched = groupFilter.matchGroups(allGroups, opts);
  matchedGroupIds = new Set(matched.map((g) => g.id));

  filterMatchCount.textContent = `تطابق: ${matched.length} جروب`;
}

function setupFilterControls() {
  const onFilterInput = () => {
    updateFilterMatching();
    renderGroupsList();
  };

  filterKeywordsInput.addEventListener('input', onFilterInput);
  filterMatchMode.addEventListener('change', onFilterInput);
  filterExcludeInput.addEventListener('input', onFilterInput);
  filterCountInput.addEventListener('input', onFilterInput);
  filterCountMode.addEventListener('change', onFilterInput);

  btnSelectMatchedAdd.addEventListener('click', async () => {
    const opts = getFilterOptions();
    const matched = groupFilter.matchGroups(allGroups, opts);
    const targetSubset = groupFilter.pickCount(matched, opts, currentHistory);
    const targetIds = new Set(targetSubset.map((g) => g.id));

    allGroups.forEach((g) => {
      if (targetIds.has(g.id)) {
        g.selected = true;
      }
    });

    await chrome.storage.local.set({ groups: allGroups });
    renderGroupsList();
    updateSelectedCountDisplay();
    updateDelayPreviewDisplay();
  });

  btnSelectMatchedReplace.addEventListener('click', async () => {
    const opts = getFilterOptions();
    const matched = groupFilter.matchGroups(allGroups, opts);
    const targetSubset = groupFilter.pickCount(matched, opts, currentHistory);
    const targetIds = new Set(targetSubset.map((g) => g.id));

    allGroups.forEach((g) => {
      g.selected = targetIds.has(g.id);
    });

    await chrome.storage.local.set({ groups: allGroups });
    renderGroupsList();
    updateSelectedCountDisplay();
    updateDelayPreviewDisplay();
  });

  btnDeselectMatched.addEventListener('click', async () => {
    const opts = getFilterOptions();
    const matched = groupFilter.matchGroups(allGroups, opts);
    const targetSubset = groupFilter.pickCount(matched, opts, currentHistory);
    const targetIds = new Set(targetSubset.map((g) => g.id));

    allGroups.forEach((g) => {
      if (targetIds.has(g.id)) {
        g.selected = false;
      }
    });

    await chrome.storage.local.set({ groups: allGroups });
    renderGroupsList();
    updateSelectedCountDisplay();
    updateDelayPreviewDisplay();
  });
}

// ========================================================
// GROUPS LIST RENDERING
// ========================================================
function setupGroupsListControls() {
  searchGroupsInput.addEventListener('input', () => {
    renderGroupsList();
  });

  selectAllGroupsBtn.addEventListener('click', async () => {
    allGroups.forEach((g) => (g.selected = true));
    await chrome.storage.local.set({ groups: allGroups });
    renderGroupsList();
    updateSelectedCountDisplay();
    updateDelayPreviewDisplay();
  });

  deselectAllGroupsBtn.addEventListener('click', async () => {
    allGroups.forEach((g) => (g.selected = false));
    await chrome.storage.local.set({ groups: allGroups });
    renderGroupsList();
    updateSelectedCountDisplay();
    updateDelayPreviewDisplay();
  });

  invertSelectionBtn.addEventListener('click', async () => {
    allGroups.forEach((g) => (g.selected = !g.selected));
    await chrome.storage.local.set({ groups: allGroups });
    renderGroupsList();
    updateSelectedCountDisplay();
    updateDelayPreviewDisplay();
  });

  let fetchSafetyTimer = null;

  fetchGroupsBtn.addEventListener('click', () => {
    fetchBtnText.textContent = 'جاري الجلب...';
    fetchGroupsBtn.disabled = true;

    if (fetchSafetyTimer) clearTimeout(fetchSafetyTimer);
    fetchSafetyTimer = setTimeout(() => {
      fetchBtnText.textContent = 'جلب الجروبات';
      fetchGroupsBtn.disabled = false;
    }, 45000);

    chrome.runtime.sendMessage({ type: 'START_FETCH_GROUPS' }, (res) => {
      if (chrome.runtime.lastError) {
        if (fetchSafetyTimer) clearTimeout(fetchSafetyTimer);
        fetchBtnText.textContent = 'جلب الجروبات';
        fetchGroupsBtn.disabled = false;
        alert('تعذر الاتصال بالخلفية: ' + chrome.runtime.lastError.message);
      }
    });
  });
}

function updateSelectedCountDisplay() {
  const selectedCount = allGroups.filter((g) => g.selected).length;
  const totalCount = allGroups.length;

  popupSelectedGroupsCount.textContent = selectedCount;
  popupTotalGroupsCount.textContent = totalCount;
  startQueueBtnText.textContent = `ابدأ النشر على المختار (${selectedCount})`;
}

function renderGroupsList() {
  const searchTerm = (searchGroupsInput.value || '').trim().toLowerCase();

  const filtered = allGroups.filter((g) => {
    if (!searchTerm) return true;
    return (g.name || '').toLowerCase().includes(searchTerm) || (g.url || '').toLowerCase().includes(searchTerm);
  });

  if (filtered.length === 0) {
    groupsList.innerHTML = '<div class="text-muted text-center" style="padding: 16px;">لا توجد مجموعات مطابقة</div>';
    return;
  }

  groupsList.innerHTML = filtered.map((g) => {
    const isMatched = matchedGroupIds.has(g.id);
    const rowClass = isMatched ? 'group-row matched' : 'group-row';

    let lastPostedText = '';
    if (g.lastPostedAt) {
      const d = new Date(g.lastPostedAt);
      lastPostedText = `<span class="cooldown-pill" title="آخر نشر: ${d.toLocaleString()}">${d.toLocaleDateString()}</span>`;
    }

    let badges = '';
    if (g.unpostable) {
      badges += `<span class="badge badge-warning" style="font-size: 10px; margin-right: 4px;" title="المجموعة تتطلب انضماماً أو النشر مقيد للمشرفين">غير قابلة للنشر</span>`;
    }
    if (g.needsNameFix) {
      badges += `<span class="badge badge-warning" style="font-size: 10px; margin-right: 4px;" title="الاسم مشوه بنصوص إشعارات فيسبوك">يحتاج إصلاح ⚠️</span>`;
    }

    return `
      <div class="${rowClass}">
        <div class="group-row-left">
          <input type="checkbox" class="group-check" data-id="${g.id}" ${g.selected ? 'checked' : ''}>
          <a href="${g.url}" target="_blank" class="group-link" title="${escapeHtml(g.name)}">${escapeHtml(g.name)}</a>
          ${badges}
        </div>
        <div class="group-row-right">
          ${lastPostedText}
        </div>
      </div>
    `;
  }).join('');

  // Attach checkbox events
  groupsList.querySelectorAll('.group-check').forEach((cb) => {
    cb.addEventListener('change', async (e) => {
      const id = e.target.getAttribute('data-id');
      const item = allGroups.find((g) => g.id === id);
      if (item) {
        item.selected = e.target.checked;
        await chrome.storage.local.set({ groups: allGroups });
        updateSelectedCountDisplay();
        updateDelayPreviewDisplay();
      }
    });
  });

  updateSelectedCountDisplay();
  updateRepairNamesNotice();
}

function updateRepairNamesNotice() {
  if (!repairNamesRow || !repairNamesCount) return;
  const count = allGroups.filter((g) => g.needsNameFix).length;
  if (count > 0) {
    repairNamesRow.style.display = 'flex';
    repairNamesCount.textContent = count;
  } else {
    repairNamesRow.style.display = 'none';
  }
}

// ========================================================
// SETTINGS FORM & DELAY PREVIEW (Phase 6 Simplified)
// ========================================================
function populateSettingsForm(s) {
  if (settingCumulativeDelay) settingCumulativeDelay.checked = Boolean(s.cumulativeDelayEnabled);
  if (settingBaseDelay) settingBaseDelay.value = s.baseDelaySec ?? 90;
  if (settingAddMin) settingAddMin.value = s.addMinSec ?? 1;
  if (settingAddMax) settingAddMax.value = s.addMaxSec ?? 10;
  if (settingStripMarkdown) settingStripMarkdown.checked = s.stripMarkdown !== false;
  if (settingShuffleOrder) settingShuffleOrder.checked = !!s.shuffleOrder;
  if (settingVerifyPosts) settingVerifyPosts.checked = Boolean(s.verifyPosts);

  syncCumulativeInputsState();
  updateDelayPreviewDisplay();
}

function syncCumulativeInputsState() {
  const isCum = Boolean(settingCumulativeDelay && settingCumulativeDelay.checked);
  if (settingAddMin) settingAddMin.disabled = !isCum;
  if (settingAddMax) settingAddMax.disabled = !isCum;
  if (popupAddMinWrap) popupAddMinWrap.style.opacity = isCum ? '1' : '0.45';
  if (popupAddMaxWrap) popupAddMaxWrap.style.opacity = isCum ? '1' : '0.45';
}

function updateDelayPreviewDisplay() {
  if (!popupPreviewStrip) return;

  const isCum = Boolean(settingCumulativeDelay && settingCumulativeDelay.checked);
  const base = Math.max(1, Number(settingBaseDelay.value) || 90);
  let addMin = Math.max(0, Number(settingAddMin.value) || 0);
  let addMax = Math.max(0, Number(settingAddMax.value) || 0);
  if (addMin > addMax) {
    const tmp = addMin;
    addMin = addMax;
    addMax = tmp;
  }

  // Generate 8 sample waits
  const selectedCount = allGroups.filter((g) => g.selected).length;
  const preview = generateDelayPreview(base, addMin, addMax, 8, selectedCount, isCum);
  popupPreviewStrip.textContent = preview.sampleWaits.map((w, idx) => `ج${idx + 1}: ${w}ث`).join(' → ');

  // Estimate total time for selected groups
  if (popupPreviewSelectedCount) {
    popupPreviewSelectedCount.textContent = selectedCount;
  }
  if (popupPreviewEstTotal) {
    popupPreviewEstTotal.textContent = preview.estimatedTotalFormatted || formatDurationArabic(preview.estimatedTotalSec);
  }
}

function setupSettingsControls() {
  [settingBaseDelay, settingAddMin, settingAddMax].forEach((inp) => {
    if (inp) inp.addEventListener('input', updateDelayPreviewDisplay);
  });

  if (settingCumulativeDelay) {
    settingCumulativeDelay.addEventListener('change', async () => {
      syncCumulativeInputsState();
      updateDelayPreviewDisplay();
      const updated = Object.assign({}, currentSettings, {
        cumulativeDelayEnabled: settingCumulativeDelay.checked
      });
      await chrome.storage.local.set({ settings: updated });
      currentSettings = updated;
    });
  }

  if (settingVerifyPosts) {
    settingVerifyPosts.addEventListener('change', async () => {
      const updated = Object.assign({}, currentSettings, {
        verifyPosts: settingVerifyPosts.checked
      });
      await chrome.storage.local.set({ settings: updated });
      currentSettings = updated;
    });
  }

  if (btnRerollPopupPreview) {
    btnRerollPopupPreview.addEventListener('click', updateDelayPreviewDisplay);
  }

  if (btnOpenDashboardFromPopup) {
    btnOpenDashboardFromPopup.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

  saveSettingsBtn.addEventListener('click', async () => {
    const base = Math.max(1, Math.round(Number(settingBaseDelay.value) || 90));
    settingBaseDelay.value = base;
    let addMin = Math.max(0, Math.round((Number(settingAddMin.value) || 0) * 10) / 10);
    let addMax = Math.max(0, Math.round((Number(settingAddMax.value) || 0) * 10) / 10);
    if (addMin > addMax) {
      const tmp = addMin;
      addMin = addMax;
      addMax = tmp;
    }
    settingAddMin.value = addMin;
    settingAddMax.value = addMax;

    const updated = mergeWithDefaults(Object.assign({}, currentSettings, {
      cumulativeDelayEnabled: Boolean(settingCumulativeDelay && settingCumulativeDelay.checked),
      baseDelaySec: base,
      addMinSec: addMin,
      addMaxSec: addMax,
      stripMarkdown: settingStripMarkdown.checked,
      shuffleOrder: settingShuffleOrder.checked,
      verifyPosts: settingVerifyPosts.checked
    }));

    await chrome.storage.local.set({ settings: updated });
    currentSettings = updated;
    updateDelayPreviewDisplay();
    alert('تم حفظ الإعدادات بنجاح. ستنطبق تلقائيًا على الخطوات القادمة.');
  });
}

// ========================================================
// LOGS
// ========================================================
function renderLogs(logs) {
  if (!logsContainer) return;
  const recent = logs.slice(-50).reverse();
  if (recent.length === 0) {
    logsContainer.innerHTML = '<div class="text-muted">لا توجد سجلات مسجلة بعد.</div>';
    return;
  }

  logsContainer.innerHTML = recent.map((l) => {
    const d = new Date(l.ts).toLocaleTimeString();
    let row = `<div class="log-entry ${l.type || l.level || 'info'}">[${d}] ${escapeHtml(l.message)}`;
    if (l.diagnostic) {
      row += `<div style="font-size:10px; opacity:0.8; margin-top:2px; max-height:80px; overflow-y:auto; white-space:pre-wrap;">${escapeHtml(l.diagnostic)}</div>`;
    }
    row += `</div>`;
    return row;
  }).join('');
}

function setupLogsControls() {
  copyLogsBtn.addEventListener('click', async () => {
    const logs = await storage.getLogs();
    const last50 = logs.slice(-50);
    const text = last50.map((l) => {
      const d = new Date(l.ts).toISOString();
      const det = l.diagnostic ? `\n[تشخيص]:\n${l.diagnostic}` : (l.details ? `\n[تفاصيل]: ${l.details}` : '');
      return `[${d}] [${(l.level || l.type || 'info').toUpperCase()}]: ${l.message}${det}`;
    }).join('\n---\n');

    navigator.clipboard.writeText(text).then(() => {
      alert('تم نسخ آخر 50 سجل إلى الحافظة بنجاح مع بيانات التشخيص الكاملة!');
    }).catch((e) => {
      alert('تعذر النسخ: ' + e.message);
    });
  });

  if (btnRepairNames) {
    btnRepairNames.addEventListener('click', async () => {
      btnRepairNames.disabled = true;
      btnRepairNames.textContent = 'جاري الإصلاح...';
      chrome.runtime.sendMessage({ type: "REPAIR_GROUP_NAMES" }, async (res) => {
        btnRepairNames.disabled = false;
        btnRepairNames.textContent = 'إصلاح الأسماء المشوهة 🛠️';
        if (res && res.ok) {
          allGroups = await storage.getGroups();
          renderGroupsList();
          alert(`تم فحص وتصحيح ${res.repairedCount || 0} اسم مشوه بنجاح!`);
        } else {
          alert('حدث خطأ أثناء إصلاح الأسماء: ' + (res?.error || 'خطأ غير معروف'));
        }
      });
    });
  }

  if (btnOpenRunnerTab) {
    btnOpenRunnerTab.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: "FOCUS_RUNNER_WINDOW" });
    });
  }

  clearLogsBtn.addEventListener('click', async () => {
    if (confirm('هل أنت متأكد من مسح جميع السجلات؟')) {
      await storage.clearLogs();
      renderLogs([]);
    }
  });
}

// ========================================================
// RUNTIME MESSAGE LISTENERS & COUNTDOWN
// ========================================================
function setupRuntimeListeners() {
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'RUN_STATE_CHANGED') {
      activeRun = msg.run || activeRun;
      updateRunUI(activeRun);
      renderResultsList(activeRun);
    } else if (msg.type === 'FETCH_DONE' || msg.type === 'FETCH_SUCCESS') {
      fetchBtnText.textContent = 'جلب الجروبات';
      fetchGroupsBtn.disabled = false;
      if (Array.isArray(msg.groups)) {
        allGroups = msg.groups;
        updateFilterMatching();
        renderGroupsList();
        updateDelayPreviewDisplay();
      } else {
        storage.getGroups().then((g) => {
          allGroups = g;
          updateFilterMatching();
          renderGroupsList();
          updateDelayPreviewDisplay();
        });
      }
    } else if (msg.type === 'FETCH_ERROR') {
      fetchBtnText.textContent = 'جلب الجروبات';
      fetchGroupsBtn.disabled = false;
      alert(`خطأ في جلب الجروبات: ${msg.message}`);
    }
  });
}

// Part E.3: Clearly display "بانتظار الجروب التالي بعد MM:SS"
function startCountdownTicker() {
  if (countdownTicker) clearInterval(countdownTicker);
  countdownTicker = setInterval(() => {
    if (activeRun.status === 'running' || activeRun.status === 'paused') {
      const waitingUntil = activeRun.waiting?.until || activeRun.nextRunAt;
      if (waitingUntil && waitingUntil > Date.now()) {
        const diffSec = Math.max(0, Math.round((waitingUntil - Date.now()) / 1000));
        const mins = String(Math.floor(diffSec / 60)).padStart(2, '0');
        const secs = String(diffSec % 60).padStart(2, '0');
        countdownTimer.textContent = `بانتظار الجروب التالي بعد ${mins}:${secs}`;
        countdownTimer.classList.remove('hidden');
      } else {
        countdownTimer.classList.add('hidden');
      }
    } else {
      countdownTimer.classList.add('hidden');
    }
  }, 1000);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
