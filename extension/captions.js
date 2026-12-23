(() => {
  'use strict';

  // Only read captions that the player's DOM or the browser's TextTrack API exposes.
  const PLAYERS = '.html5-video-player,.bpx-player-container,.bilibili-player-video-wrap,' +
    '.video-js,.dplayer,.plyr,.artplayer,.jwplayer,.shaka-video-container,.watch-video,.xgplayer';
  const CAPTIONS = '.ytp-caption-window-container,.bpx-player-subtitle-wrap,' +
    '.bili-subtitle-x-subtitle-panel,.bilibili-player-video-subtitle,.vjs-text-track-display,' +
    '.dplayer-subtitle,.plyr__captions,.art-subtitle,.jw-text-track-display,.shaka-text-container,' +
    '.player-timedtext,.xgplayer-subtitles,.xgplayer-texttrack';
  const LEAVES = '.ytp-caption-segment,.bili-subtitle-x-subtitle-panel-text,' +
    '.bpx-player-subtitle-item,.bilibili-player-video-subtitle-item';
  const MARKERS = {
    en: /\b(?:the|and|are|is|was|don't|it's|that|you|this|with|your|from|what|they|have)\b/gi,
    fr: /\b(?:les|est|une|c'est|dans|pour|que|pas|nous|vous|avec|elle|sont|mais)\b/gi,
    de: /\b(?:der|die|das|und|ich|ist|wir|ein|eine|nicht|sie|mit|auf|sind|für)\b/gi,
    es: /\b(?:los|las|una|del|que|para|estoy|esto|pero|como|con|por|hay|usted|son)\b/gi
  };
  function sameLanguage(text, target, language) {
    if (!/\p{L}/u.test(text)) return true;
    const lang = (language || '').toLowerCase();
    const base = target.split('-')[0];
    if (lang && lang !== 'und') {
      if (lang.split('-')[0] !== base) return false;
      if (base !== 'zh') return true;
      if (/-(tw|hk|hant|mo)/.test(lang)) return target === 'zh-TW';
      if (/-(cn|sg|hans)/.test(lang)) return target === 'zh-CN';
    }
    if (base === 'ja') return /[\u3041-\u309f\u30a1-\u30fa]/.test(text);
    if (base === 'ko') return /[\uac00-\ud7af]/.test(text);
    if (base === 'zh') {
      if (/[ぁ-ヿ가-힣]/.test(text)) return false;
      const han = (text.match(/\p{Script=Han}/gu) || []).length;
      if (han < (text.match(/\p{L}/gu) || []).length * 0.6) return false;
      // Be conservative with unlabelled Traditional Chinese and mixed scripts.
      return target === 'zh-CN' && !/[這個們麼還說對會來開為經時過裡與學請讓點從]/.test(text);
    }
    return MARKERS[base] && !/[^\p{Script=Latin}\P{L}]/u.test(text)
      && (text.match(MARKERS[base]) || []).length >= 2;
  }

  const normalize = text => String(text || '').replace(/[\u200b\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  // Breaks inserted by the player are layout hints, not translation units.
  function oneLine(parts) {
    let text = '';
    for (const source of parts) {
      const part = normalize(source);
      if (!part || part === text || text.endsWith(' ' + part)) continue;
      if (!text || part.startsWith(text + ' ')) { text = part; continue; }
      const join = /[\p{Script=Han}ぁ-ヿ，。；！？、]$/u.test(text) &&
        /^[\p{Script=Han}ぁ-ヿ]/u.test(part);
      text += (join || /^[.,!?;:，。；！？、…]/.test(part) ? '' : ' ') + part;
    }
    return text;
  }
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ', lrm: '', rlm: '' };
  function cueText(cue) {
    if (typeof cue.original === 'string') return normalize(cue.original);
    const text = String(cue.text || '').replace(/<[^>\n]{1,160}>|\{\\[^}\n]{1,160}\}/g, '')
      .replace(/&(amp|lt|gt|quot|apos|#39|nbsp|lrm|rlm);/g, (_, key) => entities[key]);
    return normalize(text);
  }

  function parseFile(text) {
    if (typeof text !== 'string' || text.length > 2 * 1024 * 1024) {
      throw new Error('请选择不超过 2 MB 的 UTF-8 字幕文件。');
    }
    const timestamp = /^(?:(\d{1,3}):)?(\d{1,2}):([0-5]\d)[,.](\d{1,3})$/;
    function seconds(value) {
      const m = timestamp.exec(value);
      return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number('0.' + m[4]) : NaN;
    }
    const cues = [];
    for (const block of text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)) {
      const lines = block.trim().split('\n');
      if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0])) continue;
      const i = lines.findIndex(line => line.includes('-->'));
      const match = i < 0 ? null : /^\s*(\S+?)\s*-->\s*(\S+)/.exec(lines[i]);
      if (!match) continue;
      const startTime = seconds(match[1]), endTime = seconds(match[2]);
      const body = lines.slice(i + 1).join(' ');
      if (endTime > startTime && cueText({ text: body })) cues.push({ startTime, endTime, text: body });
    }
    if (!cues.length) throw new Error('没有找到可播放的字幕，请检查 SRT 或 WebVTT 文件。');
    return cues.sort((a, b) => a.startTime - b.startTime);
  }
  globalThis.parseYiduFile = parseFile;

  // TextTrackCueList is time ordered and live. Avoid copying a whole film on every tick.
  function nearTime(cues, time) {
    const active = [], ahead = [];
    let lo = 0, hi = cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cues[mid].startTime <= time) lo = mid + 1;
      else hi = mid;
    }
    for (let i = Math.max(0, lo - 8); i < lo; i++) {
      const cue = cues[i];
      if (cue.endTime <= time) continue;
      const original = cueText(cue);
      if (original) active.push({ original, start: cue.startTime, end: cue.endTime, index: i });
    }
    for (let i = lo; i < cues.length && i < lo + 5 && cues[i].startTime <= time + 20; i++) {
      ahead.push(cueText(cues[i]));
    }
    return {
      active, nextIndex: lo, ahead: ahead.filter(Boolean),
      soon: lo < cues.length && cues[lo].startTime - time < 4
    };
  }

  // A transcript may only expose whole seconds. When exact on-screen CC
  // text matches an adjacent pretranslated cue, use the player’s switch
  // point instead of anticipating or repeating it at a rounded timestamp.
  function matchSpokenCue(nearby, cues, time, text) {
    const words = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const current = words(text);
    if (current.length < 3 || current === words(oneLine(nearby.active.map(c=>c.original)))) return;
    const hits=[];
    for(let i=Math.max(0,nearby.nextIndex-4);i<Math.min(cues.length,nearby.nextIndex+3);i++){
      const cue=cues[i];
      if(cue.startTime>time+1 || cue.endTime<time-1)continue;
      const result=[];
      let sentence='';
      for(let j=i;j<Math.min(i+3,cues.length);j++){
        const part=cues[j];
        if(j>i && part.startTime-cues[j-1].endTime>1)break;
        const original=cueText(part);
        sentence+=words(original);
        if(!current.startsWith(sentence))break;
        result.push({original,start:part.startTime,end:part.endTime,index:j});
        if(sentence===current){hits.push(result);break;}
      }
    }
    if(hits.length===1)nearby.active=hits[0];
  }

  function area(rect) {
    return Math.max(0, Math.min(innerWidth, rect.right) - Math.max(0, rect.left)) *
      Math.max(0, Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top));
  }

  function videoVisible(element) {
    return element.checkVisibility
      ? element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      : getComputedStyle(element).visibility === 'visible' && getComputedStyle(element).opacity !== '0';
  }

  function bestVideo() {
    let best = null, score = 0;
    for (const video of document.querySelectorAll('video')) {
      if (document.fullscreenElement && !document.fullscreenElement.contains(video)) continue;
      const rect = video.getBoundingClientRect();
      if (rect.width < 90 || rect.height < 48 || !videoVisible(video)) continue;
      const value = area(rect) * (video.paused || video.ended ? 1 : 2);
      if (value > score) { best = video; score = value; }
    }
    return best;
  }

  function playerFor(video) {
    const known = video.closest(PLAYERS);
    if (known) return known;
    let scope = video.parentElement;
    for (let i = 0; i < 3 && scope; i++) {
      if (scope.querySelector(CAPTIONS + ',' + LEAVES)) return scope;
      if (!scope.parentElement || scope === document.body || scope.parentElement.querySelectorAll('video').length > 1) break;
      scope = scope.parentElement;
    }
    return video.parentElement;
  }

  const COLORS = { warm: '#fff5bc', white: '#ffffff', mint: '#a7f3d0' };
  function videoOptions(values, previous = { scale: 1, offset: 0, bottom: 10, color: 'warm', background: 82 }) {
    const clamp = (key, min, max) => Number.isFinite(values?.[key])
      ? Math.max(min, Math.min(max, values[key])) : previous[key];
    let layers = previous.layers;
    if (values?.layers && typeof values.layers === 'object') {
      layers = { ...layers, ...values.layers };
      for (const name of ['original', 'translation']) {
        if (values.layers[name]) layers[name] = { ...previous.layers?.[name], ...values.layers[name] };
      }
    }
    return {
      scale: clamp('scale', .7, 1.6), offset: clamp('offset', -10, 10),
      bottom: clamp('bottom', 4, 35), background: clamp('background', 0, 100),
      layers,
      color: Object.hasOwn(COLORS, values?.color) ? values.color : previous.color
    };
  }

  function makeOverlay() {
    const host = document.createElement('div');
    host.setAttribute('data-ds-ignore', '');
    host.setAttribute('translate', 'no');
    host.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important;' +
      'pointer-events:none!important;display:block!important;margin:0!important;inset:auto!important;' +
      'overflow:visible!important;text-align:center!important;transform:translateY(-100%)!important;' +
      'font-family:system-ui,"Microsoft YaHei",sans-serif!important;line-height:1.36!important;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const box = document.createElement('div'), original = document.createElement('div'), translation = document.createElement('div');
    for (const node of [box, original, translation]) node.setAttribute('data-ds-ignore', '');
    box.style.cssText = 'display:inline-block;max-width:98%;background:rgba(8,12,18,.82);border-radius:.38em;' +
      'padding:.22em .55em;box-sizing:border-box;overflow-wrap:anywhere;white-space:pre-line;text-shadow:0 1px 2px #000;';
    original.style.cssText = 'font-size:.78em;color:#f2f5f9;font-weight:500;';
    translation.style.cssText = 'color:#fff5bc;font-weight:650;';
    original.dir = translation.dir = 'auto';
    box.append(original, translation);
    shadow.append(box);
    let previous = '';
    return {
      show(video, rect, first, second, options) {
        const full = document.fullscreenElement;
        const nativeFull = full === video;
        const parent = full && !nativeFull ? full : document.documentElement;
        if (host.parentNode !== parent || host.hasAttribute('popover') !== nativeFull) {
          host.remove();
          host.removeAttribute('popover');
          if (nativeFull) host.setAttribute('popover', 'manual');
          parent.append(host);
        }
        // A real <video> cannot display HTML children. A manual popover uses the top layer.
        if (nativeFull && host.showPopover && !host.matches(':popover-open')) {
          try { host.showPopover(); } catch { return false; }
        }
        const width = Math.min(rect.width * 0.94, innerWidth * 0.96);
        const left = Math.max(0, Math.min(innerWidth - width, rect.left + (rect.width - width) / 2));
        const bottom = Math.min(rect.bottom, innerHeight) - rect.height * options.bottom / 100;
        const size = Math.round(Math.max(14, Math.min(44, width / 33, rect.height / 17)) * options.scale);
        const key = [left, bottom, width, size, options.color, options.background].join('/');
        if (previous !== key) {
          previous = key;
          box.style.backgroundColor = 'rgba(8,12,18,' + options.background / 100 + ')';
          translation.style.color = COLORS[options.color];
          for (const [prop, value] of Object.entries({ left, top: bottom, width, 'font-size': size })) {
            host.style.setProperty(prop, value + 'px', 'important');
          }
        }
        if (original.textContent !== first) original.textContent = first;
        if (translation.textContent !== second) translation.textContent = second;
        globalThis.styleYiduCaptions?.({ host, box, original, translation, options, size, first, second, rect, bottom, video });
        return true;
      },
      hide() { if (host.isConnected) host.remove(); }
    };
  }

  globalThis.createCaptionTranslator = function (api) {
    let enabled = false, mode = 'bilingual', target = 'zh-CN', done = 0, source = '';
    let video = null, player = null, track = null, selected = null, file = null, media = '';
    let options = videoOptions(), canOffset = false, watched = [];
    let timer = 0, frame = 0, settleTimer = 0, boundaryTimer = 0, nextScan = 0, lastDom = 0, generation = 0, lastStatus = '';
    let blocked = false, batches = 0, lastRequest = 0;
    let fullTrack = false, explicitlyRequested = false, playbackStarted = false, sheet = null;
    const cache = new Map(), pending = new Set(), stable = new Map(), hidden = new Map();
    const priorModes = new Map(), waiting = new Map();
    const records = [], byText = new Map();
    const layer = makeOverlay();
    const observer = new MutationObserver(schedule);
    let guard = null, guardedPlayer = null;
    const maskId = 'yidu-' + Math.random().toString(36).slice(2);
    const CC = CAPTIONS + ',' + LEAVES;
    const replacement = new MutationObserver(records => {
      if (!enabled || frame) return;
      for (const r of records) {
        if ([...r.addedNodes, ...r.removedNodes].some(n =>
          n.nodeType === 1 && (n.matches(CC) || n.querySelector(CC)))) {
          schedule();
          break;
        }
      }
    });
    function guardNative(root) {
      if (root === guardedPlayer && (!root || root.getAttribute('data-yidu-player') === maskId)) return;
      replacement.disconnect();
      if (guardedPlayer?.getAttribute('data-yidu-player') === maskId) guardedPlayer.removeAttribute('data-yidu-player');
      guardedPlayer = root;
      if (!root) {
        if (guard) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== guard);
        guard = null;
        return;
      }
      // Clip at the player boundary even during replacement or site opacity
      // changes, without hiding the DOM text from innerText and layout APIs.
      if (!guard) {
        guard = new CSSStyleSheet();
        guard.replaceSync('[data-yidu-player="'+maskId+'"] :is('+CC+'){clip-path:inset(100%) !important;pointer-events:none !important;}');
        document.adoptedStyleSheets = [...document.adoptedStyleSheets,guard];
      }
      root.setAttribute('data-yidu-player', maskId);
      replacement.observe(root, { childList:true, subtree:true });
    }
    function atBoundary(cues, nearby, time) {
      if (video.paused || video.ended || video.playbackRate <= 0) return;
      const next = Math.min(cues[nearby.nextIndex]?.startTime ?? Infinity, ...nearby.active.map(cue => cue.end));
      const ms = (next - time) * 1000 / video.playbackRate;
      if (ms >= 0 && ms <= 180) boundaryTimer = setTimeout(tick, Math.max(5, Math.ceil(ms)));
    }
    function availableTracks() {
      if (!video) return [];
      const declared = new Map(Array.from(video.querySelectorAll('track'), el => [el.track, el.readyState]));
      return Array.from(video.textTracks).filter(t => {
        if (!['subtitles', 'captions'].includes(t.kind) || declared.get(t) === 3) return false;
        return t.mode === 'disabled' || t.cues?.length || declared.get(t) < 2;
      });
    }
    function status() {
      const native = availableTracks();
      const tracks = native.map((t, index) => {
        const label = [normalize(t.label), normalize(t.language)].filter(Boolean);
        return { index, label: [...new Set(label)].join(' · ').slice(0, 80) || '字幕轨 ' + (index + 1) };
      });
      return {
        enabled, found: !!video, active: !!source, done, source, file: file?.name || '', historyCount: records.length,
        canOffset, tracks, trackIndex: native.indexOf(selected), fullTrack,
        waitingForPlay: !!(fullTrack && sheet && sheet.ready<sheet.rows.length && !permittedToPrefetch()),
        totalCues: sheet?.rows.length || 0, readyCues: !sheet ? 0 : fullTrack ? sheet.ready :
          sheet.rows.reduce((count, row) => count + Number(!!row.translation || cache.has(row.original)), 0),
        external: file?.external || ''
      };
    }

    // The look-ahead queue is separate from the transcript. Only observed lines enter this list.
    function remember(original, start, end, live = false) {
      if (!Number.isFinite(start) || start < 0) return;
      if (!Number.isFinite(end) || end <= start) end = start + 0.25;
      let rows = byText.get(original);
      if (!rows) byText.set(original, rows = new Set());
      for (const row of rows) {
        const repeated = live ? start >= row.start - .2 && start <= row.end + .2 : row.start === start && row.end === end;
        if (!repeated) continue;
        row.start = Math.min(start, row.start);
        row.end = Math.max(end, row.end);
        return row;
      }
      const row = { start, end, original, translation: fullTrack && sheet ? '' : cache.get(original) || '' };
      rows.add(row);
      records.push(row);
      if (records.length > 2000) {
        const oldest = records.shift();
        const oldRows = byText.get(oldest.original);
        oldRows.delete(oldest);
        if (!oldRows.size) byText.delete(oldest.original);
      }
      return row;
    }
    function history() {
      return records.map(row => ({ ...row })).sort((a, b) => a.start - b.start || a.end - b.end);
    }
    function clearHistory() {
      records.length = 0;
      byText.clear();
    }
    function mediaChanged() {
      const current = video?.srcObject || video?.currentSrc;
      return !!(media && current && current !== media);
    }
    function seek(seconds) {
      if (!enabled || !video?.isConnected || mediaChanged()) {
        throw new Error('当前视频已关闭或已切换，请重新打开字幕。');
      }
      if (!Number.isFinite(seconds) || seconds < 0) {
        throw new Error('跳转时间超出视频范围。');
      }
      // Transcript/export times stay on the original cue timeline. Move the playback clock only here.
      if (canOffset) seconds = Math.max(0, seconds + options.offset);
      if (seconds > video.duration) {
        throw new Error('跳转时间超出视频范围。');
      }
      const ranges = video.seekable;
      if (ranges.length || video.duration === Infinity) {
        let available = false;
        for (let i = 0; i < ranges.length; i++) {
          if (ranges.start(i) <= seconds && seconds <= ranges.end(i)) available = true;
        }
        if (!available) throw new Error('这段视频目前无法回看，可能已超出直播回放范围。');
      }
      // Assigning currentTime preserves playback and pause state, including when autoplay is blocked.
      try { video.currentTime = seconds; }
      catch { throw new Error('播放器不支持跳转，请等待视频加载后重试。'); }
      stable.clear();
      waiting.clear();
      layer.hide();
      dim([]);
      tick();
      return seconds;
    }

    function notify() {
      const state = JSON.stringify(status());
      if (state !== lastStatus) { lastStatus = state; api.changed(); }
    }
    function cancelQueue() {
      clearTimeout(settleTimer);clearTimeout(boundaryTimer);
      generation++;
      pending.clear();
      stable.clear();
      waiting.clear();
      lastRequest = 0;
      // Keep the physical slot count until outstanding requests settle, even across language changes.
    }
    function reset() {
      cancelQueue();
      cache.clear();
      sheet = null;
      blocked = false;
      done = 0;
    }
    function translate(texts, language, interval = 350) {
      if (blocked || batches >= 2 || Date.now() - lastRequest < interval) return;
      const ask = [];
      for (const text of new Set(texts)) {
        if (cache.has(text) || pending.has(text) || text.length > 600 || !text) continue;
        if (sameLanguage(text, target, language)) continue;
        ask.push(text);
        if (ask.length === 5) break;
      }
      if (!ask.length) return;
      for (const text of ask) pending.add(text);
      const epoch = generation;
      batches++;
      lastRequest = Date.now();
      Promise.resolve().then(() => epoch === generation && api.translate(ask, 'caption')).then(answers => {
        if (epoch !== generation) return;
        if (!Array.isArray(answers) || answers.length !== ask.length || answers.some(x => !normalize(x))) {
          throw new Error('字幕翻译返回不完整，请重试。');
        }
        ask.forEach((text, i) => {
          const translation = normalize(answers[i]);
          cache.set(text, translation);
          // A fast CC line may already have disappeared. Only update rows sharing its exact text.
          for (const row of byText.get(text) || []) if (!row.translation) row.translation = translation;
          if (cache.size > 800) cache.delete(cache.keys().next().value);
        });
        done += ask.length;
      }).catch(error => {
        if (epoch !== generation || blocked) return;
        blocked = true;
        api.error(error);
      }).finally(() => {
        batches--;
        if (epoch !== generation) { schedule(); return; }
        for (const text of ask) pending.delete(text);
        // Re-read media time and visible lines; a response may arrive after a seek.
        tick();
      });
    }
    function translateNearby(current, { ahead, soon }, language) {
      const missing = text => !cache.has(text) && !pending.has(text) && !sameLanguage(text, target, language);
      if (current.some(missing) || ahead.filter(missing).length >= 3 ||
        (soon && ahead.length && missing(ahead[0])) || (!current.length && ahead.some(missing))) {
        translate([...current, ...ahead], language);
      }
    }
    // Keep a cue-indexed transcript independent of replay history and the short-lived rolling cache.
    // Identical lines in different scenes can receive different translations.
    function indexTrack(owner, cues, language) {
      const previous = sheet;
      const length = cues.length;
      if (previous?.owner === owner && previous.length === length && previous.first === cues[0] &&
          previous.last === cues[length - 1] && previous.lastText === cues[length - 1].text) return previous;
      if (previous && previous.owner !== owner) { reset(); clearHistory(); }
      const rows = [], jobs = [], byIndex = new Map(), previousByStart = new Map();
      // Virtualized transcripts can prepend rows or refine the previous end time. Reuse both completed
      // translations and outstanding jobs by the stable start + text pair, never by the shifted index.
      for (const row of sheet?.rows || []) {
        if (!previousByStart.has(row.start)) previousByStart.set(row.start, []);
        previousByStart.get(row.start).push(row);
      }
      let ready = 0;
      for (let index = 0; index < length; index++) {
        const cue = cues[index];
        const original = cueText(cue), start = cue.startTime, end = cue.endTime;
        if (!original || !Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) continue;
        const candidates = previousByStart.get(start);
        const match = candidates?.findIndex(candidate => candidate.original === original);
        let row = match >= 0 ? candidates.splice(match, 1)[0] : null;
        if (row) {
          if (end !== row.end) {
            for (const item of byText.get(original) || []) {
              if (item.start === start && item.end === row.end) item.end = end;
            }
          }
          row.index = index;
          row.end = end;
        } else {
          row = { index, start, end, original, translation: '', parts: [] };
          if (sameLanguage(original, target, language)) row.translation = original;
          else {
            // Long imported cues can exceed the API batch budget. Never split a surrogate pair.
            for (let from = 0; from < original.length;) {
              let to = Math.min(from + 3000, original.length);
              if (to < original.length && /[\uD800-\uDBFF]/.test(original[to - 1])) to--;
              row.parts.push({ row, text: original.slice(from, to), value: '', epoch: -1 });
              from = to;
            }
          }
        }
        row.position = rows.length;
        row.firstJob = jobs.length;
        if (row.translation) ready++;
        for (const part of row.parts) jobs.push(part);
        byIndex.set(index, row);
        rows.push(row);
      }
      sheet = {
        owner, length, first: cues[0], last: cues[length - 1], lastText: cues[length - 1].text,
        rows, jobs, byIndex, ready, cursor: 0, priority: -1
      };
      return sheet;
    }
    function timeline() {
      return (sheet?.rows || []).map(({ start, end, original, translation }) => ({
        start, end, original, translation: translation || (!fullTrack && cache.get(original)) || ''
      }));
    }
    function permittedToPrefetch() {
      if (!video.paused && !video.ended && !video.muted && video.volume > 0 && video.currentTime > 0) playbackStarted = true;
      return explicitlyRequested || !!file?.name || !api.isAutomatic?.() || playbackStarted;
    }
    function takeBatch(plan, priority, playingNow) {
      const { jobs, rows } = plan;
      if (!jobs.length || plan.ready === rows.length) return null;
      if (priority !== plan.priority) {
        plan.priority = priority;
        plan.cursor = plan.byIndex.get(priority)?.firstJob || 0;
      }
      const available = job => !job.value && job.epoch !== generation;
      let i = plan.cursor % jobs.length;
      for (let n = 0; n < jobs.length && !available(jobs[i]); n++) i = (i + 1) % jobs.length;
      if (!available(jobs[i])) return null;
      const batch = [];
      let size = 0;
      // Favor quick first paint, then choose a sentence or a silence near the end of each batch.
      const urgent = jobs[i].row.index === priority;
      // Send the cue already on screen alone. The second slot can translate
      // upcoming material without making this cue wait for a long JSON reply.
      const limit = urgent ? (playingNow ? 1 : 4) : 12;
      for (; i < jobs.length && batch.length < limit; i++) {
        const job = jobs[i], prior = batch.at(-1);
        if (!available(job) || size + job.text.length > 3000) break;
        if (prior && batch.length >= (urgent ? 3 : 8) &&
          (job.row.start - prior.row.end >= 1.1 || /[.!?…。！？]["'”’」）)]?$/.test(prior.text))) break;
        batch.push(job);
        size += job.text.length;
      }
      plan.cursor = i;
      const before = rows[batch[0].row.position - 1]?.original || '';
      const after = rows[batch.at(-1).row.position + 1]?.original || '';
      return { batch, context: {
        urgent:urgent && playingNow,
        before: before.slice(-180).replace(/^[\uDC00-\uDFFF]/, ''),
        after: after.slice(0, 180).replace(/[\uD800-\uDBFF]$/, '')
      } };
    }
    async function sendTrackBatch({ batch, context }) {
      const epoch = generation;
      for (const job of batch) job.epoch = epoch;
      batches++;
      try {
        await Promise.resolve();
        if (epoch !== generation || document.hidden || !video?.isConnected || mediaChanged() || blocked) return;
        const answers = await api.translate(batch.map(job => job.text), 'timeline', context);
        if (epoch !== generation || !video?.isConnected || mediaChanged()) return;
        if (!Array.isArray(answers) || answers.length !== batch.length ||
            answers.some(text => typeof text !== 'string' || !normalize(text))) {
          throw new Error('整轨字幕翻译结果不完整，请重试。');
        }
        batch.forEach((job, index) => {
          const row = job.row;
          if (sheet?.byIndex.get(row.index) !== row) return;
          job.value = normalize(answers[index]);
          if (row.translation || row.parts.some(part => !part.value)) return;
          row.translation = row.parts.map(part => part.value).join(/^(zh|ja)/.test(target) ? '' : ' ');
          sheet.ready++;
          done++;
          for (const item of byText.get(row.original) || []) {
            if (item.start === row.start && item.end === row.end) item.translation = row.translation;
          }
        });
      } catch (error) {
        if (epoch === generation && !blocked) { blocked = true; api.error(error); }
      } finally {
        batches--;
        for (const job of batch) if (job.epoch === epoch) job.epoch = -1;
        if (enabled) schedule();
      }
    }
    function prefetch(plan, nearby) {
      if (blocked || !permittedToPrefetch()) return;
      const priority = nearby.active[0]?.index ?? nearby.nextIndex;
      while (batches < 2) {
        const next = takeBatch(plan, priority, nearby.active.length > 0);
        if (!next) break;
        sendTrackBatch(next);
      }
    }
    function matchingTrack(lines, time) {
      // Do not change a track's mode to guess a language. The active cue must match the DOM.
      for (const t of video.textTracks) {
        if (!['subtitles', 'captions'].includes(t.kind) || t.mode === 'disabled' || !t.cues?.length) continue;
        const nearby = nearTime(t.cues, time);
        if (nearby.active.some(cue => lines.includes(cue.original))) {
          return { ...nearby, language: t.language };
        }
      }
      return null;
    }
    function observeLines(lines, now, time) {
      const matched = matchingTrack(lines, time);
      const ready = [];
      for (const line of stable.keys()) if (!lines.includes(line)) stable.delete(line);
      for (const line of lines) {
        const cue = matched?.active.find(item => item.original === line);
        if (cue) {
          remember(line, cue.start, cue.end);
          stable.delete(line);
          ready.push(line);
          continue;
        }
        let item = stable.get(line);
        if (!item || time < item.last - .15 || time > item.last + 1.5) {
          item = { since: now, start: time, last: time };
          stable.set(line, item);
        }
        item.last = time;
        // Stable sentence snapshots can go straight to the worker. Coalesce
        // word-by-word changes without adding a full polling interval.
        const first = !lastRequest || now - lastRequest >= 400;
        const settle = /[.?!。？！…]["'”’]?$/.test(line) ? 0 : first && line.length > 18 ? 30 : first ? 60 : 135;
        const left = settle - (now - item.since);
        if (left > 0 && !cache.has(line)) {
          settleTimer = setTimeout(tick, left);
          continue;
        }
        item.row ||= remember(line, item.start, time, true);
        if (item.row) item.row.end = Math.max(item.row.end, time);
        ready.push(line);
      }
      if (matched) {
        translateNearby(ready, matched, matched.language);
        return;
      }
      for (const line of ready) {
        if (line.length <= 600 && !sameLanguage(line, target, '')) waiting.set(line, now);
      }
      for (const [line, seen] of waiting) {
        if (cache.has(line) || pending.has(line) || now - seen > 2200 || waiting.size > 5 ||
            (line !== lines[0] && lines[0]?.startsWith(line + ' '))) waiting.delete(line);
      }
      if (!waiting.size || blocked || batches >= 2) return;
      const delay = 125 - (now - lastRequest);
      if (delay > 0) { settleTimer = setTimeout(tick, delay); return; }
      // Prioritize the newest cue. Older queued fragments only fill a free
      // slot after the currently visible cue has gone out.
      const urgent = ready.filter(line => waiting.has(line));
      if (urgent.length) {
        translate(urgent, '', 0);
        for (const line of urgent) waiting.delete(line);
      }
      if (waiting.size && batches < 2) translate([...waiting.keys()], '', 0);
    }
    function watchLines(nodes) {
      if (nodes.length === watched.length && nodes.every((node, i) => node === watched[i])) return;
      observer.disconnect();
      watched = nodes;
      for (const node of nodes) observer.observe(node, { childList: true, characterData: true, subtree: true, attributes:true, attributeFilter:['style','hidden','aria-hidden'] });
    }
    function dim(nodes) {
      for (const [node, saved] of hidden) {
        if (nodes.includes(node)) continue;
        if (node.style.opacity === '0' && node.style.getPropertyPriority('opacity') === 'important') {
          node.style.setProperty('opacity', saved.value, saved.priority);
        }
        hidden.delete(node);
      }
      for (const node of nodes) {
        if (hidden.has(node) && node.style.opacity === '0' && node.style.getPropertyPriority('opacity') === 'important') continue;
        hidden.set(node, { value: node.style.opacity, priority: node.style.getPropertyPriority('opacity') });
        node.style.setProperty('opacity', '0', 'important');
      }
    }
    function restoreTrack() {
      for (const [item, mode] of priorModes) {
        if (item.mode === 'hidden') item.mode = mode;
      }
      priorModes.clear();
      track = null;
    }
    function hideNative(item) {
      if (item.mode === 'hidden') return;
      priorModes.set(item, item.mode);
      item.mode = 'hidden';
    }
    function primeTrack() {
      if (!fullTrack || file || selected || track || !video.closest(PLAYERS)) return;
      if (availableTracks().some(t=>t.mode!=='disabled')) return;
      // A declared track initially exposes no cues until the browser loads it.
      // Do not guess among different languages when there is no default.
      const candidates = Array.from(video.querySelectorAll('track[src]')).filter(el=>
        el.readyState!==3 && ['captions','subtitles'].includes(el.track.kind));
      const preferred = candidates.find(el=>el.default) || (candidates.length===1?candidates[0]:null);
      if (preferred) hideNative(preferred.track);
    }
    function chooseTrack() {
      const tracks = availableTracks();
      if (file || selected) {
        track = selected;
        if (track) hideNative(track);
        if (file || track?.cues?.length) {
          for (const item of tracks) if (item.mode === 'showing') hideNative(item);
        }
        return;
      }
      if (track && (!tracks.includes(track) || track.mode === 'disabled')) {
        priorModes.delete(track);
        track = null;
      }
      const showing = tracks.find(t => t.mode === 'showing');
      if (showing && showing !== track) {
        // A site or the user chose a new channel. Do not resurrect the previous channel on stop.
        if (priorModes.get(track) === 'disabled') track.mode = 'disabled';
        priorModes.delete(track);
        track = showing;
      }
      if (!track) {
        track = tracks.find(t => t.mode === 'hidden' && t.cues?.length);
        if (!track && !video.closest(PLAYERS)) {
          const declared = Array.from(video.querySelectorAll('track')).filter(e => tracks.includes(e.track));
          track = (declared.find(e => e.default) || declared[0])?.track;
        }
      }
      if (track) hideNative(track);
      for (const t of tracks) if (t.mode === 'showing') hideNative(t);
    }
    function selectTrack(index) {
      if (!enabled || !video?.isConnected || mediaChanged()) throw new Error('请先在当前视频上开启字幕翻译。');
      const tracks = availableTracks();
      if (!Number.isInteger(index) || index < -1 || index >= tracks.length) {
        throw new Error('该字幕轨已不可用，请重新选择。');
      }
      const next = tracks[index] || null;
      if (next === selected) return index;
      // Disabled tracks expose no cues until activated. A declared <track> may still need to load.
      const disabled = next?.mode === 'disabled';
      if (disabled) {
        next.mode = 'hidden';
        if (!next.cues?.length && !Array.from(video.querySelectorAll('track')).some(
          el => el.track === next && el.readyState < 2)) {
          next.mode = 'disabled';
          throw new Error('这条字幕轨暂时没有可读取的字幕。');
        }
      }
      restoreTrack();
      if (disabled) priorModes.set(next, 'disabled');
      selected = next;
      if (selected) file = null;
      reset();
      clearHistory();
      source = '';
      canOffset = false;
      lastDom = 0;
      dim([]);
      layer.hide();
      tick();
      return index;
    }

    function readDom() {
      if (!player) return { nodes: [], lines: [] };
      let nodes = [...player.querySelectorAll(CAPTIONS)];
      if (!nodes.length) nodes = [...player.querySelectorAll(LEAVES)];
      nodes = nodes.filter(n => n.getClientRects().length && getComputedStyle(n).visibility === 'visible' &&
        (hidden.has(n) || getComputedStyle(n).opacity !== '0') && !nodes.some(p => p !== n && p.contains(n)));
      const rows = nodes.flatMap(node => {
        const visual = [...node.querySelectorAll('.caption-visual-line')];
        return visual.length ? visual.filter(row => row.getClientRects().length).map(row => row.innerText) :
          (node.innerText || '').split('\n');
      });
      const unique = [...new Set(rows.map(normalize).filter(Boolean))].slice(-5);
      const foreign = unique.filter(value => !sameLanguage(value, target, ''));
      const local = unique.filter(value => sameLanguage(value, target, '') && /\p{L}/u.test(value));
      // Recognize a pre-existing bilingual pair only across clearly distinct
      // scripts. Never mistake a purely numeric continuation for a translation.
      const paired = foreign.length && local.length && /^(zh|ja|ko)/.test(target) &&
        foreign.some(value => /\p{Script=Latin}/u.test(value)) && local.every(value => !/^[[(【]/.test(value));
      const sentence = oneLine(paired ? foreign : unique);
      return { nodes, lines:sentence?[sentence]:[], paired:paired?oneLine(local):'' };
    }

    function switchVideo(next) {
      if (next !== video || mediaChanged()) {
        playbackStarted = false;
        explicitlyRequested = false;
      }
      if (video !== next) {
        video?.textTracks.removeEventListener('change', schedule);
        next?.textTracks.addEventListener('change', schedule);
      }
      restoreTrack();
      watchLines([]);
      guardNative(null);
      dim([]);
      layer.hide();
      reset();
      clearHistory();
      video = next;
      media = video?.srcObject || video?.currentSrc || '';
      player = video && playerFor(video);
      file = null;
      selected = null;
      canOffset = false;
      lastDom = 0;
      source = '';
    }

    function tick() {
      clearTimeout(settleTimer);clearTimeout(boundaryTimer);
      if (!enabled) return;
      const now = Date.now();
      if (document.hidden) { stable.clear(); layer.hide(); return; }
      if (now >= nextScan || (video && (!video.isConnected || mediaChanged()))) {
        nextScan = now + 1000;
        const next = file && video?.isConnected ? video : bestVideo() || (video?.isConnected ? video : null);
        if (next !== video || mediaChanged()) switchVideo(next);
        if (video) { media ||= video.srcObject || video.currentSrc; player = playerFor(video); }
      }
      if (!video) { notify(); return; }
      if (selected && !availableTracks().includes(selected)) {
        selectTrack(-1);
        api.error(new Error('所选字幕轨已移除或加载失败，已恢复自动识别。'));
        return;
      }
      const rect = video.getBoundingClientRect();
      if (video.seeking || !videoVisible(video) || area(rect) < rect.width * rect.height * .16 || !rect.width || !rect.height) {
        stable.clear(); layer.hide(); notify(); return;
      }
      guardNative(player);
      const { nodes, lines, paired } = readDom();
      dim(nodes);
      let current = [], indexed = null;
      const time = video.currentTime;
      primeTrack();
      const custom = !!(file || selected || (fullTrack && availableTracks().some(t => t.cues?.length)));
      watchLines(!custom || file?.external ? nodes : []);
      if (!custom && (lines.length || (nodes.length && now - lastDom < 5000))) {
        if (sheet) reset();
        canOffset = false;
        source = player.matches('.html5-video-player') ? 'YouTube CC' :
          player.matches('.bpx-player-container,.bilibili-player-video-wrap') ? '哔哩哔哩' : '播放器字幕';
        if (lines.length) lastDom = now;
        for (const t of availableTracks()) if (t.mode === 'showing') hideNative(t);
        current = lines;
        if (paired) {
          indexed = [paired];
          const item = remember(lines[0],time,time+.25,true);
          if(item)item.translation=paired;
        } else observeLines(lines, now, time);
      } else {
        if (!file?.external) stable.clear();
        chooseTrack();
        const cues = file ? file.cues : track?.cues;
        canOffset = !!cues?.length;
        if (cues?.length) {
          const language = file ? '' : track.language;
          source = file ? (file.external || '本地字幕') : '视频字幕轨' + (language ? ' · ' + language : '');
          // Avoid floating-point underflow on a seek to the exact starting millisecond.
          const nearby = nearTime(cues, Math.round((time - options.offset) * 1e6) / 1e6);
          if(file?.external && lines[0] && !options.offset)matchSpokenCue(nearby,cues,time,lines[0]);
          atBoundary(cues, nearby, time - options.offset);
          const plan = indexTrack(file || track, cues, language);
          // Fragmentary web transcripts often cover only the visible list.
          // Continue live CC outside that range instead of losing the speaker.
          const liveGap = file?.external && !nearby.active.length && lines.length && !options.offset;
          if (liveGap) {
            source += ' · 实时补译';
            current = lines;
            if (paired) indexed = [paired]; else observeLines(lines, now, time);
            if (fullTrack && plan.rows.length && batches < 1 &&
                (paired || cache.has(lines[0]) || sameLanguage(lines[0],target,''))) prefetch(plan,nearby);
          } else {
            stable.clear();
            for (const cue of nearby.active) {
              const row = remember(cue.original, cue.start, cue.end);
              const entry = plan.byIndex.get(cue.index);
              if (row && entry?.translation) row.translation = entry.translation;
            }
            current = nearby.active.map(cue => cue.original);
            if (fullTrack && plan.rows.length) {
              indexed = nearby.active.map(cue => plan.byIndex.get(cue.index)?.translation || '');
              source += plan.ready === plan.rows.length ? ' · 全轨完成' :
                blocked ? ' · 预译暂停' : permittedToPrefetch() ? ' · 全轨预译' : ' · 等待播放';
              prefetch(plan, nearby);
            } else {
              indexed = nearby.active.map(cue => plan.byIndex.get(cue.index)?.translation || cache.get(cue.original) || '');
              const needs = current.filter((text, i) => !plan.byIndex.get(nearby.active[i].index)?.translation);
              const ahead = nearby.ahead.filter((text, i) => !plan.byIndex.get(nearby.nextIndex + i)?.translation);
              translateNearby(needs, { ...nearby, ahead }, language);
            }
          }
        } else {
          if (sheet) reset();
          if (now - lastDom > 5000) source = '';
        }
      }

      // Commit one complete cue per paint. A late answer may fill the history
      // cache, but only the current media time and CC snapshot can reach here.
      // Never expose one half of a pending pair or stall media playback.
      const rendered = indexed || current.map(text => cache.get(text) || (sameLanguage(text,target,'') ? text : ''));
      const complete = rendered.length && rendered.every(Boolean);
      const combined = complete ? oneLine(rendered) : '';
      const raw = oneLine(current);
      if (!combined || !raw) layer.hide();
      else layer.show(video, rect, mode === 'bilingual' && raw !== combined ? raw : '', combined, options);
      notify();
    }

    function schedule() {
      if (!frame && enabled) frame = requestAnimationFrame(() => { frame = 0; tick(); });
    }
    function onMedia(event) {
      if (event.target !== video) return;
      if (event.type === 'seeking') { layer.hide(); waiting.clear(); stable.clear(); }
      if (event.type !== 'timeupdate' || canOffset) schedule();
    }
    function rescan() { nextScan = 0; schedule(); }
    function start() {
      if (enabled) { if (blocked) refresh(); return; }
      enabled = true;
      fullTrack = api.settings().fullTrack === true;
      window.addEventListener('scroll', schedule, true);
      window.addEventListener('resize', rescan);
      document.addEventListener('visibilitychange', rescan);
      document.addEventListener('fullscreenchange', rescan);
      for (const type of ['seeked','seeking','ratechange','playing','loadedmetadata','timeupdate'])
        document.addEventListener(type, onMedia, true);
      timer = setInterval(tick, 140);
      refresh();
    }
    function stop() {
      enabled = false;
      explicitlyRequested = false;
      playbackStarted = false;
      clearInterval(timer);
      cancelAnimationFrame(frame);
      frame = 0;
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', rescan);
      document.removeEventListener('visibilitychange', rescan);
      document.removeEventListener('fullscreenchange', rescan);
      for (const type of ['seeked','seeking','ratechange','playing','loadedmetadata','timeupdate'])
        document.removeEventListener(type, onMedia, true);
      switchVideo(null);
      notify();
    }
    function refresh() {
      const oldTarget = target;
      const prefs = api.settings();
      ({ mode, target } = prefs);
      options = videoOptions(prefs.video, options);
      if (oldTarget !== target) for (const row of records) row.translation = '';
      // Retrying after a failed batch should preserve successful translations and other pending batches.
      if (oldTarget === target && blocked) {
        blocked = false;
        lastRequest = 0;
        if (sheet) sheet.priority = -1;
      } else reset();
      nextScan = 0;
      tick();
    }
    function loadFile(text, name) {
      const cues = parseFile(text);
      return attach({ name: String(name || '本地字幕').slice(0, 160), cues });
    }
    function attachTimeline(rows, sourceLabel) {
      if (!Array.isArray(rows)) throw new Error('时间轴格式不正确。');
      const cues = [];
      for (const row of rows) {
        if (!row || !Number.isFinite(row.start) || !Number.isFinite(row.end) ||
          row.start < 0 || row.end <= row.start || typeof row.original !== 'string') continue;
        const original = normalize(row.original);
        if (original) cues.push({ startTime: row.start, endTime: row.end, original });
      }
      if (!cues.length) throw new Error('没有找到可读取的字幕时间轴。');
      cues.sort((a, b) => a.startTime - b.startTime);
      const external = normalize(sourceLabel).slice(0, 80) || '外接字幕轨';
      if (file?.external === external && video?.isConnected && !mediaChanged() && (bestVideo() || video) === video) {
        file.cues = cues;
        tick();
        return cues.length;
      }
      return attach({ external, cues });
    }
    function attach(sourceTrack) {
      const chosen = bestVideo();
      if (!chosen) throw new Error('请先让要配字幕的视频出现在当前页面中。');
      switchVideo(chosen);
      file = sourceTrack;
      if (!enabled) start(); else refresh();
      return file.cues.length;
    }
    function clearTimeline() { if (file?.external) clearFile(); }
    function clearFile() {
      if (!file) return;
      restoreTrack();
      file = null;
      source = '';
      canOffset = false;
      reset();
      clearHistory();
      dim([]);
      refresh();
    }
    function setFullTrack(value) {
      explicitlyRequested = value === true;
      if (explicitlyRequested !== fullTrack) {
        cancelQueue();
        fullTrack = explicitlyRequested;
        if (sheet) sheet.priority = -1;
      }
      tick();
      return fullTrack;
    }
    function setMode(value) { mode = value; tick(); }
    function setVideo(value) { options = videoOptions(value, options); tick(); }
    return { start, stop, refresh, setMode, setVideo, selectTrack, setFullTrack, status, loadFile, clearFile,
      history, timeline, attachTimeline, clearTimeline, seek };
  };
})();
