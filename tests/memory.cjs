'use strict';
// node tests/memory.cjs — offline MV3 regression. Run three Chromium processes
// on one disposable profile. No system profile, permission prompt or API key.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: pause } = require('node:timers/promises');
const { chromium } = require('playwright');

const exception = 'https://special.test';
const allOff = { hover: false, caption: false, page: false };
const both = { ...allOff, hover: true, caption: true };
const hoverOnly = { ...allOff, hover: true };
const captionOnly = { ...allOff, caption: true };
const pageOnly = { ...allOff, page: true };
const fixtureKey = 'sk-' + 'offline-fixture-switches-only';

async function launch(profile, extension, popupURL, scenario) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, locale: 'zh-CN', offline: true,
    args: [
      '--disable-background-networking',
      '--disable-features=MediaRouter,CastMediaRouteProvider,DialMediaRouteProvider',
      '--disable-sync', '--disable-component-update', '--no-first-run', '--noerrdialogs',
      '--deny-permission-prompts', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + extension, '--load-extension=' + extension
    ]
  });
  context.setDefaultTimeout(6000);
  try {
    const errors = [];
    context.on('weberror', event => errors.push(event.error().message));
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.protocol === 'chrome-extension:') return route.continue();
      if (!url.hostname.endsWith('.test')) return route.abort();
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="en"><main><p>Film production notes.</p></main></html>'
      });
    });
    // Opening this extension resource provides a trusted sender for the actual
    // worker messages. All interaction below is programmatic, with no UI input.
    const sender = await context.newPage();
    if (popupURL) await sender.goto(popupURL);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const address = new URL('popup.html', worker.url()).href;
    if (popupURL) assert.equal(address, popupURL);
    else await sender.goto(address);
    await worker.evaluate(() => {
      globalThis.fixtureRequests = [];
      globalThis.fetch = async (endpoint, options) => {
        if (endpoint !== 'https://api.deepseek.com/chat/completions') throw Error('Unexpected endpoint');
        const { inputs } = JSON.parse(JSON.parse(options.body).messages[1].content);
        fixtureRequests.push(...inputs);
        const translations = inputs.map(text => '译·' + text);
        return Response.json({ choices: [{ message: { content: JSON.stringify({ translations }) } }],
          usage: { total_tokens: 11 } });
      };
    });
    const send = async (action, data = {}) => {
      const answer = await sender.evaluate(message => chrome.runtime.sendMessage(message),
        { scope: 'yidu', action, ...data });
      assert.ok(!answer?.error, action + ' failed: ' + answer?.error);
      return answer.value;
    };
    const saved = async expected => {
      const switches = await worker.evaluate(async () => (await chrome.storage.local.get('switches')).switches);
      assert.deepEqual(switches, { hover: expected.hover, caption: expected.caption });
    };
    const requests = () => worker.evaluate(() => fixtureRequests);
    async function open(url, expected, existing) {
      const page = existing?.page || await context.newPage();
      await page.bringToFront();
      if (url) await page.goto(url);
      else await page.reload();
      const tab = await worker.evaluate(async href => {
        const tabs = await chrome.tabs.query({});
        return tabs.find(t => t.url === href)?.id;
      }, page.url());
      assert.ok(Number.isInteger(tab), 'Missing temporary test tab');
      async function expectState(flags) {
        // An empty tab can briefly have no content listener at document_idle.
        // Wait for that race to settle before asserting an all-off result.
        if (!Object.values(flags).some(Boolean)) await pause(425);
        let observed;
        for (let i = 0; i < 65; i++) {
          const snapshot = await send('status', { tab });
          observed = Object.fromEntries(Object.keys(allOff).map(name => [name, !!snapshot?.[name]?.enabled]));
          if (Object.keys(flags).every(name => observed[name] === flags[name])) break;
          await pause(50);
        }
        assert.deepEqual(observed, flags, 'Unexpected active switches on ' + page.url());
        if (!flags.page) assert.equal(await page.locator('.dsrd-copy').count(), 0);
      }
      const view = {
        page, expectState,
        async toggle(action, flags) {
          const response = await send(action, { tab });
          if (action !== 'restore') assert.equal(response[action].enabled, flags[action], action + ' reply');
          // An activation immediately followed by a manual toggle must not
          // reapply older flags when the asynchronous resume completes.
          await pause(120);
          await expectState(flags);
        }
      };
      await expectState(expected);
      return view;
    }
    await scenario({ send, open, requests, saved });
    assert.deepEqual(errors, []);
    return address;
  } finally {
    await context.close();
  }
}

async function initial({ send, saved, open, requests }) {
  assert.equal((await send('read')).ready, false);
  await send('save', { key: fixtureKey, remember: true, config: {} });
  assert.equal((await send('read')).remember, true);
  const first = await open('https://article.test/start', allOff);
  await first.toggle('hover', hoverOnly);
  await saved(hoverOnly);
  const next = await open('http://another.test/chapter', hoverOnly, first);
  await next.toggle('caption', both);
  await saved(both);
  await next.toggle('page', { ...both, page: true });
  await next.page.waitForSelector('.dsrd-copy');
  await saved(both);
  const refreshed = await open(null, both, next);
  await refreshed.toggle('restore', allOff);
  await saved(both);
  await open('https://active-tab.test/independent', both);
  await refreshed.page.bringToFront();
  await refreshed.expectState(allOff);
  await open(null, both, refreshed);
  await send('site', { origin: exception, enabled: ['page'] });
  const special = await open(exception + '/only-page', pageOnly);
  await special.page.waitForSelector('.dsrd-copy');
  await special.toggle('hover', { ...pageOnly, hover: true });
  assert.deepEqual(await send('listSites'), { [exception]: ['page', 'hover'] });
  await special.toggle('hover', pageOnly);
  assert.deepEqual(await send('listSites'), { [exception]: ['page'] });
  await saved(both);
  await open('https://fresh.test/new-tab', both);
  assert.ok((await requests()).includes('Film production notes.'));
  console.log('PASS independent switches, HTTP/HTTPS, reload, temporary restore, site override');
}

async function restart({ send, saved, open, requests }) {
  const state = await send('read');
  assert.equal(state.ready, true);
  assert.equal(state.remember, true);
  await saved(both);
  const resumed = await open('https://after-restart.test/reading', both);
  assert.deepEqual(await requests(), []);
  const special = await open(exception + '/again', pageOnly);
  await special.page.waitForSelector('.dsrd-copy');
  await resumed.page.bringToFront();
  await resumed.toggle('hover', captionOnly);
  await saved(captionOnly);
  const caption = await open('http://news.test/story', captionOnly);
  await open(null, captionOnly, caption);
  await caption.toggle('caption', allOff);
  await saved(allOff);
  await resumed.expectState(allOff);
  await special.expectState(pageOnly);
  await open(null, allOff, caption);
  await open('https://new-tab.test/off', allOff);
  await open(exception + '/keeps-own-rule', pageOnly);
  assert.deepEqual(await send('listSites'), { [exception]: ['page'] });
  console.log('PASS persistent local key, process restart, independent disable, explicit rule retained');
}

async function disabled({ send, saved, open, requests }) {
  await saved(allOff);
  assert.equal((await send('read')).ready, true);
  const view = await open('https://restarted-again.test/off', allOff);
  await open('http://plain.test/off', allOff);
  assert.deepEqual(await requests(), []);
  await view.page.bringToFront();
  await view.toggle('hover', hoverOnly);
  await saved(hoverOnly);
  await send('forget');
  assert.equal((await send('read')).ready, false);
  await open('https://without-key.test/new-tab', allOff);
  await open(exception + '/without-key', allOff);
  assert.deepEqual(await requests(), []);
  console.log('PASS disabled across another restart, no automatic work without a key');
}

async function main() {
  const temp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temp, 'yidu-memory-'));
  try {
    const extension = path.join(root, 'extension');
    const profile = path.join(root, 'profile');
    fs.cpSync(path.resolve(__dirname, '../extension'), extension, { recursive: true });
    const file = path.join(extension, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(manifest.manifest_version, 3);
    manifest.host_permissions = ['http://*/*', 'https://*/*'];
    manifest.content_security_policy.extension_pages = "script-src 'self'; object-src 'none'; connect-src 'none'";
    fs.writeFileSync(file, JSON.stringify(manifest));
    const address = await launch(profile, extension, null, initial);
    await launch(profile, extension, address, restart);
    await launch(profile, extension, address, disabled);
  } finally {
    if (path.dirname(fs.realpathSync(root)) === temp && path.basename(root).startsWith('yidu-memory-')) {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
