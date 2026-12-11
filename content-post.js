// content-post.js - Injected into group page to fill post, upload images, and reliably submit with real verification (Phase 5.1)

const DEBUG = true;

(function () {
  if (window.__FBGP_CONTENT_SCRIPT_LOADED__) {
    if (DEBUG) console.log("[FBGP] content-post.js listener is already registered in this tab.");
    return;
  }
  window.__FBGP_CONTENT_SCRIPT_LOADED__ = true;

  let isFillPostRunning = false;
  const handledRunKeys = new Set();

  if (DEBUG) console.log("[FBGP] content-post.js initialized (Phase 6 Hardened).");

  // Fixed internal functional waits (Part D - internal constants, not user settings)
  const INTERNAL_WAITS = {
    POLL_INTERVAL_MS: 500,
    PAGE_READY_TIMEOUT_MS: 25000,
    COMPOSER_DIALOG_TIMEOUT_MS: 10000,
    AFTER_DIALOG_OPEN_MS: 1500,
    LINK_PREVIEW_WAIT_MS: 5000,
    IMAGE_UPLOAD_TIMEOUT_MS: 25000,
    SUBMIT_ENABLED_TIMEOUT_MS: 15000,
    CONFIRM_DIALOG_CLOSED_TIMEOUT_MS: 40000,
    VERIFY_POLLING_WINDOW_MS: 25000,
    PER_GROUP_HARD_TIMEOUT_MS: 150000
  };

  const COMPOSER_TRIGGER_PHRASES = [
    "Write something",
    "Create a public post",
    "Create post",
    "What's on your mind",
    "What’s on your mind",
    "اكتب شيئًا",
    "اكتب شيئاً",
    "اكتب شيئا",
    "إنشاء منشور",
    "إنشاء منشور عام",
    "بم تفكر",
    "بماذا تفكر",
    "شارك أفكارك"
  ];

  const SUBMIT_BUTTON_WORDS = [
    "post",
    "نشر",
    "publish",
    "share",
    "مشاركة"
  ];

  const PENDING_APPROVAL_KEYWORDS = [
    "pending",
    "awaiting approval",
    "submitted for admin approval",
    "your post is pending",
    "قيد المراجعة",
    "بانتظار الموافقة",
    "بانتظار موافقة المسؤول",
    "تم إرسال المنشور للمسؤولين",
    "سيتم نشره بعد موافقة",
    "منشورك قيد المراجعة",
    "تمت الموافقة"
  ];

  const BLOCK_PATTERNS = [
    "temporarily blocked",
    "try again later",
    "you can't post right now",
    "you cannot post right now",
    "we limit how often you can post",
    "we limit how often",
    "action blocked",
    "feature unavailable",
    "account restricted",
    "تم حظرك مؤقتًا",
    "تم حظرك مؤقتا",
    "حاول مرة أخرى لاحقًا",
    "حاول مرة أخرى لاحقا",
    "لا يمكنك النشر الآن",
    "لا يمكنك النشر الان",
    "نحد من عدد مرات",
    "تم تقييد حسابك",
    "تم تقييد"
  ];

  const NON_CRITICAL_DISMISS_WORDS = [
    "not now",
    "ليس الآن",
    "ليس الان",
    "تخطي",
    "skip",
    "لاحقاً",
    "لاحقا",
    "later",
    "accept all",
    "accept essential",
    "decline optional",
    "close",
    "إغلاق"
  ];

  const BLOCKING_GATE_KEYWORDS = [
    "مراجعة المشاركة",
    "أوشكت على أن تصبح جاهز",
    "اوشكت على ان تصبح جاهز",
    "ساعد المسؤولين",
    "الإجابة على هذه الأسئلة",
    "اسئلة العضوية",
    "أسئلة العضوية",
    "قواعد المجموعة",
    "الموافقة على القواعد",
    "review participation",
    "almost ready to post",
    "help admins get to know",
    "answer these questions",
    "membership questions",
    "group rules",
    "pending member"
  ];

  const INVISIBLE_DIRECTION_REGEX = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalizeArabic(text) {
    if (!text) return "";
    return String(text)
      .replace(/[\u064B-\u065F\u0670]/g, "") // tashkeel
      .replace(/\u0640/g, "") // tatweel
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/[ىي]/g, "ي")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cleanGroupName(rawName) {
    if (!rawName || typeof rawName !== 'string') return '';
    let clean = rawName.replace(INVISIBLE_DIRECTION_REGEX, '');
    const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0) clean = lines[0];
    clean = clean.replace(/^\s*\(\d+\)\s*/, '');
    clean = clean.replace(/^[\·\•\-\*]\s*/, '');
    clean = clean.replace(/\s*[\-\|\·\•]\s*Facebook\s*$/i, '');
    clean = clean.replace(/\s+/g, ' ').trim();
    if (clean.length > 120) clean = clean.slice(0, 120).trim();
    return clean;
  }

  function isPollutedName(name) {
    if (!name || typeof name !== 'string') return true;
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 120) return true;
    const lower = trimmed.toLowerCase();
    const pollutedPatterns = [
      'يمكنك الآن النشر', 'You can now post', 'غير مقروءة', 'Unread',
      'Welcome to', 'مرحبًا بك في', 'مرحبا بك في', 'انضم إلى المجموعة'
    ];
    for (const phrase of pollutedPatterns) {
      if (trimmed.includes(phrase) || lower.includes(phrase.toLowerCase())) return true;
    }
    return false;
  }

  function detectGroupAuthoritativeName() {
    try {
      const mainEl = document.querySelector('[role="main"]') || document.body;
      const h1 = mainEl ? mainEl.querySelector('h1') : null;
      if (h1 && (h1.innerText || h1.textContent)) {
        const name = cleanGroupName(h1.innerText || h1.textContent);
        if (name && !isPollutedName(name)) return name;
      }
      const metaOg = document.querySelector('meta[property="og:title"]');
      if (metaOg && metaOg.content) {
        const name = cleanGroupName(metaOg.content);
        if (name && !isPollutedName(name)) return name;
      }
      if (document.title) {
        const name = cleanGroupName(document.title);
        if (name && !isPollutedName(name)) return name;
      }
    } catch (_) {}
    return null;
  }

  function collectUnverifiedDiagnostic(searchSnippet) {
    try {
      const articles = Array.from(document.querySelectorAll('[role="article"], div[data-pagelet*="FeedUnit"], div[data-ad-preview="message"]'));
      const articlePreviews = articles.slice(0, 4).map((art, idx) => {
        const txt = (art.innerText || art.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100);
        return `[مقال ${idx + 1}]: "${txt}"`;
      });

      const feedEl = document.querySelector('[role="feed"], div[data-pagelet*="Feed"]');
      const feedFound = !!(feedEl || articles.length > 0);

      const alerts = Array.from(document.querySelectorAll('[role="alert"], [role="status"]')).map((el) => {
        return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100);
      }).filter(Boolean);

      const diagObj = {
        snippetUsed: searchSnippet || "",
        articlesCount: articles.length,
        first4ArticlesPreviews: articlePreviews,
        feedElementFound: feedFound,
        currentUrl: window.location.href,
        alertStatusTexts: alerts.slice(0, 5)
      };

      let diagStr = JSON.stringify(diagObj);
      if (diagStr.length > 3000) {
        diagStr = diagStr.slice(0, 3000) + "...";
      }
      return diagStr;
    } catch (e) {
      return `Diagnostic error: ${e.message}`;
    }
  }

  function sendSafeMessage(msg) {
    try {
      chrome.runtime.sendMessage(msg).catch((err) => {
        if (DEBUG) console.log("[FBGP] sendMessage catch:", err?.message);
      });
    } catch (e) {
      if (DEBUG) console.log("[FBGP] sendMessage error:", e);
    }
  }

  function reportStage(stage, text) {
    sendSafeMessage({
      type: "POST_STATUS",
      stage: stage,
      message: text
    });
  }

  function isElementVisible(el) {
    if (!el) return false;
    // Ignore background DOM layers that Facebook hides with aria-hidden="true" or inert when modals open
    if (el.closest && el.closest('[aria-hidden="true"], [inert]')) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  }

  function isButtonDisabled(btn) {
    if (!btn) return true;
    if (btn.hasAttribute('disabled')) return true;
    if (btn.getAttribute('aria-disabled') === 'true') return true;
    if (btn.classList.contains('disabled')) return true;
    return false;
  }

  // ==========================================
  // REAL CLICK HELPER (Part C.1)
  // ==========================================

  /**
   * Dispatches realistic user interaction sequence:
   * scrollIntoView, pointerover, pointerenter, mouseover, mousemove,
   * pointerdown, mousedown, focus, pointerup, mouseup, click
   */
  async function realClick(el) {
    if (!el) return false;
    try {
      el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
    } catch (_) {}
    await sleep(150);

    const rect = el.getBoundingClientRect();
    const x = Math.max(1, Math.round(rect.left + rect.width / 2));
    const y = Math.max(1, Math.round(rect.top + rect.height / 2));

    const mouseEventInit = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0,
      buttons: 1,
      detail: 1,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y
    };

    const pointerEventInit = {
      ...mouseEventInit,
      pointerId: 1,
      width: 1,
      height: 1,
      pressure: 0.5,
      pointerType: 'mouse',
      isPrimary: true
    };

    try {
      el.dispatchEvent(new PointerEvent('pointerover', pointerEventInit));
      el.dispatchEvent(new MouseEvent('pointerenter', mouseEventInit));
      el.dispatchEvent(new MouseEvent('mouseover', mouseEventInit));
      el.dispatchEvent(new MouseEvent('mousemove', mouseEventInit));
      el.dispatchEvent(new PointerEvent('pointerdown', pointerEventInit));
      el.dispatchEvent(new MouseEvent('mousedown', mouseEventInit));
      if (typeof el.focus === 'function') {
        try { el.focus({ preventScroll: true }); } catch (_) {}
      }
      await sleep(50);
      el.dispatchEvent(new PointerEvent('pointerup', pointerEventInit));
      el.dispatchEvent(new MouseEvent('mouseup', mouseEventInit));
      // Fire strictly ONE click: prefer native el.click() so React handlers always receive it without double-click
      if (typeof el.click === 'function') {
        el.click();
      } else {
        el.dispatchEvent(new MouseEvent('click', mouseEventInit));
      }
    } catch (err) {
      if (DEBUG) console.warn("[FBGP] realClick error, falling back to mouse click event:", err);
      try { el.dispatchEvent(new MouseEvent('click', mouseEventInit)); } catch (_) {}
    }
    return true;
  }

  // ==========================================
  // UNTRUNCATED DIAGNOSTIC DUMP (Part C.3)
  // ==========================================

  function collectDiagnosticDump(container) {
    const scope = container || document;
    const selector = 'button, [role="button"], [contenteditable], [role="dialog"], [role="textbox"], [role="progressbar"], div[tabindex="0"], a[role="button"]';
    const elements = Array.from(scope.querySelectorAll(selector));
    const items = [];

    for (const el of elements) {
      if (items.length >= 40) break; // Collect up to 40 candidates

      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute('role') || '-';
      const aria = (el.getAttribute('aria-label') || '').trim().slice(0, 40);
      const rawText = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      const textSample = rawText.slice(0, 40);
      const disabled = el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';

      const rect = el.getBoundingClientRect();
      const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';

      if (!aria && !textSample && role === '-' && tag === 'div') continue;

      items.push(`[<${tag}> r=${role} a="${aria}" t="${textSample}" dis=${disabled ? 1 : 0} v=${isVisible ? 1 : 0}]`);
    }

    return items.join('\n');
  }

  // ==========================================
  // COMPOSER MISSING CLASSIFICATION (Part C.4)
  // ==========================================

  function classifyComposerMissing() {
    // 1. Check if user is not a member
    const joinSelectors = ['button', '[role="button"]', 'a[role="button"]'];
    const joinPhrases = [
      'join group', 'request to join', 'انضمام إلى المجموعة', 'الانضمام إلى المجموعة',
      'انضم إلى المجموعة', 'انضمام للمجموعة', 'انضم للمجموعة', 'طلب الانضمام'
    ];
    const buttons = Array.from(document.querySelectorAll(joinSelectors.join(', '))).filter(isElementVisible);
    for (const btn of buttons) {
      const text = (btn.innerText || btn.getAttribute('aria-label') || '').toLowerCase().trim();
      if (joinPhrases.some((p) => text === p || text.includes(p))) {
        return {
          code: "NOT_A_MEMBER",
          message: "أنت لست عضواً في هذه المجموعة أو بانتظار الموافقة على طلب الانضمام."
        };
      }
    }

    // 2. Check if posting is restricted
    const restrictedPhrases = [
      'only admins can post',
      'posting is turned off',
      'posting has been turned off',
      'admins have turned off commenting and posting',
      'المشرفون فقط يمكنهم النشر',
      'المسؤولون فقط يمكنهم النشر',
      'تم إيقاف النشر',
      'النشر متوقف',
      'لا يسمح بالنشر إلا للمشرفين'
    ];
    const bodyText = (document.body ? document.body.innerText : '').toLowerCase();
    for (const phrase of restrictedPhrases) {
      if (bodyText.includes(phrase.toLowerCase())) {
        return {
          code: "POSTING_RESTRICTED",
          message: `النشر في هذه المجموعة مقيد أو مقتصر على المشرفين فقط: "${phrase}".`
        };
      }
    }

    // 3. Check if progressbar still active
    const activeProgress = Array.from(document.querySelectorAll('[role="progressbar"]')).filter(isElementVisible);
    if (activeProgress.length > 0) {
      return {
        code: "PAGE_NOT_READY",
        message: "الصفحة لم تكتمل في التحميل وما زال شريط التحميل ظاهراً."
      };
    }

    // 4. Default composer missing
    return {
      code: "COMPOSER_NOT_FOUND",
      message: "لم يتم العثور على زر أو مربع كتابة المنشور في هذه المجموعة."
    };
  }

  function matchesTriggerPhrase(text) {
    if (!text) return false;
    const clean = text.toLowerCase().trim();
    for (const phrase of COMPOSER_TRIGGER_PHRASES) {
      const p = phrase.toLowerCase().trim();
      if (clean === p || clean.startsWith(p)) return true;
    }
    return false;
  }

  function findTextboxInDialog(dialog) {
    if (!dialog || !isElementVisible(dialog)) return null;
    const candidates = Array.from(dialog.querySelectorAll('[role="textbox"][contenteditable="true"], [contenteditable="true"]'))
      .filter((tb) => {
        if (!isElementVisible(tb)) return false;
        const r = tb.getBoundingClientRect();
        return r.width >= 80 && r.height >= 20;
      });
    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      const scoreTb = (tb) => {
        let s = 0;
        if (tb.getAttribute('data-lexical-editor') === 'true') s += 50;
        if (tb.getAttribute('role') === 'textbox') s += 30;
        const aria = (tb.getAttribute('aria-label') || '').toLowerCase();
        if (['اكتب', 'بم تفكر', 'منشور', 'شارك', 'create', 'write', 'mind', 'post', 'something'].some((k) => aria.includes(k))) {
          s += 25;
        }
        const rect = tb.getBoundingClientRect();
        s += Math.min(20, (rect.width * rect.height) / 5000);
        return s;
      };
      return scoreTb(b) - scoreTb(a);
    });
    return candidates[0];
  }

  function findActiveComposerTextbox() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(isElementVisible);
    const scored = [];

    for (let i = 0; i < dialogs.length; i++) {
      const dialog = dialogs[i];
      const rect = dialog.getBoundingClientRect();
      const dAria = (dialog.getAttribute('aria-label') || '').toLowerCase();
      const dText = (dialog.innerText || '').slice(0, 300).toLowerCase();

      const hasSubmitBtn = !!findSubmitButton(dialog);
      const isNonComposerPopup = ['chat', 'messenger', 'notifications', 'دردشة', 'محادثة', 'إشعارات'].some((k) => dAria.includes(k));
      if (isNonComposerPopup && !hasSubmitBtn) continue;
      if ((rect.width < 220 || rect.height < 120) && !hasSubmitBtn) continue;

      const textbox = findTextboxInDialog(dialog);
      if (!textbox) continue;

      let score = i * 5; // Topmost/newest React portal dialog wins ties
      if (hasSubmitBtn) score += 200;
      if (dialog.getAttribute('aria-modal') === 'true') score += 100;
      if (['إنشاء منشور', 'إضافة منشور', 'create post', 'create a public post', 'write something'].some((k) => dAria.includes(k) || dText.includes(k))) {
        score += 60;
      }
      if (textbox.getAttribute('data-lexical-editor') === 'true') score += 30;

      // Require clear composer signal if multiple dialogs exist
      if (!hasSubmitBtn && dialog.getAttribute('aria-modal') !== 'true' && rect.width < 280) continue;

      scored.push({ dialog, textbox, score });
    }

    if (scored.length === 0) return null;
    scored.sort((a, b) => b.score - a.score);
    return { dialog: scored[0].dialog, textbox: scored[0].textbox };
  }

  function findComposerTrigger() {
    const active = findActiveComposerTextbox();
    if (active) {
      if (DEBUG) console.log("[FBGP] Composer dialog is already open on page.");
      return { isAlreadyOpen: true };
    }

    const candidates = Array.from(document.querySelectorAll('[role="button"], button, div[tabindex="0"]'));
    const matches = [];

    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      const elRect = el.getBoundingClientRect();
      // Skip oversized wrapper containers so we never click a whole feed card/section
      if (elRect.height > 260) continue;

      const aria = (el.getAttribute('aria-label') || '').trim();
      if (matchesTriggerPhrase(aria)) {
        matches.push({ el, priority: 1, reason: `aria: ${aria}` });
        continue;
      }

      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const labelEl = document.getElementById(labelledBy);
        if (labelEl && matchesTriggerPhrase(labelEl.textContent)) {
          matches.push({ el, priority: 1, reason: `labelledby: ${labelEl.textContent}` });
          continue;
        }
      }

      const directText = (el.innerText || '').trim();
      if (matchesTriggerPhrase(directText)) {
        matches.push({ el, priority: 2, reason: `text: ${directText.slice(0, 30)}` });
        continue;
      }

      const childSpans = el.querySelectorAll('span, div');
      for (const child of childSpans) {
        const childText = (child.innerText || child.textContent || '').trim();
        if (matchesTriggerPhrase(childText)) {
          matches.push({ el, priority: 3, reason: `child text: ${childText.slice(0, 30)}` });
          break;
        }
      }
    }

    if (matches.length === 0) return null;

    matches.sort((a, b) => {
      const rectA = a.el.getBoundingClientRect();
      const rectB = b.el.getBoundingClientRect();
      const aInMain = !!a.el.closest('[role="main"]');
      const bInMain = !!b.el.closest('[role="main"]');
      if (aInMain && !bInMain) return -1;
      if (!aInMain && bInMain) return 1;
      if (Math.abs(rectA.top - rectB.top) <= 40 && a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      return rectA.top - rectB.top;
    });

    if (DEBUG) console.log(`[FBGP] Found composer trigger via ${matches[0].reason}`);
    return { el: matches[0].el, isAlreadyOpen: false };
  }

  // ==========================================
  // PAGE READINESS (Part C.2)
  // ==========================================

  async function waitForPageReady(timeoutMs = 25000) {
    if (DEBUG) console.log("[FBGP] Waiting for group page readiness (progressbar gone & content rendered)...");
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      if (isLoginPage()) {
        return { ok: false, reason: "LOGIN_REQUIRED" };
      }

      const blockCheck = checkForBlockMessages();
      if (blockCheck.isBlocked) {
        return { ok: false, reason: "BLOCK_SUSPECTED", matchedText: blockCheck.matchedText };
      }

      // Check visibility state (Part A.5)
      if (document.visibilityState === 'hidden') {
        if (DEBUG) console.warn("[FBGP] Document visibility is hidden, requesting focus...");
      }

      await dismissNonCriticalDialogs();

      const progressBars = Array.from(document.querySelectorAll('[role="progressbar"]')).filter(isElementVisible);
      const hasVisibleProgressBar = progressBars.length > 0;

      const mainContainer = document.querySelector('[role="main"], [role="feed"], div[data-pagelet*="Group"]');
      const hasMainContent = mainContainer && isElementVisible(mainContainer) && (mainContainer.innerText || '').trim().length > 20;

      const docReady = document.readyState === 'complete';

      if (docReady && !hasVisibleProgressBar && hasMainContent) {
        if (DEBUG) console.log("[FBGP] Page is ready and fully rendered.");
        return { ok: true };
      }

      const trigger = findComposerTrigger();
      if (trigger && !hasVisibleProgressBar) {
        if (DEBUG) console.log("[FBGP] Composer trigger available and progressbar gone.");
        return { ok: true };
      }

      await sleep(500);
    }

    const remainingProgress = Array.from(document.querySelectorAll('[role="progressbar"]')).filter(isElementVisible);
    if (remainingProgress.length > 0) {
      return { ok: false, reason: "PAGE_NOT_READY" };
    }

    return { ok: true };
  }

  function findBlockingParticipationOrGateDialog() {
    try {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).filter(isElementVisible);
      for (const d of dialogs) {
        // Ignore the actual Create Post composer dialog
        if (findTextboxInDialog(d) || findSubmitButton(d)) continue;

        const text = normalizeArabic(d.innerText || d.textContent || '').toLowerCase();
        const aria = normalizeArabic(d.getAttribute('aria-label') || '').toLowerCase();
        const combined = `${text} ${aria}`;

        const matchedKeyword = BLOCKING_GATE_KEYWORDS.find((kw) => combined.includes(normalizeArabic(kw).toLowerCase()));
        const hasQuestionTextarea = !!d.querySelector('textarea') && (combined.includes('ارسل') || combined.includes('إرسال') || combined.includes('submit') || combined.includes('اجابه') || combined.includes('إجابة') || combined.includes('answer'));

        if (matchedKeyword || hasQuestionTextarea) {
          return {
            dialog: d,
            reason: matchedKeyword || "أسئلة / مراجعة المشاركة"
          };
        }
      }
    } catch (_) {}
    return null;
  }

  async function dismissNonCriticalDialogs() {
    try {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).filter(isElementVisible);
      for (const d of dialogs) {
        if (findTextboxInDialog(d) || findSubmitButton(d)) continue;

        const text = (d.innerText || d.textContent || '').toLowerCase();
        const aria = (d.getAttribute('aria-label') || '').toLowerCase();
        const combined = `${text} ${aria}`;
        const isSecurityCritical = ['checkpoint', 'captcha', 'security check', 'تأكيد هويتك', 'تم قفل حسابك'].some((kw) => combined.includes(kw));
        if (isSecurityCritical) continue;

        const isNonCritical = NON_CRITICAL_DISMISS_WORDS.some((kw) => combined.includes(kw));
        const isParticipationPrompt = BLOCKING_GATE_KEYWORDS.some((kw) => combined.includes(kw.toLowerCase()));
        const hasCloseIconBtn = !!d.querySelector('div[aria-label="Close"], div[aria-label="إغلاق"], button[aria-label="Close"], button[aria-label="إغلاق"]');

        if (isNonCritical || isParticipationPrompt || hasCloseIconBtn) {
          const buttons = Array.from(d.querySelectorAll('button, [role="button"], div[tabindex="0"]')).filter(isElementVisible);
          // Prefer Skip / Not Now first, then explicit Close (✕) button
          let dismissBtn = buttons.find((btn) => {
            const btnText = (btn.innerText || btn.getAttribute('aria-label') || '').trim().toLowerCase();
            return ['not now', 'ليس الآن', 'ليس الان', 'تخطي', 'skip', 'لاحقاً', 'لاحقا', 'later', 'accept all', 'accept essential', 'decline optional'].some((kw) => btnText === kw || btnText.includes(kw));
          });
          if (!dismissBtn) {
            dismissBtn = buttons.find((btn) => {
              const btnAria = (btn.getAttribute('aria-label') || '').trim().toLowerCase();
              const btnTxt = (btn.innerText || '').trim().toLowerCase();
              return btnAria === 'close' || btnAria === 'إغلاق' || btnTxt === 'close' || btnTxt === 'إغلاق' || btnTxt === '✕' || btnTxt === '×';
            });
          }

          if (dismissBtn) {
            if (DEBUG) console.log("[FBGP] Auto-dismissing non-composer dialog via button:", dismissBtn.getAttribute('aria-label') || dismissBtn.innerText);
            await realClick(dismissBtn);
            await sleep(500);
          }
        }
      }
    } catch (_) {}
  }

  async function openComposerDialog(triggerEl, dialogTimeoutMs = 6000) {
    const MAX_RETRIES = 2;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      if (DEBUG) console.log(`[FBGP] Opening composer dialog (attempt ${attempt}/${MAX_RETRIES})...`);

      const openNow = findActiveComposerTextbox();
      if (openNow) return openNow;

      let targetEl = triggerEl;
      if (attempt > 1) {
        await dismissNonCriticalDialogs();
        const fresh = findComposerTrigger();
        if (fresh && fresh.el) targetEl = fresh.el;
      }

      if (targetEl) {
        await realClick(targetEl);
      }

      const start = Date.now();
      while (Date.now() - start < dialogTimeoutMs) {
        const found = findActiveComposerTextbox();
        if (found) {
          if (DEBUG) console.log("[FBGP] Composer dialog and textbox successfully opened!");
          return found;
        }

        // Fast-abort if clicking the composer trigger opened a mandatory Participation Review / Rules gate!
        const gate = findBlockingParticipationOrGateDialog();
        if (gate) {
          if (DEBUG) console.warn(`[FBGP] Blocking gate dialog appeared after clicking composer trigger: "${gate.reason}"`);
          return { blockedByGate: true, reason: gate.reason };
        }

        await sleep(350);
      }

      if (DEBUG) console.warn(`[FBGP] Composer dialog did not appear within timeout on attempt ${attempt}.`);
      await sleep(600);
    }
    return null;
  }

  function checkForBlockMessages() {
    try {
      const allText = (document.body ? document.body.innerText : '').toLowerCase();
      for (const phrase of BLOCK_PATTERNS) {
        if (allText.includes(phrase.toLowerCase())) {
          return { isBlocked: true, matchedText: phrase };
        }
      }
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).filter(isElementVisible);
      for (const d of dialogs) {
        const dText = (d.innerText || d.textContent || '').toLowerCase();
        for (const phrase of BLOCK_PATTERNS) {
          if (dText.includes(phrase.toLowerCase())) {
            return { isBlocked: true, matchedText: phrase };
          }
        }
      }
    } catch (_) {}
    return { isBlocked: false, matchedText: null };
  }

  function isLoginPage() {
    const path = window.location.pathname.toLowerCase();
    const href = window.location.href.toLowerCase();
    if (path.startsWith('/login') || href.includes('login.php') || href.includes('/login/')) {
      return true;
    }
    return !!document.querySelector('input[name="email"], input[name="pass"], #login_form');
  }

  function cleanPostText(text, isAutoMode = true) {
    if (!text || typeof text !== 'string') return "";
    const urlPattern = /(https?:\/\/[^\s]+)/gi;
    const parts = text.split(urlPattern);

    const cleanedParts = parts.map((part) => {
      if (/^https?:\/\//i.test(part)) return part;
      return part
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1")
        .replace(/(^|[^\*])\*([^\*]+)\*([^\*]|$)/g, "$1$2$3")
        .replace(/(^|[^_])_([^_]+)_([^_]|$)/g, "$1$2$3");
    });

    const finalResult = cleanedParts.join("");
    if (/FBGPURL\d+/.test(finalResult)) {
      throw new Error("TEXT_CORRUPTED: Corrupted URL placeholder detected in cleaned text.");
    }
    return finalResult;
  }

  function placeCursorInsideTextbox(textbox) {
    if (!textbox) return false;
    try {
      textbox.focus({ preventScroll: true });
      const targetNode = textbox.querySelector('p, div') || textbox;
      const range = document.createRange();
      range.selectNodeContents(targetNode);
      range.collapse(false);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
      document.dispatchEvent(new Event('selectionchange'));
      return document.activeElement === textbox || textbox.contains(document.activeElement);
    } catch (_) {
      return false;
    }
  }

  function isSelectionInsideTextbox(textbox) {
    if (!textbox) return false;
    const activeOk = document.activeElement === textbox || textbox.contains(document.activeElement);
    if (!activeOk) return false;
    try {
      const sel = window.getSelection();
      return !!(sel && sel.rangeCount > 0 && sel.anchorNode && textbox.contains(sel.anchorNode));
    } catch (_) {
      return activeOk;
    }
  }

  function textboxContainsInsertedText(textbox, expectedNormalized) {
    if (!textbox) return false;
    const boxText = normalizeArabic(textbox.innerText || textbox.textContent || '');
    if (!boxText || boxText.length < 2) return false;
    const firstMeaningfulLine = expectedNormalized
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0) || expectedNormalized;
    const probe = normalizeArabic(firstMeaningfulLine).slice(0, 15).trim();
    if (!probe) return boxText.length > 0;
    return boxText.includes(probe);
  }

  async function insertTextWithLineBreaks(textbox, text, dialog = null) {
    if (!textbox) return false;
    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    for (let attempt = 1; attempt <= 2; attempt++) {
      // Ensure the foreground composer textbox itself is clicked and actively focused
      if (!isSelectionInsideTextbox(textbox)) {
        await realClick(textbox);
        await sleep(150);
        placeCursorInsideTextbox(textbox);
        await sleep(150);
      }

      if (!isSelectionInsideTextbox(textbox)) {
        if (DEBUG) console.warn(`[FBGP] Focus/selection did not land inside composer textbox (attempt ${attempt}). Retrying focus...`);
        placeCursorInsideTextbox(textbox);
        await sleep(200);
      }

      // Method A: Synthetic ClipboardEvent paste while focus & selection are locked inside textbox
      if (isSelectionInsideTextbox(textbox)) {
        try {
          const dt = new DataTransfer();
          dt.setData('text/plain', normalized);
          const pasteEvent = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
            view: window
          });
          textbox.dispatchEvent(pasteEvent);
          await sleep(350);
        } catch (e) {
          if (DEBUG) console.warn("[FBGP] ClipboardEvent paste failed:", e);
        }

        if (textboxContainsInsertedText(textbox, normalized)) {
          const submitBtn = dialog ? findSubmitButton(dialog) : null;
          if (submitBtn && isButtonDisabled(submitBtn)) {
            textbox.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
            await sleep(200);
          }
          if (DEBUG) console.log("[FBGP] Text successfully inserted and verified inside composer textbox via paste.");
          return true;
        }
      }

      // Method B: execCommand ONLY when selection is strictly verified inside textbox (never writes to background DOM!)
      placeCursorInsideTextbox(textbox);
      await sleep(100);
      if (isSelectionInsideTextbox(textbox)) {
        try {
          const range = document.createRange();
          range.selectNodeContents(textbox);
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
          document.execCommand('insertText', false, normalized);
          await sleep(300);
        } catch (e) {
          if (DEBUG) console.warn("[FBGP] execCommand insertText failed:", e);
        }

        if (textboxContainsInsertedText(textbox, normalized)) {
          textbox.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
          await sleep(200);
          if (DEBUG) console.log("[FBGP] Text successfully inserted and verified inside composer textbox via insertText.");
          return true;
        }
      }

      await sleep(400);
    }

    if (DEBUG) console.error("[FBGP] Text verification inside composer textbox failed after all attempts.");
    return false;
  }

  const PRIMARY_SUBMIT_WORDS = ["post", "نشر", "publish"];

  function getSubmitButtonMatchRank(btn) {
    const aria = (btn.getAttribute('aria-label') || '').trim().toLowerCase();
    const text = (btn.innerText || '').trim().toLowerCase();
    if (PRIMARY_SUBMIT_WORDS.includes(aria) || PRIMARY_SUBMIT_WORDS.includes(text)) {
      return 2; // Exact Post/نشر/Publish primary button
    }
    for (const word of SUBMIT_BUTTON_WORDS) {
      if (aria === word || text === word) return 1;
    }
    return 0;
  }

  function findSubmitButton(dialog) {
    if (!dialog) return null;
    const candidates = [];

    const allButtons = Array.from(dialog.querySelectorAll('button, [role="button"]'));
    for (const btn of allButtons) {
      if (!isElementVisible(btn)) continue;
      if (getSubmitButtonMatchRank(btn) > 0) {
        candidates.push(btn);
      }
    }

    const allNodes = Array.from(dialog.querySelectorAll('span, div, b, strong'));
    for (const node of allNodes) {
      const text = (node.innerText || '').trim().toLowerCase();
      if (SUBMIT_BUTTON_WORDS.includes(text)) {
        const btnAncestor = node.closest('button, [role="button"]');
        if (btnAncestor && isElementVisible(btnAncestor) && !candidates.includes(btnAncestor)) {
          candidates.push(btnAncestor);
        }
      }
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      const aDisabled = isButtonDisabled(a);
      const bDisabled = isButtonDisabled(b);
      if (!aDisabled && bDisabled) return -1;
      if (aDisabled && !bDisabled) return 1;

      const aRank = getSubmitButtonMatchRank(a);
      const bRank = getSubmitButtonMatchRank(b);
      if (aRank !== bRank) return bRank - aRank; // Strongly prefer "Post"/"نشر" over "Share"/"مشاركة"

      const rectA = a.getBoundingClientRect();
      const rectB = b.getBoundingClientRect();
      return rectB.top - rectA.top; // Lowest on screen first
    });

    return candidates[0];
  }

  async function waitForEnabledSubmitButton(dialog, timeoutMs = 15000) {
    const start = Date.now();
    let nudgedTextbox = false;
    while (Date.now() - start < timeoutMs) {
      const btn = findSubmitButton(dialog);
      if (btn && !isButtonDisabled(btn)) return btn;
      if (!nudgedTextbox && Date.now() - start > 2500) {
        nudgedTextbox = true;
        const tb = findTextboxInDialog(dialog);
        if (tb) {
          try {
            tb.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
          } catch (_) {}
        }
      }
      await sleep(400);
    }
    const finalBtn = findSubmitButton(dialog);
    return (finalBtn && !isButtonDisabled(finalBtn)) ? finalBtn : null;
  }

  // ==========================================
  // IMAGE UPLOAD HELPERS (File input, Drop, Paste, Toolbar Fallback)
  // ==========================================

  function dataUrlToFile(imgObj, index = 0) {
    try {
      const dataUrl = imgObj && imgObj.dataUrl;
      if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return null;
      const header = dataUrl.slice(0, commaIdx);
      const base64Data = dataUrl.slice(commaIdx + 1);
      const metaMatch = header.match(/data:([^;]+);base64/i);
      const mimeType = (imgObj.type && imgObj.type.includes('/')) ? imgObj.type : (metaMatch ? metaMatch[1] : 'image/png');
      const binaryStr = atob(base64Data);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const ext = (mimeType.split('/')[1] || 'png').split('+')[0];
      const fileName = imgObj.name || `image_${index + 1}.${ext}`;
      return new File([bytes], fileName, { type: mimeType, lastModified: Date.now() });
    } catch (e) {
      if (DEBUG) console.warn("[FBGP] dataUrlToFile error:", e);
      return null;
    }
  }

  function getComposerImagePreviewCount(dialog) {
    if (!dialog) return 0;
    let count = 0;
    const imgs = Array.from(dialog.querySelectorAll('img'));
    for (const img of imgs) {
      if (!isElementVisible(img)) continue;
      const src = img.getAttribute('src') || '';
      const rect = img.getBoundingClientRect();
      // Attached composer images are blob:/data: or larger than user avatars/emojis (36-40px)
      if (src.startsWith('blob:') || src.startsWith('data:image')) {
        if (rect.width >= 48 && rect.height >= 48) count++;
      } else if (rect.width >= 90 && rect.height >= 90) {
        count++;
      }
    }
    return count;
  }

  function hasUploadedImagePreview(dialog, beforeCount) {
    if (!dialog) return false;
    if (getComposerImagePreviewCount(dialog) > beforeCount) return true;
    const editOrRemoveBtns = Array.from(dialog.querySelectorAll('button, [role="button"]')).filter((b) => {
      if (!isElementVisible(b)) return false;
      const label = (b.getAttribute('aria-label') || b.innerText || '').trim().toLowerCase();
      return (
        label === 'edit all' ||
        label === 'تعديل الكل' ||
        label === 'edit' ||
        label === 'تعديل' ||
        label.includes('remove') ||
        label.includes('إزالة') ||
        label.includes('حذف الصورة')
      );
    });
    return editOrRemoveBtns.length > 0;
  }

  function findComposerFileInputs(dialog) {
    if (!dialog) return [];
    const allInputs = Array.from(dialog.querySelectorAll('input[type="file"]'));
    return allInputs.sort((a, b) => {
      const aAcc = (a.getAttribute('accept') || '').toLowerCase();
      const bAcc = (b.getAttribute('accept') || '').toLowerCase();
      const aImg = aAcc.includes('image') ? 1 : 0;
      const bImg = bAcc.includes('image') ? 1 : 0;
      if (aImg !== bImg) return bImg - aImg;
      const aMult = a.hasAttribute('multiple') ? 1 : 0;
      const bMult = b.hasAttribute('multiple') ? 1 : 0;
      return bMult - aMult;
    });
  }

  function assignFilesToInput(fileInput, files) {
    if (!fileInput || !files || files.length === 0) return false;
    try {
      const dt = new DataTransfer();
      const supportsMultiple = fileInput.hasAttribute('multiple') || fileInput.multiple;
      const list = supportsMultiple ? files : [files[0]];
      for (const f of list) {
        dt.items.add(f);
      }
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      fileInput.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      return true;
    } catch (e) {
      if (DEBUG) console.warn("[FBGP] assignFilesToInput error:", e);
      return false;
    }
  }

  function findPhotoToolbarButton(dialog) {
    if (!dialog) return null;
    const phrases = [
      'photo/video',
      'صورة/فيديو',
      'صور/فيديو',
      'add photos/videos',
      'إضافة صور/مقاطع فيديو',
      'إضافة صورة',
      'add photo',
      'photo',
      'صورة'
    ];
    const buttons = Array.from(dialog.querySelectorAll('button, [role="button"]')).filter(isElementVisible);
    for (const phrase of phrases) {
      for (const btn of buttons) {
        const aria = (btn.getAttribute('aria-label') || '').trim().toLowerCase();
        const text = (btn.innerText || '').trim().toLowerCase();
        if (aria === phrase || text === phrase || aria.includes(phrase) || text.includes(phrase)) {
          return btn;
        }
      }
    }
    return null;
  }

  async function waitForPreviewAppearance(dialog, beforeCount, timeoutMs = 3500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (hasUploadedImagePreview(dialog, beforeCount)) return true;
      await sleep(250);
    }
    return false;
  }

  async function attachImagesToComposer(dialog, textbox, rawImages) {
    const files = (Array.isArray(rawImages) ? rawImages : [])
      .map((img, i) => dataUrlToFile(img, i))
      .filter(Boolean);

    if (files.length === 0) return { ok: true, count: 0 };

    reportStage("uploading_images", `يرفق ${files.length} صورة`);
    if (DEBUG) console.log(`[FBGP] Attaching ${files.length} image(s) to composer...`);

    const beforeCount = getComposerImagePreviewCount(dialog);
    let previewAppeared = false;

    // Strategy 1: Direct <input type="file"> already mounted inside the composer dialog
    const existingInputs = findComposerFileInputs(dialog);
    for (const inp of existingInputs) {
      if (DEBUG) console.log("[FBGP] Strategy 1: Trying existing <input type='file'> inside dialog...");
      if (assignFilesToInput(inp, files)) {
        if (await waitForPreviewAppearance(dialog, beforeCount, 3500)) {
          previewAppeared = true;
          break;
        }
      }
    }

    // Strategy 2: Drag & Drop files onto textbox / dialog dropzone
    if (!previewAppeared) {
      if (DEBUG) console.log("[FBGP] Strategy 2: Trying Drag & Drop files onto composer...");
      try {
        const dt = new DataTransfer();
        files.forEach((f) => dt.items.add(f));
        const dropTarget = textbox || dialog;
        for (const evtName of ['dragenter', 'dragover', 'drop']) {
          const evt = new DragEvent(evtName, {
            bubbles: true,
            cancelable: true,
            dataTransfer: dt
          });
          dropTarget.dispatchEvent(evt);
          if (dropTarget !== dialog) {
            dialog.dispatchEvent(new DragEvent(evtName, {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt
            }));
          }
          await sleep(80);
        }
        if (await waitForPreviewAppearance(dialog, beforeCount, 3000)) {
          previewAppeared = true;
        }
      } catch (e) {
        if (DEBUG) console.warn("[FBGP] Drag & drop fallback error:", e);
      }
    }

    // Strategy 3: Paste image files into collapsed textbox cursor
    if (!previewAppeared && textbox) {
      if (DEBUG) console.log("[FBGP] Strategy 3: Trying ClipboardEvent image paste into textbox...");
      try {
        placeCursorInsideTextbox(textbox); // Collapsed at end so typed text is never overwritten!
        await sleep(100);
        const dt = new DataTransfer();
        files.forEach((f) => dt.items.add(f));
        const pasteEvt = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
          view: window
        });
        textbox.dispatchEvent(pasteEvt);
        if (await waitForPreviewAppearance(dialog, beforeCount, 3000)) {
          previewAppeared = true;
        }
      } catch (e) {
        if (DEBUG) console.warn("[FBGP] Image paste fallback error:", e);
      }
    }

    // Strategy 4: Expand Photo/Video toolbar button (with OS file picker suppressed) then attach to mounted <input type="file">
    if (!previewAppeared) {
      const photoBtn = findPhotoToolbarButton(dialog);
      if (photoBtn) {
        if (DEBUG) console.log("[FBGP] Strategy 4: Clicking Photo/Video toolbar button with OS file picker suppressed...");
        try {
          document.documentElement.setAttribute('data-fbgp-suppress-file-picker', '1');
          await realClick(photoBtn);
          await sleep(900);
        } finally {
          document.documentElement.removeAttribute('data-fbgp-suppress-file-picker');
        }

        const mountedInputs = findComposerFileInputs(dialog);
        for (const inp of mountedInputs) {
          if (assignFilesToInput(inp, files)) {
            if (await waitForPreviewAppearance(dialog, beforeCount, 4000)) {
              previewAppeared = true;
              break;
            }
          }
        }
      }
    }

    if (!previewAppeared) {
      return { ok: false, count: 0, error: "IMAGE_UPLOAD_FAILED" };
    }

    // Wait up to IMAGE_UPLOAD_TIMEOUT_MS (25s) for upload progressbar to finish and Post button to enable
    const uploadStart = Date.now();
    while (Date.now() - uploadStart < INTERNAL_WAITS.IMAGE_UPLOAD_TIMEOUT_MS) {
      const uploadingProgress = Array.from(dialog.querySelectorAll('[role="progressbar"]')).filter(isElementVisible);
      const submitBtn = findSubmitButton(dialog);
      if (uploadingProgress.length === 0 && submitBtn && !isButtonDisabled(submitBtn)) {
        if (DEBUG) console.log("[FBGP] Image upload finished and Post button is enabled!");
        return { ok: true, count: files.length };
      }
      await sleep(350);
    }

    // Even if progressbar check timed out, verify whether preview + button are ready
    const finalBtn = findSubmitButton(dialog);
    if (hasUploadedImagePreview(dialog, beforeCount) && finalBtn && !isButtonDisabled(finalBtn)) {
      return { ok: true, count: files.length };
    }

    return { ok: false, count: 0, error: "IMAGE_UPLOAD_TIMEOUT" };
  }

  function isLoadingSubmissionDialog(dialog) {
    if (!dialog) return false;
    if (dialog.getAttribute('aria-busy') === 'true') return true;
    if (dialog.querySelector('[role="progressbar"], [aria-busy="true"], div[data-visualcompletion="loading-state"]')) {
      return true;
    }
    const dText = (dialog.innerText || '').toLowerCase();
    return (
      dText.includes('جاري النشر') ||
      dText.includes('يتم النشر') ||
      dText.includes('جاري الإرسال') ||
      dText.includes('جاري التحميل') ||
      dText.includes('posting') ||
      dText.includes('publishing') ||
      dText.includes('submitting') ||
      dText.includes('sharing')
    );
  }

  function checkSuccessToastImmediate() {
    try {
      const toasts = Array.from(document.querySelectorAll('[role="status"], [role="alert"], div[aria-live="polite"]')).filter(isElementVisible);
      const successPhrases = [
        'تم نشر منشورك',
        'تمت مشاركة منشورك',
        'تم نشر المنشور',
        'تمت إضافة منشورك',
        'your post has been shared',
        'your post was shared',
        'your post is now published',
        'post shared'
      ];
      for (const t of toasts) {
        if (t.closest && t.closest('[role="article"]')) continue;
        const txt = (t.innerText || t.textContent || '').toLowerCase();
        if (successPhrases.some((p) => txt.includes(p))) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  async function waitForSubmissionEffect(dialog, initialTextboxHadText, waitMs = 3500) {
    const clickStart = Date.now();
    while (Date.now() - clickStart < waitMs) {
      if (!isElementVisible(dialog) || !document.body.contains(dialog)) {
        return true;
      }
      if (isLoadingSubmissionDialog(dialog)) {
        return true;
      }
      const currentBtn = findSubmitButton(dialog);
      if (!currentBtn || isButtonDisabled(currentBtn)) {
        return true;
      }
      if (initialTextboxHadText) {
        const tbNow = findTextboxInDialog(dialog);
        if (!tbNow || (tbNow.innerText || '').trim().length === 0) {
          return true;
        }
      }
      if (checkPendingApprovalImmediate() || checkSuccessToastImmediate()) {
        return true;
      }
      await sleep(180);
    }
    return false;
  }

  async function executeSubmitClickWithVerification(dialog) {
    if (!dialog) return { success: false };
    if (dialog.dataset && dialog.dataset.fbgpSubmitting === '1') {
      if (DEBUG) console.warn("[FBGP] Submit already triggered for this dialog; preventing duplicate submit.");
      return { success: true, attempt: 'guarded' };
    }

    const tbInitial = findTextboxInDialog(dialog);
    const initialTextboxHadText = !!(tbInitial && (tbInitial.innerText || '').trim().length > 0);

    const btn = await waitForEnabledSubmitButton(dialog, INTERNAL_WAITS.SUBMIT_ENABLED_TIMEOUT_MS);
    if (!btn) {
      if (DEBUG) console.warn("[FBGP] Enabled submit button not found after waiting.");
      return { success: false };
    }

    // Attempt 1: Native click via realClick (with full mouse/pointer metadata & React compatibility)
    if (DEBUG) console.log("[FBGP] Submit click attempt 1/3...");
    await realClick(btn);
    if (await waitForSubmissionEffect(dialog, initialTextboxHadText, 3500)) {
      if (dialog.dataset) dialog.dataset.fbgpSubmitting = '1';
      if (DEBUG) console.log("[FBGP] Submit click had observable effect on attempt 1!");
      return { success: true, attempt: 1 };
    }

    // Attempt 2 (ONLY if Attempt 1 produced zero effect): Click inner span/node or button directly
    if (!isElementVisible(dialog) || !document.body.contains(dialog)) {
      return { success: true, attempt: 1 };
    }
    const btn2 = await waitForEnabledSubmitButton(dialog, 1500);
    if (btn2 && !isButtonDisabled(btn2)) {
      if (DEBUG) console.warn("[FBGP] Attempt 1 showed no effect. Trying attempt 2/3...");
      try {
        const innerTarget = btn2.querySelector('span, div') || btn2;
        if (typeof innerTarget.click === 'function') innerTarget.click();
        else btn2.click();
      } catch (_) {}
      if (await waitForSubmissionEffect(dialog, initialTextboxHadText, 3500)) {
        if (dialog.dataset) dialog.dataset.fbgpSubmitting = '1';
        if (DEBUG) console.log("[FBGP] Submit click had observable effect on attempt 2!");
        return { success: true, attempt: 2 };
      }
    } else if (!btn2 || isButtonDisabled(btn2)) {
      if (dialog.dataset) dialog.dataset.fbgpSubmitting = '1';
      return { success: true, attempt: '1-delayed' };
    }

    // Attempt 3 (ONLY if Attempts 1 & 2 had zero effect): Enter key fallback
    const btn3 = findSubmitButton(dialog);
    if (btn3 && !isButtonDisabled(btn3)) {
      if (DEBUG) console.warn("[FBGP] Attempt 2 showed no effect. Trying attempt 3/3 (Enter key fallback)...");
      try {
        btn3.focus({ preventScroll: true });
        btn3.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        btn3.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        if (await waitForSubmissionEffect(dialog, initialTextboxHadText, 3000)) {
          if (dialog.dataset) dialog.dataset.fbgpSubmitting = '1';
          return { success: true, attempt: '3-enter' };
        }
      } catch (_) {}
    }

    return { success: false };
  }

  function checkPendingApprovalImmediate() {
    try {
      const allText = (document.body ? document.body.innerText : '').toLowerCase();
      for (const kw of PENDING_APPROVAL_KEYWORDS) {
        if (allText.includes(kw.toLowerCase())) return true;
      }
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).filter(isElementVisible);
      for (const d of dialogs) {
        const text = (d.innerText || d.textContent || '').toLowerCase();
        for (const kw of PENDING_APPROVAL_KEYWORDS) {
          if (text.includes(kw.toLowerCase())) return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function getSearchSnippet(fullText) {
    if (!fullText) return "";
    const noUrls = fullText.replace(/https?:\/\/[^\s]+/gi, '').trim();
    const clean = normalizeArabic(noUrls);
    return clean.slice(0, 35);
  }

  // ==========================================
  // FEED VERIFICATION - NO RELOAD (Part F & Part D: 25s window, polling 500ms)
  // ==========================================

  async function verifyPostInFeed(textSnippet) {
    if (!textSnippet || textSnippet.length < 5) return false;
    if (DEBUG) console.log(`[FBGP] Layer 2 Feed check: searching for snippet: "${textSnippet}" (window 25s, no reload)...`);
    reportStage("feed_verification", "فحص النشر في المنشورات");

    const start = Date.now();
    const windowMs = INTERNAL_WAITS.VERIFY_POLLING_WINDOW_MS; // 25s window

    function scanArticles() {
      const articles = Array.from(document.querySelectorAll('[role="article"], div[data-pagelet*="FeedUnit"], div[data-ad-preview="message"]'));
      for (const art of articles) {
        if (!isElementVisible(art)) continue;
        const norm = normalizeArabic(art.innerText || art.textContent || "");
        if (norm.includes(textSnippet)) return true;
      }
      return false;
    }

    while (Date.now() - start < windowMs) {
      if (scanArticles()) {
        if (DEBUG) console.log("[FBGP] Post successfully verified in feed!");
        return true;
      }
      await sleep(1000);
    }

    if (DEBUG) console.log("[FBGP] Post not found in feed within verification window. Marking unverified.");
    return false;
  }

  // ==========================================
  // CLEAN EXIT GUARD (Part B.3)
  // ==========================================

  async function cleanCloseAnyOpenComposer() {
    try {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).filter(isElementVisible);
      for (const dialog of dialogs) {
        const closeSelectors = [
          'div[aria-label="Close"]',
          'div[aria-label="إغلاق"]',
          'button[aria-label="Close"]',
          'button[aria-label="إغلاق"]',
          'div[aria-label="Discard"]',
          'div[aria-label="تجاهل"]',
          'button[aria-label="Discard"]',
          'button[aria-label="تجاهل"]'
        ];
        let closeBtn = dialog.querySelector(closeSelectors.join(', '));
        if (!closeBtn) {
          const allBtns = Array.from(dialog.querySelectorAll('button, [role="button"]'));
          closeBtn = allBtns.find((b) => {
            const t = (b.innerText || b.getAttribute('aria-label') || '').toLowerCase().trim();
            return t === 'close' || t === 'إغلاق' || t === 'discard' || t === 'تجاهل';
          });
        }

        if (closeBtn) {
          if (DEBUG) console.log("[FBGP] Clean exit: Clicking composer close button...");
          await realClick(closeBtn);
          await sleep(600);

          const confirmDialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
          if (confirmDialog && isElementVisible(confirmDialog)) {
            const discardPhrases = ['discard', 'leave', 'تجاهل المنشور', 'تجاهل', 'مغادرة'];
            const confirmBtns = Array.from(confirmDialog.querySelectorAll('button, [role="button"]'));
            const discardBtn = confirmBtns.find((b) => {
              const t = (b.innerText || b.getAttribute('aria-label') || '').toLowerCase().trim();
              return discardPhrases.some((p) => t === p || t.includes(p));
            });
            if (discardBtn) {
              if (DEBUG) console.log("[FBGP] Clean exit: Clicking discard confirmation button...");
              await realClick(discardBtn);
              await sleep(500);
            }
          }
        }
      }
    } catch (e) {
      if (DEBUG) console.warn("[FBGP] cleanCloseAnyOpenComposer error:", e);
    }
  }

  // ==========================================
  // MAIN POST EXECUTION FLOW
  // ==========================================

  async function runFillPost(rawText, mode = "auto", options = {}) {
    const runMode = (mode === "semi" || mode === "dry") ? mode : "auto";
    const shouldSubmit = options.submit !== false && runMode === "auto";
    const stripMarkdown = options.stripMarkdown !== false;
    const verifyPosts = options.verifyPosts === true;
    const submitConfirmTimeout = INTERNAL_WAITS.CONFIRM_DIALOG_CLOSED_TIMEOUT_MS; // Fixed 40s

    console.log(`[FBGP] runFillPost starting: mode=${runMode} submit=${shouldSubmit} verifyPosts=${verifyPosts}`);

    try {
      // 1. Check for block messages
      const initialBlock = checkForBlockMessages();
      if (initialBlock.isBlocked) {
        sendSafeMessage({
          type: "POST_RESULT",
          ok: false,
          code: "BLOCK_SUSPECTED",
          message: `فيسبوك أظهر رسالة حظر/تقييد: "${initialBlock.matchedText}".`,
          matchedText: initialBlock.matchedText
        });
        await cleanCloseAnyOpenComposer();
        return;
      }

      // 2. Wait for page readiness (progressbar gone & content loaded) (timeout 25s)
      reportStage("reading", "يقرأ الصفحة");
      const readyState = await waitForPageReady(INTERNAL_WAITS.PAGE_READY_TIMEOUT_MS);
      if (!readyState.ok) {
        if (readyState.reason === "PAGE_NOT_READY") {
          sendSafeMessage({
            type: "POST_RESULT",
            ok: false,
            code: "PAGE_NOT_READY",
            message: "الصفحة لم تكتمل في التحميل وما زال شريط التحميل ظاهراً لأكثر من 25 ثانية.",
            diagnostic: collectDiagnosticDump()
          });
          await cleanCloseAnyOpenComposer();
          return;
        } else if (readyState.reason === "BLOCK_SUSPECTED") {
          sendSafeMessage({
            type: "POST_RESULT",
            ok: false,
            code: "BLOCK_SUSPECTED",
            message: `فيسبوك أظهر رسالة حظر/تقييد: "${readyState.matchedText}".`,
            matchedText: readyState.matchedText
          });
          await cleanCloseAnyOpenComposer();
          return;
        }
      }

      // 3. Runtime Group Name Detection
      const detectedName = detectGroupAuthoritativeName();
      if (detectedName) {
        sendSafeMessage({
          type: "UPDATE_GROUP_NAME",
          url: window.location.href,
          name: detectedName
        });
      }

      // 4. Dismiss any intro/participation popup once, then check if group is still gated before looking for trigger
      await dismissNonCriticalDialogs();

      const preGate = findBlockingParticipationOrGateDialog();
      if (preGate) {
        sendSafeMessage({
          type: "POST_RESULT",
          ok: false,
          code: "UNEXPECTED_DIALOG",
          message: `المجموعة تطلب إكمال "${preGate.reason}" قبل السماح بالنشر — تم إغلاقها وتخطيها تلقائياً.`,
          diagnostic: collectDiagnosticDump()
        });
        return;
      }

      // Find composer trigger
      let trigger = findComposerTrigger();
      if (!trigger) {
        await sleep(800);
        await dismissNonCriticalDialogs();
        trigger = findComposerTrigger();
      }

      if (!trigger) {
        const gateAfter = findBlockingParticipationOrGateDialog();
        if (gateAfter) {
          sendSafeMessage({
            type: "POST_RESULT",
            ok: false,
            code: "UNEXPECTED_DIALOG",
            message: `المجموعة تطلب إكمال "${gateAfter.reason}" قبل السماح بالنشر — تم تخطيها تلقائياً.`,
            diagnostic: collectDiagnosticDump()
          });
          return;
        }
        const classified = classifyComposerMissing();
        const diag = collectDiagnosticDump();
        sendSafeMessage({
          type: "POST_RESULT",
          ok: false,
          code: classified.code,
          message: classified.message,
          diagnostic: diag
        });
        return;
      }

      // 5. Open composer dialog
      let composerDialog = null;
      let textbox = null;

      if (trigger.isAlreadyOpen) {
        const active = findActiveComposerTextbox();
        if (active) {
          composerDialog = active.dialog;
          textbox = active.textbox;
        }
      } else {
        const opened = await openComposerDialog(trigger.el, 6000);
        if (opened && opened.blockedByGate) {
          sendSafeMessage({
            type: "POST_RESULT",
            ok: false,
            code: "UNEXPECTED_DIALOG",
            message: `المجموعة تطلب إكمال "${opened.reason}" قبل السماح بالنشر — تم إغلاقها والانتقال للتالية فوراً.`,
            diagnostic: collectDiagnosticDump()
          });
          return;
        }
        if (opened) {
          composerDialog = opened.dialog;
          textbox = opened.textbox;
        }
      }

      if (!composerDialog || !textbox) {
        const classified = classifyComposerMissing();
        const diag = collectDiagnosticDump();
        sendSafeMessage({
          type: "POST_RESULT",
          ok: false,
          code: classified.code === "COMPOSER_NOT_FOUND" ? "COMPOSER_NOT_FOUND" : classified.code,
          message: "تعذر فتح نافذة محرر المنشور بعد النقر على زر الكتابة.",
          diagnostic: diag
        });
        return;
      }

      // Fixed 1.5s pause after dialog opens before interacting (Part D)
      await sleep(INTERNAL_WAITS.AFTER_DIALOG_OPEN_MS);

      // 6. Insert text with line breaks
      reportStage("typing", "يكتب البوست");

      let text = rawText;
      if (stripMarkdown) {
        try {
          text = cleanPostText(rawText, true);
        } catch (cleanErr) {
          sendSafeMessage({
            type: "POST_RESULT",
            ok: false,
            code: "TEXT_CORRUPTED",
            message: "تم إلغاء النشر لوجود خطأ في معالجة الروابط (FBGPURL).",
            diagnostic: cleanErr.message
          });
          await cleanCloseAnyOpenComposer();
          return;
        }
      }

      const filled = await insertTextWithLineBreaks(textbox, text, composerDialog);
      if (!filled) {
        const diag = collectDiagnosticDump(composerDialog);
        sendSafeMessage({
          type: "POST_RESULT",
          ok: false,
          code: "FILL_FAILED",
          message: "تعذر إدراج نص المنشور داخل حقل الكتابة.",
          diagnostic: diag
        });
        await cleanCloseAnyOpenComposer();
        return;
      }

      // 6b. Attach and upload images if provided
      const incomingImages = Array.isArray(options.images) ? options.images : [];
      if (incomingImages.length > 0) {
        const allowFallback = options.allowTextOnlyFallback !== false;
        const imgResult = await attachImagesToComposer(composerDialog, textbox, incomingImages);
        if (!imgResult.ok) {
          if (!allowFallback) {
            const diag = collectDiagnosticDump(composerDialog);
            sendSafeMessage({
              type: "POST_RESULT",
              ok: false,
              code: imgResult.error || "IMAGE_UPLOAD_FAILED",
              message: "تعذر رفع الصور المرفقة مع المنشور داخل فيسبوك.",
              diagnostic: diag
            });
            await cleanCloseAnyOpenComposer();
            return;
          }
          if (DEBUG) console.warn("[FBGP] Image attachment failed, continuing with text-only fallback as configured.");
        } else {
          // Verify text is still present in case Facebook remounted the Lexical box after switching to photo layout
          const currentTb = findTextboxInDialog(composerDialog) || textbox;
          if (currentTb && !textboxContainsInsertedText(currentTb, text)) {
            if (DEBUG) console.log("[FBGP] Re-inserting text after photo mode layout switch...");
            await insertTextWithLineBreaks(currentTb, text, composerDialog);
          }
        }
      }

      // Link preview wait ONLY when a URL exists and no images are attached
      if (incomingImages.length === 0 && /(https?:\/\/[^\s]+)/.test(text)) {
        reportStage("url_preview", "ينتظر معاينة الرابط");
        await sleep(INTERNAL_WAITS.LINK_PREVIEW_WAIT_MS);
      }

      // 7. If semi-mode: stop here
      if (!shouldSubmit || runMode === "semi") {
        if (DEBUG) console.log("[FBGP] Semi-automatic mode: Waiting for user to click Post manually.");
        sendSafeMessage({
          type: "POST_RESULT",
          ok: true,
          mode: "semi",
          status: "semi_ready",
          message: "تم تجهيز البوست بنجاح، اضغط نشر بنفسك."
        });
        return;
      }

      // 8. Execute Submit Click (Auto Mode)
      reportStage("submitting", "ينشر");

      const submitResult = await executeSubmitClickWithVerification(composerDialog);
      if (!submitResult.success) {
        const diag = collectDiagnosticDump(composerDialog);
        sendSafeMessage({
          type: "POST_RESULT",
          ok: false,
          code: "SUBMIT_NOT_CLICKED",
          message: "تعذر النقر على زر النشر (Post/نشر) بعد 3 محاولات متتالية.",
          diagnostic: diag
        });
        await cleanCloseAnyOpenComposer();
        return;
      }

      // 9. Confirm dialog disappears or submission completes (timeout 40s)
      if (DEBUG) console.log(`[FBGP] Waiting up to ${submitConfirmTimeout / 1000}s for dialog to disappear or confirmation...`);
      const confirmStart = Date.now();
      let dialogClosed = false;

      while (Date.now() - confirmStart < submitConfirmTimeout) {
        const postBlock = checkForBlockMessages();
        if (postBlock.isBlocked) {
          sendSafeMessage({
            type: "POST_RESULT",
            ok: false,
            code: "BLOCK_SUSPECTED",
            message: `فيسبوك أظهر رسالة حظر بعد الضغط على نشر: "${postBlock.matchedText}".`,
            matchedText: postBlock.matchedText
          });
          await cleanCloseAnyOpenComposer();
          return;
        }

        if (!isElementVisible(composerDialog) || !document.body.contains(composerDialog)) {
          dialogClosed = true;
          break;
        }

        const dialogText = (composerDialog.innerText || '').toLowerCase();
        if (
          dialogText.includes("something went wrong") ||
          dialogText.includes("حدث خطأ") ||
          dialogText.includes("couldn't post") ||
          dialogText.includes("تعذر نشر") ||
          dialogText.includes("تعذر إرسال") ||
          dialogText.includes("failed to post")
        ) {
          const diag = collectDiagnosticDump(composerDialog);
          sendSafeMessage({
            type: "POST_RESULT",
            ok: false,
            code: "SUBMIT_FAILED",
            message: "ظهرت رسالة خطأ داخل نافذة النشر في فيسبوك.",
            diagnostic: diag
          });
          await cleanCloseAnyOpenComposer();
          return;
        }

        if (checkPendingApprovalImmediate() || checkSuccessToastImmediate()) {
          dialogClosed = true;
          break;
        }

        // Composer textbox & submit button both cleared cleanly (dialog wrapper retained by Facebook)
        const tbStillPresent = !!findTextboxInDialog(composerDialog);
        const btnStillPresent = !!findSubmitButton(composerDialog);
        if (!tbStillPresent && !btnStillPresent && !isLoadingSubmissionDialog(composerDialog)) {
          await sleep(400);
          const refreshedText = (composerDialog.innerText || '').toLowerCase();
          if (
            !refreshedText.includes("something went wrong") &&
            !refreshedText.includes("حدث خطأ") &&
            !refreshedText.includes("تعذر نشر")
          ) {
            dialogClosed = true;
            break;
          }
        }

        await sleep(200);
      }

      if (!dialogClosed) {
        const diag = collectDiagnosticDump(composerDialog);
        sendSafeMessage({
          type: "POST_RESULT",
          ok: false,
          code: "SUBMIT_FAILED",
          message: `ظلت نافذة النشر مفتوحة لأكثر من ${submitConfirmTimeout / 1000} ثانية بعد النقر على زر النشر.`,
          diagnostic: diag
        });
        await cleanCloseAnyOpenComposer();
        return;
      }

      // 10. Post-submit outcome & instant close unless feed verification is explicitly enabled
      let finalStatus = "submitted_unverified";
      let finalMessage = "تم الضغط على نشر وإغلاق المجموعة فوراً ✓";
      const searchSnippet = getSearchSnippet(text);

      if (!verifyPosts) {
        // Immediate check only (0ms extra stay on group page!)
        if (checkPendingApprovalImmediate()) {
          finalStatus = "pending_approval";
          finalMessage = "تم إرسال المنشور (بانتظار موافقة المسؤول)";
        }

        sendSafeMessage({
          type: "POST_RESULT",
          ok: true,
          status: finalStatus,
          message: finalMessage,
          diagnostic: null
        });
        return;
      }

      // Optional Real Verification mode (when user explicitly enabled verifyPosts)
      const layer1Start = Date.now();
      let isPending = false;
      while (Date.now() - layer1Start < 3000) {
        if (checkPendingApprovalImmediate()) {
          isPending = true;
          finalStatus = "pending_approval";
          finalMessage = "تم إرسال المنشور (بانتظار موافقة المسؤول)";
          break;
        }
        await sleep(300);
      }

      if (!isPending) {
        const inFeed = await verifyPostInFeed(searchSnippet);
        if (inFeed) {
          finalStatus = "posted_verified";
          finalMessage = "تم النشر وتأكيد ظهوره في المنشورات بنجاح ✓";
        }
      }

      await cleanCloseAnyOpenComposer();

      const finalDiagnostic = (finalStatus === "submitted_unverified")
        ? collectUnverifiedDiagnostic(searchSnippet)
        : null;

      sendSafeMessage({
        type: "POST_RESULT",
        ok: true,
        status: finalStatus,
        message: finalMessage,
        diagnostic: finalDiagnostic
      });

    } catch (err) {
      if (DEBUG) console.error("[FBGP] Unexpected error in runFillPost:", err);
      await cleanCloseAnyOpenComposer();
      sendSafeMessage({
        type: "POST_RESULT",
        ok: false,
        code: "TIMEOUT",
        message: `حدث خطأ غير متوقع: ${err.message || 'خطأ غير معروف'}`,
        diagnostic: collectDiagnosticDump()
      });
    } finally {
      isFillPostRunning = false;
    }
  }

  // Message listener
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "FILL_POST") {
      const itemKey = msg.groupItemKey ? String(msg.groupItemKey) : null;
      if (isFillPostRunning) {
        if (DEBUG) console.warn("[FBGP] FILL_POST ignored: already executing in this tab.");
        sendResponse({ status: "already_running" });
        return true;
      }
      if (itemKey && handledRunKeys.has(itemKey)) {
        if (DEBUG) console.warn(`[FBGP] FILL_POST ignored: duplicate itemKey "${itemKey}" already handled in this tab.`);
        sendResponse({ status: "duplicate_ignored" });
        return true;
      }
      if (itemKey) handledRunKeys.add(itemKey);
      isFillPostRunning = true;

      runFillPost(msg.text, msg.mode, {
        submit: msg.submit,
        speedFactor: msg.speedFactor,
        images: msg.images,
        allowTextOnlyFallback: msg.allowTextOnlyFallback,
        blockDetectionEnabled: msg.blockDetectionEnabled,
        verifyPosts: msg.verifyPosts,
        settings: msg.settings
      });
      sendResponse({ status: "started" });
      return true;
    }

    if (msg.type === "CLEAN_EXIT") {
      cleanCloseAnyOpenComposer().then(() => sendResponse({ status: "closed" }));
      return true;
    }
  });

  sendSafeMessage({ type: "CONTENT_POST_READY" });
})();
