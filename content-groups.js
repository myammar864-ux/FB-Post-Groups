// content-groups.js - Injected into facebook.com/groups/joins/ to fetch joined groups (Phase 5.1)

const DEBUG = true;

(function () {
  if (window.__FB_GROUP_POSTER_RUNNING__) {
    if (DEBUG) console.log("[FBGP] Another fetch task is already running in this tab. Ignoring.");
    return;
  }
  window.__FB_GROUP_POSTER_RUNNING__ = true;

  if (DEBUG) console.log("[FBGP] content-groups.js loaded and started.");

  // Slugs that should NEVER be treated as valid groups
  const EXCLUDED_SLUGS = new Set([
    'joins', 'joined', 'feed', 'discover', 'create', 'notifications',
    'categories', 'search', 'settings', 'chats', 'your_groups',
    'permalink', 'member', 'members', 'posts', 'about', 'events',
    'media', 'files', 'buy_sell_discussion', 'hashtag', 'user',
    'expert_directory', 'manage', 'recommendations'
  ]);

  const GENERIC_WORDS = new Set([
    'view', 'visit', 'group', 'view group', 'visit group', 'join', 'joined',
    'عرض', 'زيارة', 'مجموعة', 'عرض المجموعة', 'زيارة المجموعة', 'انضمام', 'تم الانضمام'
  ]);

  const INVISIBLE_DIRECTION_REGEX = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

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

  const TIME_SUFFIX_REGEX = /[\s\.\,\·\•\-]+[\d٠-٩]+[ ]*([دسmh]|دقيقة|دقائق|ساعة|ساعات|يوم|أيام|mins?|hours?|days?)\s*$/i;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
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

  function isLoginPage() {
    const path = window.location.pathname.toLowerCase();
    const href = window.location.href.toLowerCase();
    if (path.startsWith('/login') || href.includes('login.php') || href.includes('/login/')) {
      return true;
    }
    const loginInputs = document.querySelector('input[name="email"], input[name="pass"], #login_form');
    if (loginInputs) {
      return true;
    }
    return false;
  }

  function isPollutedName(name) {
    if (!name || typeof name !== 'string') return true;
    const trimmed = name.trim();
    if (trimmed.length < 2) return true;
    if (trimmed.length > 120) return true;

    const lower = trimmed.toLowerCase();
    for (const phrase of POLLUTED_NAME_PATTERNS) {
      if (trimmed.includes(phrase) || lower.includes(phrase.toLowerCase())) {
        return true;
      }
    }
    if (TIME_SUFFIX_REGEX.test(trimmed)) {
      return true;
    }
    return false;
  }

  function cleanGroupName(rawName) {
    if (!rawName || typeof rawName !== 'string') return '';

    let clean = rawName.replace(INVISIBLE_DIRECTION_REGEX, '');
    const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0) {
      clean = lines[0];
    } else {
      clean = clean.trim();
    }

    clean = clean.replace(/^\s*\(\d+\)\s*/, '');
    clean = clean.replace(/^[\·\•\-\*]\s*/, '');
    clean = clean.replace(/\s*[\-\|\·\•]\s*Facebook\s*$/i, '');
    clean = clean.replace(/\s+/g, ' ').trim();

    if (clean.length > 120) {
      clean = clean.slice(0, 120).trim();
    }
    return clean;
  }

  function isInsideExcludedContainer(el) {
    if (!el || !el.closest) return false;
    return !!el.closest([
      '[role="banner"]',
      '[role="navigation"]',
      '[role="complementary"]',
      '[role="dialog"]',
      '[role="alertdialog"]',
      '[data-pagelet*="Notification"]',
      '[data-pagelet*="LeftRail"]',
      '[data-pagelet*="RightRail"]',
      'div[aria-label*="Notifications"]',
      'div[aria-label*="الإشعارات"]',
      'div[aria-label*="الحساب"]',
      'div[aria-label*="Account"]'
    ].join(', '));
  }

  function extractGroupName(anchor) {
    const ariaLabel = (anchor.getAttribute('aria-label') || '').trim();
    let text = (anchor.innerText || '').trim();
    if (!text) {
      text = (anchor.textContent || '').trim();
    }

    let candidate = text || ariaLabel;
    candidate = cleanGroupName(candidate);

    if (isPollutedName(candidate) && ariaLabel) {
      const cleanAria = cleanGroupName(ariaLabel);
      if (!isPollutedName(cleanAria)) {
        candidate = cleanAria;
      }
    }

    return candidate;
  }

  function isBetterName(currentName, candidateName, hasCardImage = false) {
    const cleanCand = cleanGroupName(candidateName);
    if (!cleanCand) return false;

    const cleanCur = cleanGroupName(currentName);
    if (!cleanCur) return true;

    const curPolluted = isPollutedName(cleanCur);
    const candPolluted = isPollutedName(cleanCand);

    if (curPolluted && !candPolluted) return true;
    if (!curPolluted && candPolluted) return false;
    if (curPolluted && candPolluted) return cleanCand.length < cleanCur.length;

    const curLower = cleanCur.toLowerCase();
    const candLower = cleanCand.toLowerCase();

    const curIsGeneric = GENERIC_WORDS.has(curLower);
    const candIsGeneric = GENERIC_WORDS.has(candLower);

    if (curIsGeneric && !candIsGeneric) return true;
    if (!curIsGeneric && candIsGeneric) return false;

    if (cleanCur.startsWith('جروب ') && !cleanCand.startsWith('جروب ')) {
      return true;
    }

    if (hasCardImage && !curIsGeneric && cleanCand.length >= 3) {
      return true;
    }

    return false;
  }

  function parseGroupAnchor(anchor) {
    const href = anchor.getAttribute('href');
    if (!href) return null;

    if (isInsideExcludedContainer(anchor)) {
      return null;
    }

    try {
      const urlObj = new URL(href, window.location.origin);
      if (!urlObj.hostname.includes('facebook.com')) return null;

      const pathname = urlObj.pathname;
      if (!pathname.startsWith('/groups/')) return null;

      const parts = pathname.split('/').filter((p) => p.length > 0);
      if (parts.length !== 2) {
        return null;
      }

      const idOrSlug = parts[1].trim();
      if (!idOrSlug) return null;

      if (EXCLUDED_SLUGS.has(idOrSlug.toLowerCase())) {
        return null;
      }

      const name = extractGroupName(anchor);
      if (!name) return null;

      const card = anchor.closest('div');
      const hasCardImage = !!(card && card.querySelector('image, img, svg'));

      const canonicalUrl = `https://www.facebook.com/groups/${idOrSlug}/`;

      return {
        id: idOrSlug,
        name: isPollutedName(name) ? `جروب ${idOrSlug}` : name,
        url: canonicalUrl,
        hasCardImage,
        isPolluted: isPollutedName(name)
      };
    } catch (e) {
      return null;
    }
  }

  function collectGroups(groupsMap) {
    const mainContainer = document.querySelector('[role="main"]') || document.body;
    const anchors = mainContainer.querySelectorAll('a[href*="/groups/"]');

    for (const a of anchors) {
      const parsed = parseGroupAnchor(a);
      if (!parsed) continue;

      const { id, name, url, hasCardImage, isPolluted } = parsed;

      if (groupsMap.has(id)) {
        const existing = groupsMap.get(id);
        if (isBetterName(existing.name, name, hasCardImage)) {
          if (DEBUG) console.log(`[FBGP] Updating name for group ${id}: "${existing.name}" -> "${name}"`);
          existing.name = name;
          existing.needsNameFix = isPolluted;
        }
      } else {
        if (DEBUG) console.log(`[FBGP] Discovered new group: [${id}] "${name}"`);
        groupsMap.set(id, {
          id: id,
          name: name,
          url: url,
          selected: false,
          needsNameFix: isPolluted
        });
      }
    }
  }

  function performScroll(amount = 800) {
    window.scrollBy({ top: amount, behavior: 'smooth' });

    if (document.documentElement) {
      document.documentElement.scrollTop += amount;
    }
    if (document.body) {
      document.body.scrollTop += amount;
    }

    const containers = document.querySelectorAll('[role="main"], [role="feed"], div[data-pagelet*="Group"]');
    for (const el of containers) {
      if (el.scrollHeight > el.clientHeight) {
        el.scrollTop += amount;
      }
    }
  }

  async function waitForInitialContent(timeoutMs = 15000) {
    if (DEBUG) console.log("[FBGP] Waiting for initial page content to render...");
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      if (isLoginPage()) {
        throw new Error("يبدو أنك غير مسجل الدخول إلى فيسبوك. يرجى تسجيل الدخول أولاً في المتصفح.");
      }

      const mainContainer = document.querySelector('[role="main"]') || document.body;
      const anchors = mainContainer.querySelectorAll('a[href*="/groups/"]');
      for (const a of anchors) {
        const parsed = parseGroupAnchor(a);
        if (parsed) {
          if (DEBUG) console.log(`[FBGP] Initial group link found: "${parsed.name}"`);
          return true;
        }
      }

      await sleep(500);
    }

    if (DEBUG) console.log("[FBGP] Initial wait timed out, continuing to scan.");
    return false;
  }

  async function runGroupFetcher() {
    try {
      sendSafeMessage({
        type: "FETCH_STATUS",
        stage: "loading_page",
        count: 0
      });

      if (isLoginPage()) {
        throw new Error("يبدو أنك غير مسجل الدخول إلى فيسبوك. يرجى تسجيل الدخول أولاً في المتصفح.");
      }

      await waitForInitialContent(15000);

      const groupsMap = new Map();
      let scrollAttempts = 0;
      let noNewGroupsCount = 0;
      let lastCount = 0;

      const MAX_SCROLLS = 40;
      const MAX_STABLE_ROUNDS = 3;

      sendSafeMessage({
        type: "FETCH_STATUS",
        stage: "scrolling",
        count: 0
      });

      while (scrollAttempts < MAX_SCROLLS) {
        collectGroups(groupsMap);
        const currentCount = groupsMap.size;

        if (DEBUG) {
          console.log(`[FBGP] Scroll round ${scrollAttempts + 1}: Found ${currentCount} groups so far.`);
        }

        sendSafeMessage({
          type: "FETCH_STATUS",
          stage: "scrolling",
          count: currentCount
        });

        if (currentCount > lastCount) {
          noNewGroupsCount = 0;
          lastCount = currentCount;
        } else {
          noNewGroupsCount++;
        }

        if (noNewGroupsCount >= MAX_STABLE_ROUNDS && scrollAttempts >= 3) {
          if (DEBUG) console.log("[FBGP] No new groups found for several rounds. Done scrolling.");
          break;
        }

        performScroll(900);
        await sleep(1500);
        scrollAttempts++;
      }

      collectGroups(groupsMap);
      const groupsList = Array.from(groupsMap.values());

      if (DEBUG) {
        console.log(`[FBGP] Group fetching complete. Total groups: ${groupsList.length}`);
      }

      sendSafeMessage({
        type: "FETCH_DONE",
        ok: true,
        groups: groupsList,
        count: groupsList.length
      });
      sendSafeMessage({
        type: "FETCH_RESULT",
        ok: true,
        groups: groupsList,
        count: groupsList.length
      });
    } catch (err) {
      if (DEBUG) console.error("[FBGP] Fetch failed with error:", err);
      sendSafeMessage({
        type: "FETCH_ERROR",
        ok: false,
        message: err.message || "حدث خطأ غير متوقع أثناء قراءة المجموعات."
      });
      sendSafeMessage({
        type: "FETCH_RESULT",
        ok: false,
        error: err.message || "حدث خطأ غير متوقع أثناء قراءة المجموعات."
      });
    } finally {
      window.__FB_GROUP_POSTER_RUNNING__ = false;
    }
  }

  runGroupFetcher();
})();
