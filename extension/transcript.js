(() => {
  'use strict';

  // The passive reader only reads rendered timestamps and text. Opening the
  // YouTube panel is controlled separately by the caller.
  const YT = 'transcript-segment-view-model,yt-transcript-segment-view-model,ytd-transcript-segment-renderer';
  const YT_PANEL = '#segments-container,ytd-transcript-segment-list-renderer,transcript-segment-list-view-model,' +
    'yt-transcript-segment-list-view-model,.ytwTranscriptSegmentListViewModelHost,' +
    'ytd-transcript-renderer,transcript-view-model,ytd-engagement-panel-section-list-renderer';
  const PANEL = '[data-transcript],#transcript,.transcript,.video-transcript,.transcript-panel,' +
    '.transcript-list,.transcript-container,[aria-label="Transcript" i],[aria-label="Video transcript" i],' +
    '[aria-label="文字稿"],[aria-label="字幕列表"]';
  const ROW = '.transcript-segment,.transcript-line,.transcript-item,.transcript-row,.transcript-cue,' +
    '[data-transcript-segment],[data-transcript-row],[role=listitem],li,tr,p';
  const TIME = '.ytwTranscriptSegmentViewModelTimestamp,.ytTranscriptSegmentViewModelTimestamp,' +
    '.segment-timestamp,#timestamp,.transcript-timestamp,.transcript-time,.timestamp,.timecode,time,' +
    '[data-transcript-timestamp]';
  const TEXT = '.segment-text,#segment-text,.transcript-text,.transcript-line-text,[data-transcript-text],' +
    '.transcript-segment-text,.cue-text,.text,[role=text],.ytAttributedStringHost,.yt-core-attributed-string,' +
    '.ytwTranscriptSegmentViewModelSegmentText,.ytTranscriptSegmentViewModelSegmentText';
  const SKIP = '[hidden],[inert],[data-ds-ignore],[data-private],[data-sensitive],[data-1p-ignore],' +
    '[data-lpignore],form,[role=form],[role=textbox],[contenteditable]:not([contenteditable=false]),' +
    'input,textarea,select,script,style,template,code,pre,noscript,' +
    '[visibility$="_HIDDEN"],[visibility$="_COLLAPSED"],[aria-label="Chapters" i],.chapters';
  const RELATED = [YT, YT_PANEL, PANEL, 'video'].join(',');
  const CLOCK = /^(\d{1,4}):([0-5]\d)(?::([0-5]\d))?(?:[.,](\d{1,3}))?$/;
  const MAX_ROWS = 20000;
  const TIME_ATTRS = Object.fromEntries(['start','end','duration'].map(key => [key,
    [key, key+'-time'].flatMap(base => ['', 'data-'].flatMap(prefix =>
      ['ms','seconds','s'].map(unit => [prefix+base+'-'+unit, unit==='ms'?1000:1])))]));
  const ATTR_KEYS = Object.values(TIME_ATTRS).flat().map(([name]) => name);
  const clean = value => String(value || '').replace(/[\u200b\u200e\u200f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim();

  function seconds(raw) {
    const match = clean(raw).normalize('NFKC').replace(/^\[|\]$/g, '').match(CLOCK);
    if (!match) return NaN;
    const [, first, second, third, fraction] = match;
    const base = third ? +first * 3600 + +second * 60 + +third : +first * 60 + +second;
    return base + (fraction ? Number('0.' + fraction) : 0);
  }

  // Only public, explicitly unit-labelled times on a rendered cue are usable.
  // In particular, data-start="123" alone could be seconds or milliseconds.
  function labelledTime(elements, key) {
    for (const el of elements) {
      if (!el) continue;
      for (const [name, divisor] of TIME_ATTRS[key]) {
        const raw = el.getAttribute(name);
        if (raw !== null && /^\d{1,10}(?:\.\d{1,6})?$/.test(raw.trim())) return Number(raw) / divisor;
      }
    }
    return NaN;
  }

  function jumpTime(link) {
    if (!link || !visible(link, true)) return NaN;
    let url;
    try { url = new URL(link.getAttribute('href'), location.href); } catch { return NaN; }
    const here = new URL(location.href);
    if (url.origin !== here.origin || url.pathname !== '/watch' || here.pathname !== '/watch' ||
        !['https://youtube.com','https://www.youtube.com'].includes(url.origin) ||
        !here.searchParams.get('v') || url.searchParams.get('v') !== here.searchParams.get('v')) return NaN;
    const raw = url.searchParams.get('t') ?? new URLSearchParams(url.hash.slice(1)).get('t') ?? '';
    if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
    const m = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
    return raw && m ? Number(m[1]||0)*3600+Number(m[2]||0)*60+Number(m[3]||0) : NaN;
  }

  function clockAttribute(el) {
    const value = el?.matches('time[datetime]') ? el.getAttribute('datetime') : '';
    const m = value?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
    return m && m[0].length > 2 ? Number(m[1]||0)*3600+Number(m[2]||0)*60+Number(m[3]||0) : seconds(value);
  }

  function bestTime(clockTime, candidates) {
    // A displayed whole-second marker can round or floor a more precise time.
    // Ignore metadata pointing to a different sentence or video.
    const usable = candidates.filter(t => Number.isFinite(t) &&
      (!Number.isFinite(clockTime) || Math.abs(t-clockTime) < 1));
    return usable.find(t => !Number.isInteger(t)) ??
      (Number.isFinite(clockTime) ? clockTime : usable[0]);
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
    const link = row.closest('a[href]') || row.querySelector('a[href]');
    const marker = row.querySelector(TIME) || (youtube && [...row.querySelectorAll('[aria-hidden=true]')]
      .find(el => Number.isFinite(seconds(el.innerText)))) ||
      (link && Number.isFinite(seconds(link.innerText)) ? link : null);
    const body = [...row.querySelectorAll(TEXT)].find(node => node !== marker && !marker?.contains(node) &&
      !node.closest('[class*="TimestampA11y"],.sr-only,.visually-hidden') && visible(node));
    let raw, original;
    if (marker) {
      // YouTube's *visible* clock has aria-hidden=true and a separate spoken
      // accessibility label. Only parse the visible clock, never the label.
      if (!visible(marker, true)) return;
      raw = clean(marker.innerText);
      if (body) original = rendered(body, marker);
      else if (!youtube || !row.querySelector('button, [role=button], [aria-live]')) original = rendered(row, marker);
    } else {
      // Common transcript lists may place the visible clock directly in the
      // row, or attach a unit-labelled time to the row and render only text.
      const parts = rendered(row).match(/^(\[?\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\]?)\s+(.+)$/);
      if (parts) [, raw, original] = parts;
      else if (body) original = rendered(body);
      else if (!row.querySelector('button, [role=button], [aria-live]')) original = rendered(row);
    }
    if (!original || original.length > 1200 || !/[\p{L}\p{N}]/u.test(original)) return;
    if (/\b(?:sk-|Bearer\s+|ghp_|AIza|AKIA)[\w.-]{12,}|-----BEGIN .*PRIVATE KEY/i.test(original)) return;
    const [a, b] = (raw || '').split(/\s*(?:-->|–|—|→|-)\s*/);
    const elements = [row, marker, body];
    const start = bestTime(seconds(a), [labelledTime(elements, 'start'), clockAttribute(marker), jumpTime(link)]);
    if (!Number.isFinite(start) || start >= duration || start > 604800) return;
    const until = Math.round((start + labelledTime(elements, 'duration')) * 1e6) / 1e6;
    const end = bestTime(seconds(b), [labelledTime(elements, 'end'), until]);
    if (b && !(end > start)) return;
    return { start, end: end > start ? end : 0, original };
  }

  function parse(nodes, youtube, duration, established) {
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
    // Once identified, the tail of a virtualized list may contain just one
    // or two remaining rows. Do not weaken detection for a new container.
    if (result.length < (established ? 1 : 3) || valid < seen * .75) return;
    // Discard chapter outlines and sparse links rather than inventing dialogue.
    const gaps = result.slice(1).map((row, i) => row.start - result[i].start).sort((a, b) => a - b);
    if (gaps[Math.floor((gaps.length - 1) / 2)] > (youtube ? 60 : 25)) return;
    return result;
  }

  function panelContents(duration, established) {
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
      const rows = parse(nodes, youtube, duration, panel===established);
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

  const MANUAL = '请在视频说明里点「显示转写文稿」。没有此入口时可开启 CC 或导入字幕文件。';
  const SHOW = /^(?:show transcript|显示转写文稿|显示文字稿|显示转录稿|顯示轉錄稿|顯示文字稿|顯示轉寫文稿)$/i;
  const MORE = /^(?:\.{3}\s*)?(?:more|show more|expand description|更多|显示更多|顯示更多|展开|展開|展开说明|展開說明)$/i;
  const DESCRIPTION = 'ytd-watch-metadata #description, ytd-watch-metadata #description-inline-expander, ' +
    'ytd-video-secondary-info-renderer #description, ytd-video-description-transcript-section-renderer';
  const CONTROLS = ':is(' + DESCRIPTION + ') :is(button, tp-yt-paper-button, [role="button"])';
  const OPEN_PANEL = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]' +
    '[visibility$="_EXPANDED"]';

  function transcriptControl(scope, expand) {
    for (const node of scope.querySelectorAll(CONTROLS)) {
      if (!visible(node) || node.matches(':disabled') ||
          node.closest('a, [href], [disabled], [aria-disabled=true], ytd-comments, ytd-comment-thread-renderer') ||
          node.querySelector('a, [href]')) continue;
      const label = clean(node.getAttribute('aria-label') || node.innerText).normalize('NFKC');
      if (!expand && SHOW.test(label)) return node;
      if (expand && node.id === 'expand' && MORE.test(label) &&
          !node.closest('[aria-expanded=true], ytd-text-inline-expander[is-expanded]')) return node;
    }
  }

  // Listen for one UI transition. A timeout never causes a second click.
  function onChange(scope, read, signal) {
    const immediate = read();
    if (immediate || signal?.aborted) return Promise.resolve(immediate);
    return new Promise(resolve => {
      const cancel = () => done(null);
      const done = value => {
        clearTimeout(timeout);
        observer.disconnect();
        signal?.removeEventListener('abort',cancel);
        resolve(value);
      };
      const observer = new MutationObserver(() => {
        const value = read();
        if (value) done(value);
      });
      const timeout = setTimeout(() => done(read()), 1500);
      signal?.addEventListener('abort', cancel, { once:true });
      observer.observe(scope, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ['visibility', 'hidden', 'style', 'aria-hidden', 'aria-label', 'disabled'] });
    });
  }

  function checkSignal(signal) {
    if (signal?.aborted) throw new DOMException('已取消打开文字稿。','AbortError');
  }

  async function openPanel(signal) {
    const id = new URL(location.href).searchParams.get('v');
    if (window.top !== window || !['https://www.youtube.com', 'https://youtube.com'].includes(location.origin) ||
        location.pathname !== '/watch' || !id || !/^[\w-]{1,64}$/.test(id)) {
      throw Error('请在 YouTube 桌面版视频播放页使用。');
    }
    const video = videoOnPage();
    const scope = video?.closest('ytd-watch-flexy') || document.querySelector('ytd-watch-flexy:not([hidden])');
    const route = routeKey();
    const checkPage = () => {
      checkSignal(signal);
      if (document.hidden || !scope?.isConnected || !video?.isConnected || !scope.contains(video) ||
          scope.closest(SKIP) || (scope.getAttribute('video-id') || id) !== id || routeKey() !== route) {
        throw Error('请等当前视频加载完成后再试。');
      }
    };
    const opened = () => [...scope.querySelectorAll(OPEN_PANEL + ',' + YT)].some(node => visible(node));
    checkPage();
    if (opened()) return '文字稿已打开。';
    let button = transcriptControl(scope, false);
    if (!button) {
      const expand = transcriptControl(scope, true);
      if (!expand) throw Error(MANUAL);
      expand.click();
      await onChange(scope, () => opened() || transcriptControl(scope, false), signal);
      checkPage();
      if (opened()) return '文字稿已打开。';
      button = transcriptControl(scope, false);
    }
    if (!button) throw Error(MANUAL);
    button.click();
    const shown = await onChange(scope, opened, signal);
    checkPage();
    if (!shown) throw Error('尚未检测到文字稿。' + MANUAL);
    return '已打开 YouTube 文字稿，正在识别时间码。';
  }

  let opening;
  globalThis.openYiduTranscript = async function (signal) {
    checkSignal(signal);
    const route=routeKey();
    if (!opening || opening.signal?.aborted || route!==opening.route) {
      const current={signal,route};
      current.promise=openPanel(signal).finally(() => { if(opening===current) opening=null; });
      opening=current;
    }
    return opening.promise;
  };

  globalThis.createTranscriptReader = function createTranscriptReader({ onTimeline, onClear }) {
    let controller, observer, timer, heartbeat, video, media, route, holder;
    let label = '', lang = '', rows = [], obsolete = null, nextProbe = 0, largestGap = 0;
    const byTime = new Map();

    function getPanel() {
      return controller && !document.hidden && visible(holder) ? holder : null;
    }
    function status() {
      const duration = Number.isFinite(video?.duration) && video.duration > 0 ? video.duration : 0;
      const start = rows[0]?.start ?? 0;
      const end = Math.min(rows.at(-1)?.end ?? 0, duration || Infinity);
      // Silence and end credits can legitimately lack captions. These are
      // conservative estimates only, never an assertion of completeness.
      let coverage = 'unknown';
      if (rows.length >= MAX_ROWS) coverage = 'partial';
      else if (duration && rows.length) {
        const edge = Math.max(2, Math.min(12, duration * .1));
        const gap = Math.max(8, Math.min(22, duration * .1));
        coverage = start <= edge && duration-end <= edge && largestGap <= gap ? 'likely' : 'partial';
      }
      return {
        enabled: !!controller, count: rows.length, label, visible: !!getPanel(),
        start, end, duration, coverage
      };
    }

    function clear() {
      const had = rows.length > 0;
      rows = [];
      largestGap = 0;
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
      const panel = panelContents(duration, rows.length >= 3 ? holder : null);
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
      largestGap = rows.reduce((value, cue, i) => i ? Math.max(value, cue.start - rows[i-1].end) : 0, 0);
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
        attributeFilter: ['src', 'hidden', 'aria-hidden', 'visibility', 'open', 'lang', 'data-sensitive', 'data-private',
          'datetime','href',...ATTR_KEYS]
      });
      const options = { signal: controller.signal, capture: true, passive: true };
      for (const name of ['popstate', 'hashchange', 'loadedmetadata', 'durationchange', 'emptied', 'visibilitychange']) {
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
    return { start, stop, refresh: scan, status, getPanel };
  };
})();
