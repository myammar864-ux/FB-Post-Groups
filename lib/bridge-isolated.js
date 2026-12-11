// lib/bridge-isolated.js - Runs in world: "ISOLATED" at document_start to sync run active state to page DOM dataset (Phase 5.1)

(function () {
  'use strict';

  function syncRunDataset(data) {
    const isRunning = data?.run?.status === 'running' || data?.postState?.isPosting === true;
    try {
      if (document.documentElement) {
        document.documentElement.dataset.fbgpRun = isRunning ? '1' : '0';
        document.documentElement.setAttribute('data-fbgp-run', isRunning ? '1' : '0');
        // Legacy fallback
        document.documentElement.setAttribute('data-fbgp-active', isRunning ? 'true' : 'false');
      }
    } catch (_) {}
  }

  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['run', 'postState'], (data) => {
        syncRunDataset(data);
      });

      if (chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'local' && (changes.run || changes.postState)) {
            chrome.storage.local.get(['run', 'postState'], (currentData) => {
              syncRunDataset(currentData);
            });
          }
        });
      }
    }
  } catch (_) {}
})();
