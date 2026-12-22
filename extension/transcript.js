(() => {
  'use strict';

  // Only the rendered text and timestamps of an already open transcript.
  // No clicks, scrolling, player internals, network calls or background tabs.
  const YT = 'transcript-segment-view-model,yt-transcript-segment-view-model,ytd-transcript-segment-renderer';
  const YT_PANEL = 'ytd-transcript-segment-list-renderer,transcript-segment-list-view-model,' +
    'ytd-transcript-renderer,transcript-view-model,ytd-engagement-panel-section-list-renderer';
  const PANEL = '[data-transcript],#transcript,.transcript,.video-transcript,.transcript-panel,' +
    '.transcript-list,.transcript-container,[aria-label="Transcript" i],[aria-label="Video transcript" i],' +
    '[aria-label="文字稿"],[aria-label="字幕列表"]';
  const ROW = '.transcript-segment,.transcript-line,.transcript-item,.transcript-row,.transcript-cue,' +
    '[data-transcript-segment],[data-transcript-row],[role=listitem],li,tr,p';
  const TIME = '.ytwTranscriptSegmentViewModelTimestamp,.ytTranscriptSegmentViewModelTimestamp,' +
    '.segment-timestamp,#timestamp,.transcript-timestamp,.transcript-time,.timestamp,.timecode,time';
  const TEXT = '.segment-text,#segment-text,.transcript-text,.transcript-line-text,[data-transcript-text],' +
    '.transcript-segment-text,.cue-text,.text,[role=text],.ytAttributedStringHost,.yt-core-attributed-string';
  const SKIP = '[hidden],[inert],[data-ds-ignore],[data-private],[data-sensitive],[data-1p-ignore],' +
    '[data-lpignore],form,[role=form],[role=textbox],[contenteditable]:not([contenteditable=false]),' +
    'input,textarea,select,script,style,template,code,pre,noscript,' +
    '[visibility$="_HIDDEN"],[visibility$="_COLLAPSED"],[aria-label="Chapters" i],.chapters';
  const RELATED = [YT, YT_PANEL, PANEL, 'video'].join(',');
  const CLOCK = /^(\d{1,4}):([0-5]\d)(?::([0-5]\d))?(?:[.,](\d{1,3}))?$/;
  const MAX_ROWS = 20000;
  const clean = value => String(value || '').replace(/[\u200b\u200e\u200f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim();

  function seconds(raw) {
    const match = clean(raw).normalize('NFKC').replace(/^\[|\]$/g, '').match(CLOCK);
    if (!match) return NaN;
    const [, first, second, third, fraction] = match;
    const base = third ? +first * 3600 + +second * 60 + +third : +first * 60 + +second;
    return base + (fraction ? Number('0.' + fraction) : 0);
  }

  function clock(value) {
    const whole = Math.floor(value);
    const two = n => String(n).padStart(2, '0');
    return (whole >= 3600 ? Math.floor(whole / 3600) + ':' + two(Math.floor(whole / 60) % 60)
      : Math.floor(whole / 60)) + ':' + two(whole % 60);
  }

  function visible(el, timestamp = false) {
    if (!el?.isConnected || el.closest(SKIP) || el.isContentEditable) return false;
    if (!timestamp && el.closest('[aria-hidden=true i]')) return false;
    return el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) ||
      getComputedStyle(el).display === 'contents';
  }

  function rendered(el, omit) {
    const pieces = [];
    const visit = node => {
      if (node === omit) return;
      if (node.nodeType === Node.TEXT_NODE) pieces.push(node.data);
      else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.matches('br')) pieces.push(' ');
        else if (!node.matches('[class*="TimestampA11y"],.sr-only,.visually-hidden') && visible(node)) {
          for (const child of node.childNodes) visit(child);
        }
      }
    };
    visit(el);
    return clean(pieces.join(''));
  }

  function readRow(row, youtube, duration) {
    if (!visible(row)) return;
    const marker = row.querySelector(TIME) || (youtube && row.querySelector('[aria-hidden=true]'));
    const body = [...row.querySelectorAll(TEXT)].find(node => node !== marker &&
      !node.closest('[class*="TimestampA11y"],.sr-only,.visually-hidden') && visible(node));
    let raw, original;
    if (marker) {
      // YouTube's *visible* clock has aria-hidden=true and a separate spoken
      // accessibility label. Only parse the visible clock, never the label.
      if (!visible(marker, true)) return;
      raw = clean(marker.innerText);
      if (body && !marker.contains(body)) original = rendered(body, marker);
      else if (!youtube) original = rendered(row, marker);
    } else if (!youtube) {
      // Common public transcript lists with a clock at the start of each row.
      const parts = clean(row.innerText).match(/^(\[?\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\]?)\s+(.+)$/);
      if (!parts || row.querySelector(SKIP + ',[aria-hidden=true]')) return;
      [, raw, original] = parts;
    }
    if (!raw || !original || original.length > 1200 || !/[\p{L}\p{N}]/u.test(original)) return;
    if (/\b(?:sk-|Bearer\s+|ghp_|AIza|AKIA)[\w.-]{12,}|-----BEGIN .*PRIVATE KEY/i.test(original)) return;
    const [a, b] = raw.split(/\s*(?:-->|–|—|→|-)\s*/);
    const start = seconds(a);
    const end = seconds(b);
    if (!Number.isFinite(start) || start >= duration || start > 604800) return;
    if (b && !(end > start)) return;
    return { start, end: end > start ? end : 0, original };
  }

  function parse(nodes, youtube, duration) {
    const result = [];
    let valid = 0, seen = 0;
    for (const node of nodes) {
      if (result.length >= MAX_ROWS) break;
      if (!visible(node)) continue;
      seen++;
      const cue = readRow(node, youtube, duration);
      if (!cue) continue;
      valid++;
      const previous = result.at(-1);
      if (previous && previous.start > cue.start) return;
      if (previous && previous.start === cue.start) {
        const lines = previous.original.split('\n');
        if (!lines.includes(cue.original) && lines.length < 5) previous.original += '\n' + cue.original;
        previous.end = Math.max(previous.end, cue.end);
      } else result.push(cue);
    }
    if (result.length < 3 || valid < seen * .75) return;
    // Discard chapter outlines and sparse links rather than inventing dialogue.
    const gaps = result.slice(1).map((row, i) => row.start - result[i].start).sort((a, b) => a - b);
    if (gaps[Math.floor((gaps.length - 1) / 2)] > (youtube ? 60 : 25)) return;
    return result;
  }

  function panelContents(duration) {
    const lists = new Map();
    for (const node of document.querySelectorAll(YT)) {
      const holder = node.closest(YT_PANEL) || node.parentElement;
      if (!holder) continue;
      if (!lists.has(holder)) lists.set(holder, []);
      lists.get(holder).push(node);
    }
    let best;
    function consider(panel, nodes, youtube) {
      if (!visible(panel)) return;
      const rows = parse(nodes, youtube, duration);
      if (!rows || best && best.rows.length >= rows.length) return;
      best = { panel, rows, youtube, lang: panel.closest('[lang]')?.lang || '' };
    }
    for (const [panel, nodes] of lists) consider(panel, nodes, true);
    if (best) return best;
    for (const panel of document.querySelectorAll(PANEL)) {
      if (!visible(panel) || panel.querySelector(YT)) continue;
      let nodes = [...panel.querySelectorAll(ROW)].filter(node => !node.parentElement.closest(ROW) ||
        !panel.contains(node.parentElement.closest(ROW)));
      if (nodes.length < 3) nodes = [...panel.children];
      consider(panel, nodes, false);
    }
    return best;
  }

  function area(video) {
    const rect = video.getBoundingClientRect();
    if (rect.width < 90 || rect.height < 48) return 0;
    return Math.max(0, Math.min(innerWidth, rect.right) - Math.max(0, rect.left)) *
      Math.max(0, Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top));
  }

  function videoOnPage() {
    let found = null, highest = 0;
    for (const video of document.querySelectorAll('video')) {
      if (!visible(video) || (document.fullscreenElement && !document.fullscreenElement.contains(video))) continue;
      const score = area(video) * (video.paused || video.ended ? 1 : 2);
      if (score > highest) { found = video; highest = score; }
    }
    return found;
  }

  function routeKey() {
    const params = new URLSearchParams(location.search);
    const ids = ['v', 'p', 'videoId', 'video_id', 'id', 'episode'].map(key => params.get(key) || '');
    // Ignore seeks and incidental tracking parameters on the same video.
    return [location.pathname, ...ids, location.hash.startsWith('#/') ? location.hash.split('?')[0] : ''].join('|');
  }

  globalThis.createTranscriptReader = function createTranscriptReader({ onTimeline, onClear }) {
    let controller, observer, timer, heartbeat, video, media, route, holder;
    let label = '', lang = '', rows = [], obsolete = null, nextProbe = 0;
    const byTime = new Map();

    function status() {
      return {
        enabled: !!controller, count: rows.length, label, visible: !!holder && visible(holder),
        start: rows[0]?.start ?? 0, end: rows.at(-1)?.end ?? 0
      };
    }

    function clear() {
      const had = rows.length > 0;
      rows = [];
      label = lang = '';
      byTime.clear();
      holder = null;
      if (had) onClear?.();
    }

    function identify() {
      // Scrolling a player outside the viewport is not a media switch.
      const current = videoOnPage() || (video?.isConnected ? video : null);
      const key = routeKey();
      const src = current?.srcObject || (current?.currentSrc || current?.getAttribute('src') || '').split(/[?#]/)[0];
      const changed = route !== key || video !== current || (media && src && media !== src);
      if (changed) {
        // In an SPA the previous transcript can stay visible after the player
        // has already switched. Do not immediately assign it to the new video.
        if (byTime.size) obsolete = new Map(byTime);
        video = current;
        route = key;
        media = src;
        clear();
      } else if (src) media = src;
      return changed;
    }

    function scan() {
      if (!controller || document.hidden) return;
      identify();
      nextProbe = Date.now() + 3000;
      if (!visible(video) || !area(video) || video.closest('.ad-showing')) return;
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
      const panel = panelContents(duration);
      if (!panel) { holder = null; return; } // Closing the panel does not discard the loaded timeline.
      const incoming = panel.rows;
      const same = (map, cue) => map.get(cue.start)?.original === cue.original;
      if (obsolete && incoming.filter(row => same(obsolete, row)).length >= incoming.length / 2) return;
      obsolete = null;
      const shared = incoming.filter(row => byTime.has(row.start));
      const matches = shared.filter(row => same(byTime, row)).length;
      if ((lang && panel.lang && lang !== panel.lang) ||
          (shared.length >= 2 && matches < shared.length / 2)) clear();
      holder = panel.panel;
      lang = panel.lang;
      for (const row of incoming) {
        if (byTime.size < MAX_ROWS || byTime.has(row.start)) byTime.set(row.start, row);
      }
      const merged = [...byTime.values()].sort((a, b) => a.start - b.start);
      const timed = merged.map(({ start, end, original }, i) => {
        const next = merged[i + 1]?.start;
        const inferred = next && next - start <= 12 ? next : start + 4;
        return { start, end: Math.min(end || inferred, next ?? Infinity, duration), original };
      }).filter(cue => cue.end > cue.start);
      if (!timed.length) return;
      if (timed.length === rows.length && timed.every((cue, i) =>
        cue.start === rows[i].start && cue.end === rows[i].end && cue.original === rows[i].original)) return;
      rows = timed;
      const span = clock(rows[0].start) + '–' + clock(rows.at(-1).start);
      label = (panel.youtube ? 'YouTube 文字稿' : '网页文字稿') + ' · 已读 ' + rows.length + ' 条 · 时间戳 ' + span;
      onTimeline(rows.map(cue => ({ ...cue })), label);
    }

    function schedule() {
      if (controller && !timer) timer = setTimeout(() => { timer = null; scan(); }, 220);
    }
    function changed(records) {
      if (timer || document.hidden) return;
      for (const change of records) {
        const el = change.target.nodeType === Node.TEXT_NODE ? change.target.parentElement : change.target;
        if (!el || el.closest('[data-ds-ignore]')) continue;
        if (el.closest(RELATED)) return schedule();
        for (const node of [...change.addedNodes, ...change.removedNodes]) {
          if (node.nodeType === Node.ELEMENT_NODE && (node.matches(RELATED) || node.querySelector(RELATED))) {
            return schedule();
          }
        }
      }
    }
    function start() {
      if (controller) return;
      controller = new AbortController();
      observer = new MutationObserver(changed);
      observer.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['src', 'hidden', 'aria-hidden', 'visibility', 'open', 'lang', 'data-sensitive', 'data-private']
      });
      const options = { signal: controller.signal, capture: true, passive: true };
      for (const name of ['popstate', 'hashchange', 'loadedmetadata', 'emptied', 'visibilitychange']) {
        window.addEventListener(name, schedule, options);
      }
      heartbeat = setInterval(() => {
        if (document.hidden) return;
        if (identify() || (Date.now() >= nextProbe && !visible(holder))) schedule();
      }, 750);
      scan();
    }
    function stop() {
      if (!controller) return;
      controller.abort();
      controller = null;
      observer.disconnect();
      clearTimeout(timer);
      clearInterval(heartbeat);
      timer = holder = video = media = route = obsolete = null;
      clear();
    }
    return { start, stop, refresh: scan, status };
  };
})();
