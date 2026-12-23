'use strict';
// node tests/sites.cjs
// Use a fresh headless profile and a temporary copy of the extension. Two
// reserved .test origins stand in for optional grants. No permission dialog,
// real API credential, public website or existing profile is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const article = 'https://article.test';
const news = 'https://news.test';
const sub = 'https://sub.article.test';
const denied = 'https://denied.test';
const grants = [article, news].map(origin => origin + '/*');

async function exercise(context) {
  const errors = [];
  context.on('weberror', event => errors.push(event.error().message));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'chrome-extension:') return route.continue();
    if (!url.hostname.endsWith('.test')) return route.abort();
    const frame = url.pathname === '/frame';
    const text = frame ? 'Nested frame must remain untouched.' : 'Read the article on this site.';
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html lang="en"><main><p>' + text + '</p></main>' +
        (frame ? '' : '<iframe src="/frame"></iframe>') + '</html>'
    });
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const url = new URL('settings.html', worker.url()).href;
  let ui = context.pages().find(page => page.url() === url);
  if (!ui) {
    ui = await context.newPage();
    await ui.goto(url);
  }
  await ui.waitForSelector('#save');
  await worker.evaluate(syntheticGrants => {
    globalThis.sent = [];
    globalThis.revoked = [];
    // Chromium cannot remove a manifest-required grant. Emulate only the
    // removal and subsequent contains() check for our two temporary origins.
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = async query =>
      !(query.origins || []).some(origin => revoked.includes(origin)) && await contains(query);
    chrome.permissions.remove = async query => {
      if (query.origins?.length !== 1 || !syntheticGrants.includes(query.origins[0])) {
        throw Error('Unexpected grant');
      }
      revoked.push(query.origins[0]);
      return true;
    };
    globalThis.fetch = async (endpoint, options) => {
      if (endpoint !== 'https://api.deepseek.com/chat/completions') throw Error('Unexpected endpoint');
      const { inputs } = JSON.parse(JSON.parse(options.body).messages[1].content);
      sent.push(...inputs);
      const translations = inputs.map(text => '译文·' + text);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ translations }) } }],
        usage: { total_tokens: 15 } });
    };
  }, grants);

  const dispatch = (action, data = {}) => ui.evaluate(
    message => chrome.runtime.sendMessage(message), { scope: 'yidu', action, ...data });
  async function command(action, data) {
    const response = await dispatch(action, data);
    assert.ok(!response.error, response.error);
    return response.value;
  }
  const site = (origin, enabled) => command('site', { origin, enabled });
  const registry = () => worker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  async function checkRegistry(origins) {
    const scripts = await registry();
    assert.equal(scripts.length, origins.length ? 1 : 0);
    if (!origins.length) return;
    const [script] = scripts;
    assert.equal(script.id, 'yidu-opted-sites');
    assert.deepEqual(script.matches.sort(), origins.map(origin => origin + '/*').sort());
    assert.deepEqual(script.js, ['page.js', 'hover.js', 'layer-styles.js', 'transcript.js', 'preload.js', 'captions.js', 'client.js', 'auto.js']);
    assert.equal(script.runAt, 'document_idle');
    assert.equal(script.allFrames, false);
    assert.equal(script.persistAcrossSessions, true);
  }
  async function visit(origin, name) {
    const page = await context.newPage();
    await page.bringToFront();
    await page.goto(origin + '/' + name);
    await page.bringToFront();
    assert.equal(await page.evaluate(() => document.visibilityState), 'visible');
    const tab = await worker.evaluate(async () => {
      const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
      return current.id;
    });
    return { page, tab, status: () => command('status', { tab }) };
  }
  async function untouched(view, injected = false) {
    await view.page.waitForTimeout(430);
    assert.equal(await view.page.locator('.dsrd-copy').count(), 0);
    const state = await view.status();
    if (!injected) assert.equal(state, null);
    else {
      assert.equal(state.page.enabled, false);
      assert.equal(state.hover.enabled, false);
      assert.equal(state.caption.enabled, false);
    }
  }
  async function translated(view) {
    await view.page.waitForSelector('.dsrd-copy');
    assert.equal(await view.page.locator('.dsrd-copy').textContent(), '译文·Read the article on this site.');
    assert.equal(await view.page.frameLocator('iframe').locator('.dsrd-copy').count(), 0);
    assert.equal((await view.status()).page.enabled, true);
  }
  const requests = () => worker.evaluate(() => sent);
  await checkRegistry([]);
  for (const origin of [denied, sub, 'http://article.test', article + ':8443', article + '/path',
    'https://api.deepseek.com', 'https://chromewebstore.google.com']) {
    const reply = await dispatch('site', { origin, enabled: ['page'] });
    assert.ok(reply.error, 'Rejected ' + origin);
    if ([denied, sub].includes(origin)) assert.match(reply.error, /未授权/);
  }
  await checkRegistry([]);
  assert.deepEqual(await command('listSites'), {});
  assert.deepEqual(await site(article, ['page', 'hover', 'bad', 'page']), ['page', 'hover']);
  await checkRegistry([article]);
  // Simulate stale saved rules after an extension update. Exercise the real
  // repair routine in a trusted extension page and reject private/frame senders.
  const eligibility = await ui.evaluate(async ({ article, denied }) => {
    const mod = await import(chrome.runtime.getURL('sites.js'));
    const sites = await mod.listSites();
    sites[denied] = ['page'];
    sites[article + '/path'] = ['hover'];
    await chrome.storage.local.set({ sites });
    await mod.repair();
    const regular = { url: article + '/story', frameId: 0, tab: { id: 32 } };
    return Promise.all([
      mod.allowedAuto(regular),
      mod.allowedAuto({ ...regular, frameId: 1 }),
      mod.allowedAuto({ ...regular, tab: { id: 32, incognito: true } }),
      mod.allowedAuto({ ...regular, url: article + ':8443/story' }),
      mod.allowedAuto({ ...regular, tab: undefined })
    ]);
  }, { article, denied });
  assert.deepEqual(eligibility, [['page', 'hover'], [], [], [], []]);
  assert.deepEqual(await command('listSites'), { [article]: ['page', 'hover'] });
  await checkRegistry([article]);
  const noKey = await visit(article, 'before-setup');
  await untouched(noKey, true);
  assert.deepEqual(await requests(), []);
  console.log('PASS permission checks, origin validation, exact script registration, missing key');

  await worker.evaluate(() => chrome.storage.session.set({ key: 'sk-' + 'offline-fixture-only' }));
  const story = await visit(article, 'story');
  await translated(story);
  const state = await story.status();
  assert.equal(state.hover.enabled, true);
  assert.equal(state.caption.enabled, false);
  assert.deepEqual(await requests(), ['Read the article on this site.']);
  await command('restore', { tab: story.tab });
  await untouched(story, true);
  assert.equal(await story.page.locator('main p').textContent(), 'Read the article on this site.');
  await story.page.reload();
  await translated(story);
  for (const other of [sub, denied, news, 'http://article.test']) {
    await untouched(await visit(other, 'no-rule'));
  }
  console.log('PASS exact host only, no child frames, no sibling/subdomains, restore and reload');

  await site(news, ['page']);
  await checkRegistry([article, news]);
  const second = await visit(news, 'new-rule');
  await translated(second);
  await site(article, ['hover']);
  assert.equal((await story.status()).page.enabled, false);
  assert.equal((await story.status()).hover.enabled, true);
  assert.equal(await story.page.locator('main p').textContent(), 'Read the article on this site.');
  assert.equal((await second.status()).page.enabled, true);
  await site(article, []);
  await checkRegistry([news]);
  await untouched(story, true);
  await untouched(await visit(article, 'disabled'));
  assert.ok((await dispatch('site', { origin: article, enabled: ['page'] })).error);
  assert.deepEqual(await command('listSites'), { [news]: ['page'] });
  // Revoke via the simulated browser UI while an already injected tab is alive.
  await worker.evaluate(pattern => revoked.push(pattern), news+'/*');
  await second.page.bringToFront();
  await second.page.evaluate(() => {
    const block=document.createElement('p');block.textContent='Do not send after revocation.';
    document.querySelector('main').append(block);
  });
  await second.page.waitForFunction(()=>!document.querySelector('.dsrd-copy'));
  assert.equal((await second.status()).page.enabled,false);
  assert(!(await requests()).includes('Do not send after revocation.'));
  await worker.evaluate(()=>revoked.pop());
  await site(news, []);
  await checkRegistry([]);
  await untouched(second, true);
  await untouched(await visit(news, 'disabled'));
  assert.deepEqual(await worker.evaluate(() => revoked), grants);
  assert.deepEqual(await command('listSites'), {});
  assert.deepEqual(errors, []);
  console.log('PASS live update, automatic restoration, simulated revocation, final unregister');
}

async function main() {
  const temp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp, 'yidu-sites-'));
  let context;
  try {
    const extension = path.join(dir, 'extension');
    fs.cpSync(path.resolve(__dirname, '../extension'), extension, { recursive: true });
    const file = path.join(extension, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(manifest.host_permissions, ['https://api.deepseek.com/*']);
    assert.deepEqual(manifest.optional_host_permissions, ['https://*/*','http://*/*']);
    assert.ok(!manifest.content_scripts);
    manifest.host_permissions = grants;
    manifest.content_security_policy.extension_pages = "script-src 'self'; object-src 'none'; connect-src 'none'";
    fs.writeFileSync(file, JSON.stringify(manifest));
    context = await chromium.launchPersistentContext('', {
      channel: 'chromium', headless: true, locale: 'zh-CN',
      args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension]
    });
    context.setDefaultTimeout(6500);
    await exercise(context);
  } finally {
    await context?.close();
    if (path.dirname(fs.realpathSync(dir)) === temp && path.basename(dir).startsWith('yidu-sites-')) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
