// runner.js - Logic for the dedicated anchor tab page (Phase 5.1)

(function () {
  'use strict';

  let countdownInterval = null;

  // DOM Elements
  const currentGroupName = document.getElementById('currentGroupName');
  const groupCounter = document.getElementById('groupCounter');
  const currentStageText = document.getElementById('currentStageText');
  const countdownBox = document.getElementById('countdownBox');
  const countdownText = document.getElementById('countdownText');
  const progressBar = document.getElementById('progressBar');

  const statVerified = document.getElementById('statVerified');
  const statFailed = document.getElementById('statFailed');
  const statRemaining = document.getElementById('statRemaining');

  const btnStop = document.getElementById('btnStop');
  const btnPauseResume = document.getElementById('btnPauseResume');
  const btnCopyLogs = document.getElementById('btnCopyLogs');
  const logList = document.getElementById('logList');

  // Format seconds to MM:SS
  function formatSeconds(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  // Update UI from storage data
  function updateUI(data) {
    const run = data.run || {};
    const logs = data.logs || [];

    // Current Group & Counts
    const items = run.items || [];
    const total = items.length;
    const processed = run.processed || 0;
    const currentIndex = run.currentIndex || 0;

    const currentItem = items.find((i) => i.status === 'posting') || items.find((i) => i.status === 'pending');

    if (currentItem) {
      currentGroupName.textContent = currentItem.name || `جروب ${currentItem.id}`;
      groupCounter.textContent = `المجموعة ${processed + 1} من ${total}`;
    } else if (run.status === 'completed' || run.status === 'finished') {
      currentGroupName.textContent = 'اكتمل النشر على جميع المجموعات ✓';
      groupCounter.textContent = `${total} / ${total}`;
    } else if (run.status === 'paused') {
      currentGroupName.textContent = `متوقف مؤقتاً (${run.pauseReason || ''})`;
      groupCounter.textContent = `${processed} / ${total}`;
    } else {
      currentGroupName.textContent = 'بانتظار بدء الطابور...';
      groupCounter.textContent = `0 / ${total}`;
    }

    // Stage
    currentStageText.textContent = run.currentStage || 'جاهز';

    // Progress bar
    const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
    progressBar.style.width = `${percent}%`;

    // Mini Stats (Two post statuses only: تم النشر & كانسل, plus متبقي)
    const verifyPosts = Boolean(data.settings && data.settings.verifyPosts);
    let posted = 0, canceled = 0;
    for (const item of items) {
      if (item.status === 'pending' || item.status === 'posting') continue;
      if (item.status === 'posted_verified' || item.status === 'dry_run' || (item.status === 'submitted_unverified' && !verifyPosts)) {
        posted++;
      } else {
        canceled++;
      }
    }
    const remaining = Math.max(0, total - (posted + canceled));

    statVerified.textContent = posted;
    statFailed.textContent = canceled;
    statRemaining.textContent = remaining;

    // Pause/Resume button state
    if (run.status === 'paused') {
      btnPauseResume.textContent = '▶️ استئناف النشر';
      btnPauseResume.className = 'btn btn-primary';
    } else {
      btnPauseResume.textContent = '⏸️ إيقاف مؤقت';
      btnPauseResume.className = 'btn btn-secondary';
    }

    // Countdown from run.waiting (Part E.3)
    clearInterval(countdownInterval);
    const waitingUntil = (run.waiting && run.waiting.until) ? run.waiting.until : run.nextRunAt;
    if (waitingUntil && waitingUntil > Date.now()) {
      countdownBox.style.display = 'flex';
      const tick = () => {
        const diffSec = Math.max(0, (waitingUntil - Date.now()) / 1000);
        countdownText.textContent = `بانتظار الجروب التالي بعد ${formatSeconds(diffSec)}`;
        if (diffSec <= 0) {
          clearInterval(countdownInterval);
          countdownBox.style.display = 'none';
          // Instant timer wakeup for short delays (< 30s) (Part B.5)
          chrome.runtime.sendMessage({ type: "TIMER_WAKEUP", scheduleToken: run.scheduleToken }).catch(() => {});
        }
      };
      tick();
      countdownInterval = setInterval(tick, 1000);
    } else {
      countdownBox.style.display = 'none';
    }

    // Last 10 logs
    renderRecentLogs(logs);
  }

  function renderRecentLogs(logs) {
    if (!logList) return;
    const recent = logs.slice(-10).reverse();
    logList.innerHTML = '';

    if (recent.length === 0) {
      logList.innerHTML = '<div style="color:#65676b; text-align:center; padding:12px;">لا توجد سجلات بعد.</div>';
      return;
    }

    for (const log of recent) {
      const entry = document.createElement('div');
      entry.className = `log-entry ${log.level || 'info'}`;
      const time = log.ts ? new Date(log.ts).toLocaleTimeString('ar-EG') : '';
      let text = `[${time}] ${log.message || ''}`;
      if (log.diagnostic) {
        text += `\n[تشخيص]:\n${log.diagnostic}`;
      }
      entry.textContent = text;
      logList.appendChild(entry);
    }
  }

  // Load initial state
  chrome.storage.local.get(['run', 'logs', 'settings'], (data) => {
    updateUI(data);
  });

  // Storage listener
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') {
      chrome.storage.local.get(['run', 'logs', 'settings'], (currentData) => {
        updateUI(currentData);
      });
    }
  });

  // Action Buttons
  btnStop.addEventListener('click', () => {
    if (confirm('هل أنت متأكد من رغبتك في إيقاف طابور النشر بالكامل؟')) {
      chrome.runtime.sendMessage({ type: 'STOP_QUEUE' });
    }
  });

  btnPauseResume.addEventListener('click', () => {
    chrome.storage.local.get(['run'], (data) => {
      const run = data.run || {};
      if (run.status === 'paused') {
        chrome.runtime.sendMessage({ type: 'RESUME_QUEUE' });
      } else if (run.status === 'running') {
        chrome.runtime.sendMessage({ type: 'PAUSE_QUEUE', reason: 'إيقاف يدوي من لوحة التشغيل' });
      }
    });
  });

  btnCopyLogs.addEventListener('click', () => {
    chrome.storage.local.get(['logs'], (data) => {
      const logs = data.logs || [];
      const text = logs.map((l) => {
        const time = l.ts ? new Date(l.ts).toISOString() : '';
        let row = `[${time}] [${(l.level || 'INFO').toUpperCase()}] ${l.message || ''}`;
        if (l.diagnostic) {
          row += `\n[DIAGNOSTIC]:\n${l.diagnostic}\n---`;
        }
        return row;
      }).join('\n');

      navigator.clipboard.writeText(text).then(() => {
        const origText = btnCopyLogs.textContent;
        btnCopyLogs.textContent = '✓ تم النسخ بنجاح!';
        setTimeout(() => { btnCopyLogs.textContent = origText; }, 2000);
      }).catch((e) => {
        alert('تعذر النسخ: ' + e.message);
      });
    });
  });
})();
