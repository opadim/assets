!function () {

  const SEPARATOR    = "cXnXl";
  const STORAGE_KEY  = "cnl_params";
  const STORAGE_DAYS = 30;
  const ID_TOKEN_DEFAULT = "[cnlid]";

  const UTMS = [
    "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"
  ];

  const CLICK_IDS = [
    "gclid", "msclkid", "gbraid", "wbraid"
  ];

  const KNOWN_PARAMS = new Set([...UTMS, ...CLICK_IDS]);

  const cfg = Object.assign(
    { map: {}, idToken: ID_TOKEN_DEFAULT, passthrough: [], debug: false },
    window.cnl || {}
  );

  const log = cfg.debug
    ? function () { console.log("[cnl]", ...arguments); }
    : function () {};

  function loadStorage() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (Date.now() > data.expiry) {
        localStorage.removeItem(STORAGE_KEY);
        log("Storage expired, cleared");
        return null;
      }
      return data.params;
    } catch (e) {
      return null;
    }
  }

  function saveStorage(params) {
    var data = {
      params: params,
      timestamp: Date.now(),
      expiry: Date.now() + STORAGE_DAYS * 864e5
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      log("Storage saved", params);
    } catch (e) { }
  }

  var storedParams = loadStorage() || {};
  var capturedParams = {};
  var urlSearch = new URLSearchParams(window.location.search);

  function urlHasAny(keys) {
    return keys.some(function (k) {
      var v = urlSearch.get(k);
      return v !== null && v !== "" && v !== "null" && v !== "undefined";
    });
  }
  [CLICK_IDS, UTMS].forEach(function (group) {
    if (!urlHasAny(group)) return;
    group.forEach(function (k) { delete storedParams[k]; });
  });

  Object.keys(storedParams).forEach(function (k) {
    capturedParams[k] = storedParams[k];
  });

  var hasRelevantParam = false;

  urlSearch.forEach(function (val, key) {
    if (val !== "" && val !== "null" && val !== "undefined") {
      capturedParams[key] = val;
      if (KNOWN_PARAMS.has(key)) hasRelevantParam = true;
    }
  });

  cfg.passthrough.forEach(function (p) {
    if (!capturedParams[p] && storedParams[p]) {
      capturedParams[p] = storedParams[p];
    }
  });

  if (hasRelevantParam) {
    saveStorage(capturedParams);
  }

  log("Captured params:", capturedParams);

  var primaryClickId = "desconhecido";
  for (var i = 0; i < CLICK_IDS.length; i++) {
    if (capturedParams[CLICK_IDS[i]]) {
      primaryClickId = capturedParams[CLICK_IDS[i]];
      break;
    }
  }
  log("Primary click ID:", primaryClickId);

  var outputParams = {};

  var GCLID_FALLBACKS = ["gclid", "gbraid", "wbraid"];

  function sourceValue(src) {
    if (src === "gclid") {
      for (var i = 0; i < GCLID_FALLBACKS.length; i++) {
        if (capturedParams[GCLID_FALLBACKS[i]]) return capturedParams[GCLID_FALLBACKS[i]];
      }
      return "";
    }
    return capturedParams[src] || "";
  }

  Object.keys(cfg.map).forEach(function (destParam) {
    var sources = cfg.map[destParam];
    if (!sources || !sources.length) return;

    if (sources.length === 1) {
      var val = sourceValue(sources[0]);
      if (val) {
        outputParams[destParam] = val;
      }
    } else {
      var hasAny = false;
      var parts = sources.map(function (src) {
        var v = sourceValue(src);
        if (v) hasAny = true;
        return v;
      });
      if (hasAny) {
        outputParams[destParam] = parts.join(SEPARATOR);
      }
    }
  });

  log("Output params:", outputParams);

  (function seedPaClickIds() {
    var gclidSlot = sourceValue("gclid");
    if (!gclidSlot) return;
    try {
      var KEY = "pa_click_ids";
      var data = {};
      try { data = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { data = {}; }
      data.gclid = gclidSlot;
      delete data.gbraid;
      delete data.wbraid;
      if (capturedParams.gbraid) data.gbraid = capturedParams.gbraid;
      if (capturedParams.wbraid) data.wbraid = capturedParams.wbraid;
      localStorage.setItem(KEY, JSON.stringify(data));
      log("Seeded " + KEY, data);
    } catch (e) { }
  })();

  var idTokenRe = new RegExp(
    escapeRegex(cfg.idToken) + "|" + escapeRegex(encodeURIComponent(cfg.idToken)),
    "g"
  );

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function buildUrl(href) {
    var hashIdx = href.indexOf("#");
    var hash = hashIdx >= 0 ? href.slice(hashIdx) : "";
    var base = hashIdx >= 0 ? href.slice(0, hashIdx) : href;

    base = base.replace(idTokenRe, encodeURIComponent(primaryClickId));

    try {
      var url = new URL(base, document.location.href);
      var sp  = url.searchParams;

      Object.keys(outputParams).forEach(function (key) {
        sp.set(key, outputParams[key]);
      });

      Object.keys(capturedParams).forEach(function (key) {
        if (!sp.has(key) && !outputParams.hasOwnProperty(key)) {
          sp.set(key, capturedParams[key]);
        }
      });

      return url.toString() + hash;
    } catch (e) {
      return href;
    }
  }

  function processLinks(doc) {
    var links = (doc || document).getElementsByTagName("a");
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var raw  = (a.getAttribute("href") || "").trim();
      var href = a.href;

      if (!raw || !href ||
          raw.charAt(0) === "#" ||
          href.startsWith("mailto:") ||
          href.startsWith("tel:") ||
          href.startsWith("javascript:")) {
        continue;
      }

      a.href = buildUrl(href);
    }
    log("Links processed:", links.length);
  }

  function processButtons(doc) {
    doc = doc || document;
    var Fn = (doc.defaultView || window).Function;
    var buttons = doc.getElementsByTagName("button");
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      if (!btn.onclick) continue;

      var src = btn.onclick.toString();
      var locMatch = src.match(/location\.href\s*=\s*['"`]([^'"`]+)['"`]/);
      var winMatch = src.match(/window\.open\s*\(\s*['"`]([^'"`]+)['"`]/);

      var url = null;
      var isWindowOpen = false;

      if (locMatch) {
        url = locMatch[1];
      } else if (winMatch) {
        url = winMatch[1];
        isWindowOpen = true;
      }

      if (url) {
        try {
          var newUrl = buildUrl(url);
          if (isWindowOpen) {
            btn.onclick = new Fn("window.open('" + newUrl + "')");
          } else {
            btn.onclick = new Fn("location.href='" + newUrl + "'");
          }
        } catch (e) { }
      }
    }
    log("Buttons processed:", buttons.length);
  }

  function fillForm(form) {
    var doc = form.ownerDocument;

    Object.keys(outputParams).forEach(function (key) {
      var existing = form.querySelector('input[name="' + key + '"]');
      if (existing) {
        existing.value = outputParams[key];
      } else {
        var input = doc.createElement("input");
        input.type  = "hidden";
        input.name  = key;
        input.value = outputParams[key];
        form.appendChild(input);
      }
    });

    Object.keys(capturedParams).forEach(function (key) {
      if (outputParams.hasOwnProperty(key)) return;
      var existing = form.querySelector('input[name="' + key + '"]');
      if (!existing) {
        var input = doc.createElement("input");
        input.type  = "hidden";
        input.name  = key;
        input.value = capturedParams[key];
        form.appendChild(input);
      }
    });
  }

  function processForms() {
    var forms = document.getElementsByTagName("form");
    for (var i = 0; i < forms.length; i++) {
      fillForm(forms[i]);
    }
    log("Forms processed:", forms.length);
  }

  function isFrameOptedIn(fr, url) {
    if (fr.hasAttribute("data-cnl")) return true;
    var hosts = cfg.frames || [];
    for (var i = 0; i < hosts.length; i++) {
      if (url.hostname === hosts[i] || url.hostname.slice(-(hosts[i].length + 1)) === "." + hosts[i]) return true;
    }
    return false;
  }

  function processFrameDoc(doc) {
    processLinks(doc);
    processButtons(doc);
    var forms = doc.getElementsByTagName("form");
    for (var i = 0; i < forms.length; i++) fillForm(forms[i]);
  }

  function processFrame(fr) {
    if (fr.hasAttribute("data-cnl-off")) return;

    var doc = null;
    try { doc = fr.contentDocument; } catch (e) { }

    if (doc) {
      if (doc.location.href === "about:blank") return;

      processFrameDoc(doc);

      if (!doc.__cnl) {
        doc.__cnl = true;
        doc.addEventListener("submit", function (e) {
          if (e.target && e.target.tagName === "FORM") fillForm(e.target);
        }, true);
      }
      if (!doc.__cnlObs && doc.body) {
        doc.__cnlObs = true;
        observe(doc.body, function () { processFrameDoc(doc); });
      }
      log("Same-origin iframe processed:", doc.location.href);
      return;
    }

    var src = fr.getAttribute("src");
    if (!src) return;
    try {
      var url = new URL(src, document.location.href);
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      if (!isFrameOptedIn(fr, url)) return;
      var next = buildUrl(url.toString());
      if (next !== fr.src) {
        fr.src = next;
        log("Cross-origin iframe src rewritten:", next);
      }
    } catch (e) { }
  }

  function processFrames() {
    var frames = document.getElementsByTagName("iframe");
    for (var i = 0; i < frames.length; i++) {
      var fr = frames[i];
      if (!fr.__cnl) {
        fr.__cnl = true;
        fr.addEventListener("load", function () { processFrame(this); });
      }
      processFrame(fr);
    }
    log("Iframes processed:", frames.length);
  }

  function processAll() {
    processLinks();
    processButtons();
    processForms();
    processFrames();
  }

  function observe(root, onChange) {
    if (typeof MutationObserver === "undefined") return;

    var observer = new MutationObserver(function (mutations) {
      var shouldProcess = mutations.some(function (m) {
        return Array.from(m.addedNodes).some(function (n) {
          if (n.nodeType !== 1) return false;
          var el = n;
          return el.tagName === "A" ||
                 el.tagName === "BUTTON" ||
                 el.tagName === "FORM" ||
                 el.tagName === "IFRAME" ||
                 el.querySelector && (
                   el.querySelector("a") ||
                   el.querySelector("button") ||
                   el.querySelector("form") ||
                   el.querySelector("iframe")
                 );
        });
      });

      if (shouldProcess) {
        log("DOM mutation detected, reprocessing");
        onChange();
      }
    });

    observer.observe(root, { subtree: true, childList: true });
  }

  function setupObserver() {
    observe(document.body, processAll);
    log("MutationObserver active");
  }

  function boot() {
    processAll();
    setupObserver();

    setTimeout(processAll, 1000);
    setTimeout(processAll, 3000);
    setTimeout(processAll, 5000);

    log("CannoliBot v3 initialized");
  }

  if (document.readyState === "complete") {
    boot();
  } else {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", processFrames);
    } else {
      processFrames();
    }
    window.addEventListener("load", boot);
  }

}();
