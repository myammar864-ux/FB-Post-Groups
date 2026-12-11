// lib/constants.js - Internal fixed timeouts and functional delays (Phase 6)
// These are internal constants required for Facebook's dynamic DOM to function reliably,
// NOT user-configurable settings.

export const INTERNAL_WAITS = {
  // Polling interval for elements and DOM checks
  POLL_INTERVAL_MS: 500,

  // Maximum time to wait for page to reach readiness (progress bar gone, content loaded)
  PAGE_READY_TIMEOUT_MS: 25000,

  // Maximum time to wait for the composer dialog to open after trigger click
  COMPOSER_DIALOG_TIMEOUT_MS: 10000,

  // Fixed wait after the composer dialog opens before interacting
  AFTER_DIALOG_OPEN_MS: 1500,

  // Fixed wait for Facebook to generate link preview card when text contains a URL
  LINK_PREVIEW_WAIT_MS: 5000,

  // Maximum time to wait for images to finish uploading into composer
  IMAGE_UPLOAD_TIMEOUT_MS: 25000,

  // Maximum time to wait for the submit button (Post/نشر) to become enabled
  SUBMIT_ENABLED_TIMEOUT_MS: 15000,

  // Maximum time to wait for the composer dialog to close after clicking Post
  CONFIRM_DIALOG_CLOSED_TIMEOUT_MS: 40000,

  // Total window for polling feed articles to verify post appearance
  VERIFY_POLLING_WINDOW_MS: 25000,

  // Per-group hard timeout before watchdog recovers queue
  PER_GROUP_HARD_TIMEOUT_SEC: 150,
  PER_GROUP_HARD_TIMEOUT_MS: 150000
};

export function isPostedStatus(status, verifyPosts = false) {
  if (status === 'posted_verified' || status === 'dry_run') return true;
  if (status === 'submitted_unverified' && !verifyPosts) return true;
  return false;
}

export function summarizeRunItems(items = [], verifyPosts = false) {
  let posted = 0;
  let canceled = 0;
  let remaining = 0;

  for (const item of items) {
    if (!item) continue;
    if (item.status === 'pending' || item.status === 'posting') {
      remaining++;
    } else if (isPostedStatus(item.status, verifyPosts)) {
      posted++;
    } else {
      canceled++;
    }
  }

  return { posted, canceled, remaining };
}
