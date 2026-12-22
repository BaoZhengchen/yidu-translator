(() => {
  'use strict';
  const { BLOCK, readable, paragraphs } = globalThis.__yiduText;

  // Match the line under the pointer, even when a single block contains
  // several paragraphs separated by <br>. Never send an entire container.
  function pick({ x, y }, target) {
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot && readable(hit)) {
      const inside = hit.shadowRoot.elementFromPoint(x, y);
      if (!inside || inside === hit) break;
      hit = inside;
    }
    if (!hit || !readable(hit)) return;
    const root = hit.closest(BLOCK);
    if (!root || !readable(root)) return;
    for (const copy of root.querySelectorAll('.dsrd-copy[data-ds-ignore]')) {
      if (copy.closest(BLOCK) === root) return;
    }
    const range = document.createRange();
    for (const { text, nodes } of paragraphs(root, target)) {
      const first = nodes.find(part => part.value.trim()).node;
      for (const { node, value } of nodes) {
        if (!value.trim()) continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (y < rect.top - 3 || y > rect.bottom + 3) continue;
          if (root.matches('body,main,article,section') && (x < rect.left - 8 || x > rect.right + 8)) continue;
          return { first, root, text, target, top: rect.top, bottom: rect.bottom, x };
        }
      }
    }
  }

  function same(a, b) {
    return a && b && a.first === b.first && a.target === b.target && a.text === b.text;
  }

  // Check the actual article background, which may differ from the OS theme.
  function darkSurface(el) {
    for (let parent = el; parent; parent = parent.parentElement || parent.getRootNode().host) {
      const bg = getComputedStyle(parent).backgroundColor;
      if (!bg.startsWith('rgb')) continue;
      const [r, g, b, alpha = 1] = bg.match(/[\d.]+/g).map(Number);
      if (alpha >= .7) return r * .213 + g * .715 + b * .072 < 130;
    }
    return getComputedStyle(el).colorScheme === 'dark';
  }

  function popup(item, dismiss) {
    const host = document.createElement('div');
    host.setAttribute('data-ds-ignore', 'hover');
    host.setAttribute('translate', 'no');
    host.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important;display:block!important;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      section{box-sizing:border-box;width:min(380px,calc(100vw - 24px));padding:13px 16px 16px;
        background:#fcfcf9;border:1px solid #c8d9d4;border-radius:16px;
        box-shadow:0 10px 38px #102f3433;color:#142f2e;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif}
      header{display:flex;align-items:center;gap:6px;color:#106d5a;font-size:13px;margin-bottom:6px}
      strong{flex:1}button{font:inherit;color:#47615b;border:0;background:transparent;
        cursor:pointer;padding:4px 6px;border-radius:7px}
      button:hover,button:focus-visible{background:#e2f2eb}
      article{max-height:min(37vh,310px);overflow:auto;overscroll-behavior:contain;
        white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
    `;
    const dark = `
      section{color-scheme:dark;background:#192924;color:#e9f3ef;
        border-color:#425c54;box-shadow:0 10px 38px #0006}
      header{color:#84dfc1}
      button{color:#bad2c9}
      button:hover,button:focus-visible{background:#2c4740}
    `;
    style.textContent += darkSurface(item.root) ? dark : '@media(prefers-color-scheme:dark){' + dark + '}';
    const section = document.createElement('section');
    const header = document.createElement('header');
    const title = document.createElement('strong');
    const copy = document.createElement('button');
    const close = document.createElement('button');
    const body = document.createElement('article');
    title.textContent = '双语译读 · 段落';
    body.setAttribute('aria-live', 'polite');
    body.lang = item.target;
    body.dir = 'auto';
    body.textContent = '翻译中…';
    close.textContent = '关闭';
    close.onclick = dismiss;
    copy.hidden = true;
    copy.textContent = '复制译文';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(body.textContent);
        copy.textContent = '已复制';
      } catch {
        copy.textContent = '请选中复制';
      }
    };
    header.append(title, copy, close);
    section.append(header, body);
    shadow.append(style, section);
    document.documentElement.append(host);
    function position() {
      const { width, height } = host.getBoundingClientRect();
      const beside = item.x + width + 30 <= innerWidth ? item.x + 18 : item.x - width - 18;
      const x = Math.max(12, Math.min(innerWidth - width - 12, beside));
      const below = item.bottom + 10;
      const y = below + height + 12 <= innerHeight ? below : item.top - height - 10;
      host.style.setProperty('left', x + 'px', 'important');
      host.style.setProperty('top', Math.max(12, y) + 'px', 'important');
    }
    position();
    return {
      host,
      show(value) { body.textContent = value; copy.hidden = false; position(); }
    };
  }

  globalThis.createHoverTranslator = function createHoverTranslator(api) {
    let controller, point, timer, active, last, done = 0;
    const status = () => ({ enabled: !!controller, done });
    const language = () => api.settings().target || 'zh-CN';

    function removeCard() {
      active?.card.host.remove();
      active = null;
    }
    function dismiss() {
      clearTimeout(timer);
      removeCard();
    }
    function leave() {
      point = null;
      dismiss();
    }

    async function begin() {
      if (!controller || !point || document.hidden) return;
      const item = pick(point, language());
      if (same(item, active)) return;
      dismiss();
      if (!item) return;
      if (item.text.length > 5000) {
        api.error(new Error('这段超过 5000 字，请选中其中一部分后右键翻译。'));
        return;
      }
      item.card = popup(item, dismiss);
      active = item;
      try {
        const cached = last?.target === item.target && last.text === item.text;
        const result = cached ? last.value : (await api.translate([item.text], 'selection'))[0];
        if (active !== item) return;
        if (!point || !same(item, pick(point, language())) || !item.card.host.isConnected) {
          removeCard();
          return;
        }
        if (typeof result !== 'string' || !result.trim()) throw Error('没有收到段落译文，请重试。');
        last = { target: item.target, text: item.text, value: result };
        item.ready = true;
        item.card.show(result);
        if (!cached) done++;
        api.changed?.();
      } catch (error) {
        if (active !== item) return;
        removeCard();
        api.error(error);
      }
    }

    function schedule(event) {
      clearTimeout(timer);
      if (point && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.buttons) {
        timer = setTimeout(begin, 410);
      }
    }

    function move(event) {
      if (!event.isTrusted) return;
      if (event.target === active?.card.host) {
        clearTimeout(timer);
        return;
      }
      point = { x: event.clientX, y: event.clientY };
      if (active && !event.composedPath().includes(active.root) && (!active.ready || event.altKey)) dismiss();
      schedule(event);
    }

    function key(event) {
      if (!event.isTrusted || event.repeat) return;
      if (event.type === 'keyup') {
        if (event.key === 'Alt') clearTimeout(timer);
      } else if (event.key === 'Escape') dismiss();
      else if (event.key === 'Alt') schedule(event);
      else clearTimeout(timer);
    }

    function start() {
      if (controller) return;
      controller = new AbortController();
      const options = { signal: controller.signal, capture: true, passive: true };
      window.addEventListener('mousemove', move, options);
      window.addEventListener('keydown', key, options);
      window.addEventListener('keyup', key, options);
      window.addEventListener('mousedown', () => clearTimeout(timer), options);
      window.addEventListener('blur', leave, { signal: controller.signal });
      window.addEventListener('resize', leave, options);
      window.addEventListener('scroll', leave, options);
      document.addEventListener('visibilitychange', leave, options);
      document.addEventListener('mouseleave', leave, { signal: controller.signal });
    }

    function refresh() {
      if (!controller) return;
      leave();
      last = null;
      done = 0;
    }
    function stop() {
      refresh();
      controller?.abort();
      controller = null;
    }
    return { start, stop, status, refresh };
  };
})();
