(() => {
  'use strict';

  // A paragraph owns its inline formatting, but never the text of a nested block.
  const BLOCK = [
    'body', 'main', 'article', 'aside', 'section', 'header', 'footer', 'nav', 'div',
    'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'address', 'figure',
    'figcaption', 'summary', 'details', 'li', 'dt', 'dd', 'td', 'th', 'caption',
    '[role=heading]', '[role=paragraph]', '[role=listitem]', '[role=main]', '[role=article]'
  ].join(',');
  const MAIN = [
    'article', 'main', '[role=article]', '[role=main]', '[itemprop=articleBody]',
    '.article-body', '.article-content', '.post-content', '.entry-content', '.markdown-body'
  ].join(',');
  const CHROME = [
    'nav', 'aside', 'footer', '[role=navigation]', '[role=complementary]', '[role=contentinfo]',
    '[role=banner]', '[role=toolbar]', '[role=dialog]', '[role=search]', '[role=tablist]',
    '#sidebar', '.sidebar', '.side-bar', '.toc', '.breadcrumb', '.breadcrumbs',
    '.navbar', '.site-header', '.site-footer', '.related-posts', '.share-buttons',
    '.ad', '.ads', '.advertisement', '.ad-container', '.ad-banner', '.sponsored',
    '[data-ad]', '[data-ad-slot]', '[aria-label="advertisement" i]', '[aria-label="广告"]'
  ].join(',');
  const SKIP = [
    '[data-ds-ignore]', '[hidden]', '[inert]', '[aria-hidden=true i]', '[translate=no i]',
    '.notranslate', '[data-private]', '[data-sensitive]', '[data-1p-ignore]', '[data-lpignore]',
    '[contenteditable]:not([contenteditable=false i])', '[role=textbox]', '[role=searchbox]',
    '[role=combobox]', '[role=slider]', '[role=spinbutton]', '[role=button]', '[role=menu]',
    'form', 'input', 'textarea', 'select', 'option', 'button', 'label', 'output',
    '[role=form]', '[aria-private=true]', '[autocomplete="one-time-code"]',
    'script', 'style', 'template', 'noscript', 'iframe', 'object', 'canvas', 'svg', 'math',
    'code', 'pre', 'kbd', 'samp', 'var', 'rt', 'rp', 'audio', 'video', 'track',
    'transcript-segment-view-model', 'yt-transcript-segment-view-model', 'ytd-transcript-segment-renderer',
    '[data-transcript]', '.video-transcript', '.transcript-panel', '.transcript-segment', '.transcript-line',
    '#movie_player', '.ytp-caption-window-container', '.ytp-caption-segment',
    '.html5-video-player', '.video-js', '.vjs-text-track-display', '.player-timedtext',
    '.bpx-player-container', '.bpx-player-subtitle-wrap', '.bpx-player-subtitle-item',
    '.bili-subtitle-x-subtitle-panel', '.bilibili-player-video-subtitle',
    '.plyr__captions', '.jw-captions', '.jw-text-track-display', '.dplayer-subtitle',
    '.art-subtitle', '.shaka-text-container', '.xgplayer-subtitles', '.xgplayer-texttrack',
    '[class*="subtitle" i][aria-live]'
  ].join(',');
  const WATCH = {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['hidden', 'aria-hidden', 'inert', 'contenteditable', 'translate', 'data-private',
      'data-sensitive', 'data-ds-ignore', 'data-lpignore', 'data-1p-ignore', 'aria-private', 'role']
  };

  function readerSettings(value = {}) {
    const scale = Number(value?.scale);
    return {
      scope: value?.scope === 'article' ? 'article' : 'all',
      style: ['tint', 'plain'].includes(value?.style) ? value.style : 'line',
      scale: Number.isFinite(scale) ? Math.max(.8, Math.min(1.4, scale)) : 1
    };
  }

  function readerCSS({ style, scale }) {
    const accent = style === 'line'
      ? 'border-inline-start:2px solid #21ac94 !important; padding-inline-start:.72em !important;'
      : style === 'tint'
        ? 'border-radius:.42em; padding:.38em .62em !important;' +
          'background:color-mix(in srgb, currentColor 5%, rgb(32 164 133 / .09)) !important;'
        : '';
    return `
      span.dsrd-copy[data-ds-ignore] {
        display:block !important; white-space:normal !important; overflow-wrap:anywhere;
        font:inherit; font-size:${scale}em !important; line-height:1.6; text-transform:none;
        color:inherit !important; background:transparent !important; border:0 !important;
        letter-spacing:normal; text-indent:0; margin-block:.32em .56em; padding:0 !important;
        ${accent}
      }
      span.dsrd-copy.dsrd-solo[data-ds-ignore] {
        display:inline !important; font:inherit; padding:0 !important; border:0 !important;
        background:transparent !important; margin:0;
      }
      span.dsrd-peek[data-ds-ignore] { cursor:pointer }
    `;
  }

  // closest() stops at shadow roots. Never lose a privacy flag or a document
  // landmark just because an ordinary paragraph belongs to an open component.
  function closestAcross(el, selector) {
    while (el) {
      const found = el.closest(selector);
      if (found) return found;
      el = el.getRootNode().host;
    }
    return null;
  }

  function excluded(el) {
    if (closestAcross(el, SKIP)) return true;
    // A slotted child can be outside the form that visually contains it.
    for (let cursor = el; cursor; cursor = cursor.parentElement) {
      if (cursor.assignedSlot && closestAcross(cursor.assignedSlot, SKIP)) return true;
    }
    return false;
  }

  function outsideArticle(el) {
    if (closestAcross(el, CHROME)) return true;
    const header = closestAcross(el, 'header');
    return !!header && !closestAcross(header, MAIN);
  }
  const LATIN = {
    en: /\b(the|is|are|an|and|that|of|this|from|for|to|with|you|your|will|can|our|we|how|when|what|have|was)\b/gi,
    fr: /\b(la|le|les|des|un|une|est|et|vous|avec|pour|dans|cette|nous|qui|sur|que|aux|pas)\b/gi,
    de: /\b(der|die|das|ist|sind|ein|eine|und|zu|von|mit|sie|sich|wir|auf|auch|den|dem|nicht)\b/gi,
    es: /\b(el|los|las|una|es|son|para|con|por|del|como|este|esta|pero|se|sus|su|que|en)\b/gi
  };

  function eligible(text, target, lang) {
    const letters = (text.match(/\p{L}/gu) || []).length;
    if (letters < 2 || /^(?:https?:\/\/|www\.)\S+$/i.test(text)) return false;
    if (/(?:\b(?:sk-|ghp_|AIza|AKIA|Bearer\s+)[\w.-]{12,}|-----BEGIN .*PRIVATE KEY|\S+@\S+\.\w+|(?:\d[ -]?){15,19}\b)/i.test(text)) return false;
    const han = (text.match(/\p{Script=Han}/gu) || []).length;
    const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
    const korean = /\p{Script=Hangul}/u.test(text);
    const code = lang.toLowerCase().split('-')[0];
    if (target.startsWith('zh')) {
      if (kana || korean) return true;
      if (target === 'zh-CN' && /^zh-(?:hant|tw|hk|mo)/i.test(lang)) return true;
      if (target === 'zh-TW' && /^zh-(?:hans|cn|sg)/i.test(lang)) return true;
      if (target === 'zh-CN' && /[這個們麼還說對會來開為經時過裡與學請讓點從]/.test(text)) return true;
      if (target === 'zh-TW' && /[这个们么还说对会来开为经时过里与学请让点从]/.test(text)) return true;
      return han / letters < 0.18;
    }
    if (target === 'ja') return !(kana || (code === 'ja' && han));
    if (target === 'ko') return !korean;
    if (han || kana || korean || !LATIN[target] || /[^\p{Script=Latin}]/u.test(text.replace(/[^\p{L}]/gu, ''))) return true;
    const scores = Object.entries(LATIN).map(([key, re]) => [key, (text.match(re) || []).length]);
    scores.sort((a, b) => b[1] - a[1]);
    if (scores[0][1] > scores[1][1]) return scores[0][0] !== target;
    return code !== target;
  }

  function chunks(text) {
    const result = [];
    while (text.length > 1200) {
      const head = text.slice(0, 1200);
      const ends = [...head.matchAll(/[。！？]|[.!?;]\s/g)];
      let end = ends.at(-1)?.index ?? -1;
      if (end < 550) end = head.lastIndexOf(' ');
      if (end < 550) end = /[\uD800-\uDBFF]$/.test(head) ? 1198 : 1199;
      result.push(text.slice(0, end + 1).trim());
      text = text.slice(end + 1).trimStart();
    }
    result.push(text);
    return result;
  }

  function readable(el) {
    return document.designMode !== 'on' && el.isConnected && !el.isContentEditable && !excluded(el) &&
      (el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) ||
        getComputedStyle(el).display === 'contents');
  }

  // Both the page and the Alt-hover translator use the same privacy filters
  // and paragraph boundaries. This object lives only in Chrome's isolated world.
  function paragraphs(root, target, articleOnly = false) {
    const groups = [];
    let nodes = [];
    function flush() {
      if (!nodes.length) return;
      const parts = nodes;
      nodes = [];
      const text = parts.map(part => part.value).join('').replace(/\s+/g, ' ').trim();
      if (!text) return;
      const start = parts.find(part => part.value.trim())?.node.parentElement;
      if (!start || !eligible(text, target, closestAcross(start, '[lang]')?.lang || '')) return;
      const anchor = start.closest('a');
      const link = anchor && root.contains(anchor) &&
        parts.every(p => !p.value.trim() || anchor.contains(p.node)) ? anchor : null;
      groups.push({ text, link, nodes: link ? parts.filter(p => link.contains(p.node)) : parts });
    }
    function visit(el) {
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          if (child.data) nodes.push({ node: child, value: child.data, hidden: false });
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          if (child.matches(BLOCK) || child.matches('br,hr') ||
              (articleOnly && child.matches(CHROME)) || !readable(child)) flush();
          else visit(child);
        }
      }
    }
    visit(root);
    flush();
    return groups;
  }
  globalThis.__yiduText = Object.freeze({ BLOCK, readable, paragraphs });

  // Never replace an existing element with HTML. Keep the site's links, listeners
  // and text node identities. In translation-only mode remember the exact text,
  // including whitespace, and relinquish it if the site subsequently edits it.
  function showOriginal(item, show) {
    for (const part of item.nodes) {
      if (show && part.hidden) {
        if (part.node.data === '') part.node.data = part.value;
        part.hidden = false;
      } else if (!show && !part.hidden && part.node.data === part.value) {
        part.node.data = '';
        part.hidden = true;
      }
    }
  }

  globalThis.createPageTranslator = function createPageTranslator(api) {
    let enabled = false, mode, target, epoch = 0, busy = false, paused = false;
    let io, observer, sheet, scanTimer, requestTimer, reader, hasMain = false;
    const roots = new Set();
    const blocks = new Map();
    const dirty = new Set();
    const queue = new Set();
    // Keep completed text only for this activation. This also avoids rebilling
    // when a virtual list reuses its nodes or when switching back to "all".
    const completed = new Map();

    function included(el) {
      return reader.scope === 'all' ||
        (!outsideArticle(el) && (!hasMain || !!closestAcross(el, MAIN)));
    }

    // On pages with no meaningful landmark, keep normal paragraphs but still
    // leave out navigation, ads, toolbars and footers. An empty SPA shell is
    // not a reason to hide the rest of the document.
    function findMain() {
      for (const root of roots) {
        const candidates = [...root.querySelectorAll(MAIN)];
        if (root.host && closestAcross(root.host, MAIN)) candidates.push(root);
        for (const main of candidates) {
          const container = main === root ? root.host : main;
          if (!readable(container) || outsideArticle(container)) continue;
          const walker = document.createTreeWalker(main, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
              if (node.nodeType === Node.TEXT_NODE) {
                return node.parentElement && /\p{L}{2}/u.test(node.data) && readable(node.parentElement)
                  ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
              }
              if (node.matches('.dsrd-copy[data-ds-ignore]')) return NodeFilter.FILTER_ACCEPT;
              return node.matches(SKIP) || node.matches(CHROME)
                ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
            }
          });
          if (walker.nextNode()) return true;
        }
      }
      return false;
    }

    function reconcileScope(force = false) {
      const next = reader.scope === 'article' && findMain();
      if (!force && next === hasMain) return;
      hasMain = next;
      for (const state of blocks.values()) {
        if (!included(state.el)) {
          clear(state);
          dirty.delete(state);
        } else {
          // Inline promotions can share the same <p> as the article.
          if (force && state.items.length &&
              [...state.el.querySelectorAll(CHROME)].some(node => node.closest(BLOCK) === state.el)) {
            clear(state);
          }
          if (state.near && !state.scanned) dirty.add(state);
        }
      }
    }

    function history() {
      if (!enabled) return [];
      const rows = [];
      for (const state of blocks.values()) {
        if (!state.items.length || !included(state.el) || !readable(state.el)) continue;
        for (const item of state.items) {
          if (!item.copy?.isConnected || !state.el.contains(item.copy)) continue;
          if (!item.nodes.every(p => state.el.contains(p.node) &&
              p.node.data === (p.hidden ? '' : p.value) && !excluded(p.node.parentElement))) continue;
          // compareDocumentPosition is undefined between separate shadow trees.
          // Compare the host paths at their nearest common document instead.
          const path = [item.copy];
          while (path[0].getRootNode().host) path.unshift(path[0].getRootNode().host);
          rows.push({ path, original: item.original, translation: item.translation });
        }
      }
      rows.sort((a, b) => {
        let i = 0;
        while (i < a.path.length && a.path[i] === b.path[i]) i++;
        if (!a.path[i] || !b.path[i]) return a.path.length - b.path.length;
        return a.path[i].compareDocumentPosition(b.path[i]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
      return rows.slice(0, 2000).map(({ original, translation }) => ({ original, translation }));
    }

    function status() {
      let done = 0, total = 0;
      for (const state of blocks.values()) {
        total += state.items.length;
        for (const item of state.items) if (item.copy) done++;
      }
      return { enabled, done, total, pending: total - done };
    }

    function applyMode(item, reveal = false) {
      const solo = mode === 'translation' && !reveal;
      showOriginal(item, !solo);
      item.copy.classList.toggle('dsrd-solo', solo);
      item.copy.classList.toggle('dsrd-peek', mode === 'translation' && !item.link);
      item.copy.title = mode === 'translation' && !item.link
        ? (solo ? '点击查看原文与链接' : '点击收起原文') : '';
    }

    function render(item) {
      const copy = document.createElement('span');
      copy.setAttribute('data-ds-ignore', '');
      copy.className = 'dsrd-copy';
      copy.lang = target;
      copy.dir = 'auto';
      item.translation = item.results.join(/^(zh|ja)/.test(target) ? '' : ' ');
      copy.textContent = item.translation;
      const parent = item.link || item.state.el;
      let last = item.nodes.at(-1).node;
      while (last.parentNode && last.parentNode !== parent) last = last.parentNode;
      if (last.parentNode !== parent) return;
      item.copy = copy;
      last.after(copy);
      if (item.original.length <= 6000) {
        completed.delete(item.original);
        completed.set(item.original, item.translation);
        if (completed.size > 2000) completed.delete(completed.keys().next().value);
      }
      if (!item.link) {
        copy.addEventListener('click', event => {
          if (mode !== 'translation' || !getSelection()?.isCollapsed) return;
          event.stopPropagation();
          edit(() => applyMode(item, copy.classList.contains('dsrd-solo')));
        });
      }
      applyMode(item);
    }

    function clear(state) {
      for (const item of state.items) {
        queue.delete(item);
        showOriginal(item, true);
        item.copy?.remove();
      }
      state.items = [];
      state.scanned = false;
    }

    // Suppress only synchronous mutations made by this module. Flush site edits
    // already queued for delivery so that a mode change never loses a page edit.
    function edit(fn) {
      const changes = observer?.takeRecords();
      if (changes?.length) onMutations(changes);
      try { fn(); } finally { observer?.takeRecords(); }
    }

    function collect(state) {
      for (const { text, link, nodes } of paragraphs(state.el, target, reader.scope === 'article')) {
        const item = { state, link, nodes, original: text, chunks: chunks(text), results: [], copy: null };
        state.items.push(item);
        if (completed.has(text)) {
          item.results.push(completed.get(text));
          render(item);
        } else queue.add(item);
      }
      state.scanned = true;
    }

    function scheduleRequest() {
      if (enabled && !requestTimer && !busy && !paused && queue.size) {
        requestTimer = setTimeout(pump, 65);
      }
    }

    function live(item) {
      const state = item.state;
      return !dirty.has(state) && state.items.includes(item) && included(state.el) && readable(state.el) &&
        item.nodes.every(({ node, value }) => state.el.contains(node) && node.data === value &&
          readable(node.parentElement));
    }

    async function pump() {
      requestTimer = null;
      if (busy || !enabled || paused) return;
      const run = epoch;
      const ordered = [];
      for (const item of queue) {
        if (!item.state.near || dirty.has(item.state)) continue;
        const bounds = item.state.el.getBoundingClientRect();
        ordered.push({ item, distance: Math.max(0, -bounds.bottom, bounds.top - innerHeight) });
      }
      ordered.sort((a, b) => a.distance - b.distance);
      const reused = ordered.filter(({ item }) => completed.has(item.original));
      if (reused.length) {
        edit(() => {
          for (const { item } of reused) {
            if (!live(item)) continue;
            item.results = [completed.get(item.original)];
            queue.delete(item);
            render(item);
          }
        });
        api.changed();
      }
      const batch = [];
      let size = 0;
      outer: for (const { item } of ordered) {
        if (item.copy || !live(item)) continue;
        for (let index = item.results.length; index < item.chunks.length; index++) {
          const text = item.chunks[index];
          if (batch.length === 8 || size + text.length > 2800) break outer;
          batch.push({ item, text });
          size += text.length;
        }
      }
      if (!batch.length) return;
      busy = true;
      try {
        const texts = [...new Set(batch.map(entry => entry.text))];
        const results = await api.translate(texts, 'page');
        if (epoch !== run) return;
        if (!Array.isArray(results) || results.length !== texts.length ||
            texts.some((_, i) => typeof results[i] !== 'string' || !results[i].trim())) {
          throw new Error('网页译文不完整，请重试。');
        }
        edit(() => {
          batch.forEach(({ item, text }) => {
            if (!live(item)) return;
            item.results.push(results[texts.indexOf(text)].trim());
            if (item.results.length === item.chunks.length) {
              queue.delete(item);
              render(item);
            }
          });
        });
        api.changed();
      } catch (error) {
        if (epoch !== run) return;
        paused = true;
        api.error(error);
      } finally {
        if (epoch === run) {
          busy = false;
          scheduleRequest();
        }
      }
    }

    function scanSoon() {
      if (scanTimer || !enabled) return;
      scanTimer = setTimeout(() => {
        scanTimer = null;
        edit(() => {
          const now = performance.now();
          reconcileScope();
          for (const state of dirty) {
            clear(state);
            if (!state.el.isConnected || excluded(state.el)) {
              blocks.delete(state.el);
              io.unobserve(state.el);
            } else if (state.near && included(state.el) && readable(state.el)) {
              // Wait for streaming or animated text to settle before billing
              // for another version. Unrelated paragraphs can still run.
              if (state.quietAt > now) continue;
              collect(state);
            }
            dirty.delete(state);
          }
        });
        api.changed();
        if (dirty.size) scanSoon();
        scheduleRequest();
      }, 110);
    }

    function register(el) {
      if (!el || blocks.has(el) || !el.isConnected || excluded(el)) return;
      const state = { el, near: false, items: [], scanned: false, quietAt: 0 };
      blocks.set(el, state);
      io.observe(el);
    }

    function watch(root) {
      if (roots.has(root)) return;
      roots.add(root);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      observer.observe(root, WATCH);
    }

    function detach(root) {
      roots.delete(root);
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter(candidate => candidate !== sheet);
    }

    function pruneShadows() {
      let removed = false;
      for (const root of roots) {
        if (root === document || (root.host.isConnected && !excluded(root.host))) continue;
        detach(root);
        removed = true;
      }
      if (!removed) return;
      // MutationObserver has no unobserve(root). Do not keep obsolete SPA
      // components alive, and never retain roots that have become private.
      observer.disconnect();
      for (const root of roots) observer.observe(root, WATCH);
      for (const state of blocks.values()) {
        if (!roots.has(state.el.getRootNode())) dirty.add(state);
      }
    }

    function discover(root) {
      if (!root?.isConnected) return;
      if (root.nodeType === Node.ELEMENT_NODE) {
        if (excluded(root)) return;
        if (root.matches(BLOCK)) register(root);
        if (root.shadowRoot) discover(root.shadowRoot);
      } else {
        if (!root.host || excluded(root.host)) return;
        watch(root);
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
        acceptNode(el) {
          if (el.matches(SKIP)) return NodeFilter.FILTER_REJECT;
          return el.shadowRoot || el.matches(BLOCK) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
      });
      while (walker.nextNode()) {
        const el = walker.currentNode;
        if (el.matches(BLOCK)) register(el);
        if (el.shadowRoot) discover(el.shadowRoot);
      }
    }

    function onMutations(changes) {
      if (!enabled) return;
      let checkRoots = false, relevant = false;
      for (const change of changes) {
        const shadow = change.target.nodeType === Node.DOCUMENT_FRAGMENT_NODE;
        const el = shadow ? change.target.host :
          change.target.nodeType === Node.TEXT_NODE ? change.target.parentElement : change.target;
        if (!el || el.nodeType !== Node.ELEMENT_NODE) continue;
        if (change.removedNodes.length || change.type === 'attributes') checkRoots = true;
        if (change.type !== 'attributes' && excluded(el)) continue;
        relevant = true;
        const owner = !shadow && blocks.get(el.closest(BLOCK));
        if (owner) {
          if (change.type === 'characterData') {
            // A site may deliberately clear a node while its original is hidden.
            for (const item of owner.items) {
              for (const part of item.nodes) if (part.node === change.target) part.hidden = false;
            }
          }
          owner.quietAt = performance.now() + 320;
          dirty.add(owner);
        }
        if (change.type === 'attributes') {
          discover(el);
          for (const sub of el.querySelectorAll(BLOCK)) {
            if (blocks.has(sub)) dirty.add(blocks.get(sub));
          }
        }
        for (const node of change.removedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (blocks.has(node)) dirty.add(blocks.get(node));
          for (const sub of node.querySelectorAll(BLOCK)) {
            if (blocks.has(sub)) dirty.add(blocks.get(sub));
          }
        }
        for (const node of change.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) discover(node);
        }
      }
      if (checkRoots && roots.size > 1) pruneShadows();
      if (dirty.size || (relevant && reader.scope === 'article')) scanSoon();
    }

    function start() {
      if (enabled || !document.body) return;
      enabled = true;
      mode = api.settings().mode;
      target = api.settings().target || 'zh-CN';
      reader = readerSettings(api.settings().reader);
      sheet = new CSSStyleSheet();
      sheet.replaceSync(readerCSS(reader));
      const run = ++epoch;
      io = new IntersectionObserver(entries => {
        if (run !== epoch) return;
        for (const entry of entries) {
          const state = blocks.get(entry.target);
          if (!state) continue;
          state.near = entry.isIntersecting;
          if (state.near && !state.scanned) dirty.add(state);
        }
        if (dirty.size) scanSoon();
        else scheduleRequest();
      }, { rootMargin: '600px 0px' });
      observer = new MutationObserver(onMutations);
      watch(document);
      discover(document.body);
      reconcileScope(true);
      api.changed();
    }

    function stop() {
      if (!enabled) return;
      enabled = false;
      ++epoch;
      io.disconnect();
      observer.disconnect();
      clearTimeout(scanTimer);
      clearTimeout(requestTimer);
      requestTimer = scanTimer = null;
      busy = paused = false;
      for (const state of blocks.values()) clear(state);
      blocks.clear();
      dirty.clear();
      queue.clear();
      completed.clear();
      for (const root of roots) detach(root);
      sheet = null;
      hasMain = false;
      api.changed();
    }

    function setMode(next) {
      mode = next;
      if (!enabled) return;
      edit(() => {
        for (const state of blocks.values()) {
          for (const item of state.items) if (item.copy) applyMode(item);
        }
      });
      api.changed();
    }

    function setReader(config) {
      if (!enabled) return;
      const previous = reader;
      reader = readerSettings({ ...reader, ...config });
      if (previous.style !== reader.style || previous.scale !== reader.scale) {
        sheet.replaceSync(readerCSS(reader));
      }
      if (previous.scope !== reader.scope) {
        edit(() => reconcileScope(true));
        if (dirty.size) scanSoon();
        scheduleRequest();
      }
      api.changed();
    }

    return { start, stop, setMode, setReader, status, history, refresh() { if (enabled) { stop(); start(); } } };
  };
})();
