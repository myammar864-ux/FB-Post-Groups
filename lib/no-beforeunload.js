// lib/no-beforeunload.js - Runs in world: "MAIN" at document_start to neutralize beforeunload dialogs (Phase 5.1 / 6.2 Fix)

(function () {
  'use strict';

  /**
   * Checks at EVENT TIME whether an FBGP run is active.
   * Reads exclusively from DOM data attributes (no chrome.* API access in MAIN world).
   */
  function isRunActive() {
    try {
      const root = document.documentElement;
      if (root) {
        if (root.dataset && root.dataset.fbgpRun === '1') return true;
        if (root.getAttribute('data-fbgp-run') === '1') return true;
      }
      if (window.top && window.top !== window) {
        try {
          const topRoot = window.top.document && window.top.document.documentElement;
          if (topRoot && ((topRoot.dataset && topRoot.dataset.fbgpRun === '1') || topRoot.getAttribute('data-fbgp-run') === '1')) {
            return true;
          }
        } catch (_) {}
      }
    } catch (_) {}
    return false;
  }

  function clearBeforeUnloadEvent(evt) {
    if (!evt) return;
    // IMPORTANT: NEVER call evt.preventDefault() on beforeunload!
    // Calling preventDefault() on beforeunload is what instructs Chrome/Edge to show "Leave site?".
    try { evt.stopImmediatePropagation(); } catch (_) {}
    try {
      Object.defineProperty(evt, 'returnValue', {
        get() { return ''; },
        set() {},
        configurable: true
      });
    } catch (_) {
      try { evt.returnValue = undefined; } catch (__) {}
    }
  }

  // (0) Neutralize BeforeUnloadEvent.prototype.preventDefault / Event.prototype.preventDefault / returnValue during runs
  try {
    const origEventPreventDefault = Event.prototype.preventDefault;
    Event.prototype.preventDefault = function () {
      if (this && this.type === 'beforeunload' && isRunActive()) {
        return; // Prevent triggering native "Leave site?" prompt
      }
      return origEventPreventDefault.apply(this, arguments);
    };

    if (typeof BeforeUnloadEvent !== 'undefined' && BeforeUnloadEvent.prototype) {
      const origBuePreventDefault = BeforeUnloadEvent.prototype.preventDefault;
      BeforeUnloadEvent.prototype.preventDefault = function () {
        if (isRunActive()) return;
        return origBuePreventDefault.apply(this, arguments);
      };

      const origDesc =
        Object.getOwnPropertyDescriptor(BeforeUnloadEvent.prototype, 'returnValue') ||
        Object.getOwnPropertyDescriptor(Event.prototype, 'returnValue');
      if (origDesc && origDesc.configurable !== false) {
        Object.defineProperty(BeforeUnloadEvent.prototype, 'returnValue', {
          get() {
            if (isRunActive()) return '';
            return origDesc.get ? origDesc.get.call(this) : '';
          },
          set(val) {
            if (isRunActive()) return;
            if (origDesc.set) origDesc.set.call(this, val);
          },
          configurable: true,
          enumerable: true
        });
      }
    }
  } catch (_) {}

  // (a) Register FIRST capturing window listener for "beforeunload" and "pagehide"
  try {
    window.addEventListener(
      'beforeunload',
      function (evt) {
        if (isRunActive()) {
          clearBeforeUnloadEvent(evt);
        }
      },
      true // Capture phase: executes before any page listener
    );

    window.addEventListener(
      'pagehide',
      function (evt) {
        if (isRunActive()) {
          try { evt.stopImmediatePropagation(); } catch (_) {}
        }
      },
      true
    );
  } catch (_) {}

  // (b) Wrap EventTarget.prototype.addEventListener so page-registered beforeunload handlers are suppressed
  try {
    const originalEventTargetAddEventListener = EventTarget.prototype.addEventListener;

    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (typeof type === 'string' && type.toLowerCase() === 'beforeunload') {
        const origListener = listener;
        const wrappedListener = function (evt) {
          if (isRunActive()) {
            clearBeforeUnloadEvent(evt);
            return;
          }
          if (typeof origListener === 'function') {
            return origListener.apply(this, arguments);
          } else if (origListener && typeof origListener.handleEvent === 'function') {
            return origListener.handleEvent(evt);
          }
        };

        return originalEventTargetAddEventListener.call(this, type, wrappedListener, options);
      }

      return originalEventTargetAddEventListener.call(this, type, listener, options);
    };

    // Also explicitly override window.addEventListener in case a framework cached or overrode it
    const originalWindowAddEventListener = window.addEventListener;
    window.addEventListener = function (type, listener, options) {
      if (typeof type === 'string' && type.toLowerCase() === 'beforeunload') {
        return EventTarget.prototype.addEventListener.call(window, type, listener, options);
      }
      return originalWindowAddEventListener.apply(window, arguments);
    };
  } catch (_) {}

  // (c) Define window.onbeforeunload with getter returning null and setter that suppresses during runs
  try {
    let _userBeforeUnload = null;

    Object.defineProperty(window, 'onbeforeunload', {
      get() {
        return isRunActive() ? null : _userBeforeUnload;
      },
      set(fn) {
        _userBeforeUnload = fn;
      },
      configurable: true,
      enumerable: true
    });
  } catch (_) {}

  // (d) Prevent native OS file picker dialog ONLY during automated photo toolbar expansion
  try {
    const origInputClick = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      try {
        if (
          this &&
          this.type === 'file' &&
          document.documentElement &&
          document.documentElement.dataset &&
          document.documentElement.dataset.fbgpSuppressFilePicker === '1'
        ) {
          return;
        }
      } catch (_) {}
      return origInputClick.apply(this, arguments);
    };
  } catch (_) {}
})();
