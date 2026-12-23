// Uses the page like a person would, in a real browser, with a real SSH server behind it (tests/server.ts).
// node tests/browser.mjs [--shots]   BROWSER=<path> selects another Chromium browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../src/server/httpServer.ts';
import { startServer } from './server.ts';

const root = path.join(import.meta.dirname, '..');
const shots = process.argv.includes('--shots');
const exe = process.env.BROWSER ?? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((f) => fs.existsSync(f));
if (!exe) throw new Error('No Chromium browser found; set BROWSER.');
const NAME = shots ? 'Web shop' : 'Shop <b>1</b>';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = await startServer();
const dataDir = path.join(s.work, 'data');
fs.mkdirSync(dataDir);
const app = createServer({ webDir: path.join(root, 'src/web'), dataDir, version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, pauseMs: 300 });
const url = await app.start(0);
const browserData = fs.mkdtempSync(path.join(os.tmpdir(), 'deploypilot-browser-'));
const browser = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${browserData}`, '--no-first-run', '--disable-extensions', '--hide-scrollbars', '--disable-gpu', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const address = await new Promise((ok, bad) => { let t = ''; browser.stderr.on('data', (c) => { t += c; const m = /ws:\/\/([^/]+)\//.exec(t); if (m) ok(m[1]); }); browser.once('exit', () => bad(new Error(t))); });
let target;
while (!target) { target = (await (await fetch(`http://${address}/json`)).json()).find((x) => x.type === 'page'); await sleep(50); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
let id = 0;
const waiting = new Map(), errors = [];
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/status of 4\d\d/.test(m.params.entry.text)) errors.push(m.params.entry.text);
  waiting.get(m.id)?.(m); waiting.delete(m.id);
};
const send = (method, params = {}) => new Promise((ok, bad) => { waiting.set(++id, (m) => (m.error ? bad(new Error(m.error.message)) : ok(m.result))); ws.send(JSON.stringify({ id, method, params })); });
const run = async (code) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
const until = async (code, what = code) => { for (const end = Date.now() + 15000; Date.now() < end; await sleep(50)) { const v = await run(`return !!(${code})`).catch(() => false); if (v) return; } throw new Error(`Timed out: ${what}\n${await run('return document.body.innerText')}`); };
const sees = (text) => until(`document.body.innerText.includes(${JSON.stringify(text)})`, `text "${text}"`);
/** Real mouse input, in the open dialog if there is one. */
async function click(text, selector = 'button') {
  const find = `[...(document.querySelector('dialog[open]')??document).querySelectorAll(${JSON.stringify(selector)})].find(e=>(e.textContent.trim()===${JSON.stringify(text)}||e.ariaLabel===${JSON.stringify(text)})&&!e.disabled&&e.getClientRects().length)`;
  await until(find, `${selector} "${text}"`);
  const [x, y] = await run(`const e=${find};e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2]`);
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await sleep(60);
}
async function fill(name, value) { await until(`document.getElementById('f-${name}')`); await run(`const e=document.getElementById('f-${name}');e.focus();e.select()`); await send('Input.insertText', { text: String(value) }); }
const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const step = async (name, f) => { const t = Date.now(); await f(); console.log(`✔ ${name} (${Date.now() - t} ms)`); };

const AUDIT = `
  const out=[],rgb=c=>(c.match(/[\\d.]+/g)??[]).map(Number),lum=c=>{const f=c.slice(0,3).map(v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*f[0]+.7152*f[1]+.0722*f[2]};
  const scope=document.querySelector('dialog[open]')??document.body;
  if(document.documentElement.scrollWidth>innerWidth+1)out.push('page scrolls sideways');
  for(const e of scope.querySelectorAll('*')){
    if(!e.getClientRects().length)continue;
    const st=getComputedStyle(e),name=e.tagName+'#'+e.id+' '+(e.textContent||'').trim().slice(0,40);
    if([...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())&&!e.disabled){
      let b=e,bg;while(b&&(bg=rgb(getComputedStyle(b).backgroundColor),bg[3]===0))b=b.parentElement;
      const a=lum(rgb(st.color)),c=lum(b?bg:[255,255,255]),k=(Math.max(a,c)+.05)/(Math.min(a,c)+.05);
      if(k<4.5)out.push('contrast '+k.toFixed(2)+' '+name);
      if(e.scrollWidth>e.clientWidth+1&&st.display!=='inline'&&e.clientWidth&&!['auto','scroll'].includes(st.overflowX))out.push('clipped '+e.scrollWidth+'>'+e.clientWidth+' '+name);
    }
    if(e.matches('button,a,input,select')&&!(e.ariaLabel||e.textContent.trim()||e.labels?.length))out.push('no name '+name);
    if(e.matches('button,select')&&e.getBoundingClientRect().height<24)out.push('small '+name);
  }
  return out`;
let looks = 0;
/** Looks at the current view in both languages, both themes and two sizes; an open dialog keeps its language. */
async function audit(what) {
  const problems = [], inDialog = await run(`return !!document.querySelector('dialog[open]')`), before = await run('return document.documentElement.dataset.theme');
  for (const language of inDialog ? ['en'] : ['en', 'tr']) for (const theme of ['dark', 'light']) {
    if (inDialog) await run(`document.documentElement.dataset.theme='${theme}'`);
    else await show(language, theme);
    for (const [w, h] of [[1280, 820], [390, 800]]) { await size(w, h); await sleep(60); looks++; problems.push(...(await run(AUDIT)).map((p) => `${what} ${language} ${theme} ${w}: ${p}`)); }
  }
  await size(1280, 900);
  assert.deepEqual([...new Set(problems)], []);
  if (inDialog) await run(`document.documentElement.dataset.theme='${before}'`); else await show('en', 'dark');
}
async function show(language, theme) {
  for (const [key, value, now] of [['language', language, 'document.documentElement.lang'], ['theme', theme, 'document.documentElement.dataset.theme']]) if (await run(`return ${now}!=='${value}'`)) { await run(`document.getElementById('${key}').click()`); await until(`${now}==='${value}'`); }
}
async function shot(name, theme, language) {
  if (!shots) return;
  await show(language, theme);
  await run('scrollTo(0,0)'); await sleep(150);
  assert.doesNotMatch(await run('return document.body.innerText'), /[\\/]Users[\\/]|[\\/]home[\\/]/);
  await send('Page.captureScreenshot', { format: 'png' }); // the first picture after a size change can be broken
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(root, 'docs/screenshots', name), Buffer.from(data, 'base64'));
  await show('en', 'dark');
}

let failed = 0;
try {
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
  await size(1280, 900);
  await send('Page.navigate', { url });
  await step('an empty start explains itself', async () => {
    await sees('Add your first server');
    assert.equal(await run('return location.search'), '');
    await audit('empty');
  });
  await step('a profile is created, a wrong value is explained', async () => {
    await click('New profile');
    await audit('dialog');
    const p = s.profile();
    for (const [k, v] of Object.entries({ name: NAME, host: 'bad host', port: p.port, user: p.user, keyPath: p.keyPath, dir: p.dir, healthUrl: p.healthUrl, healthTries: 2 })) await fill(k, v);
    await click('Save');
    await sees('"Server" has a value that is not allowed.');
    await fill('host', p.host);
    await click('Save');
    await sees(NAME);
  });
  await step('the server key is confirmed', async () => {
    await click('Check only');
    await sees('is not known yet');
    await click('Show the server key');
    await sees('ED25519 SHA256:');
    await audit('key');
    await click('They match, trust it');
    await sees('does not exist');
    await sees('Not ready');
  });
  await step('a compose file is created on the server', async () => {
    fs.mkdirSync(s.dir, { recursive: true });
    await click('Compose file');
    await sees('does not exist on the server');
    await audit('file');
    await click('Create a starter file');
    await fill('image', 'example/web');
    await click('Preview');
    await sees('RELEASE_TAG');
    await click('Create on the server');
    await sees('This is the file on the server');
    assert.match(fs.readFileSync(path.join(s.dir, 'compose.yaml'), 'utf8'), /example\/web/);
  });
  const deploy = async (tag, result) => { await click('Release'); await fill('tag', tag); await click('Deploy'); await sees(`Deploy ${tag}?`); await run(`document.querySelector('dialog[open] button[type=submit]').click()`); await sees(result); };
  await step('a deployment runs through the checklist', async () => {
    await deploy('1.4.0', 'All steps finished.');
    await sees('1.4.0 is live.');
    await deploy('1.4.1', '1.4.1 is live.');
    assert.equal(s.read('running').trim(), '1.4.1');
    await shot('release-dark-en.png', 'dark', 'en');
    await audit('release');
  });
  await step('a bad release rolls back', async () => {
    await deploy('bad-1.5', 'The previous one is running.');
    assert.equal(s.read('running').trim(), '1.4.1');
    await audit('rolled back');
    await shot('rollback-light-tr.png', 'light', 'tr');
  });
  await step('a running download is stopped', async () => {
    await deploy('slow', 'pulling slowly');
    await click('Stop');
    await sees('It was stopped before the running release was touched.');
  });
  await step('services, live log and restart', async () => {
    await click('Services');
    await sees('example/web:1.4.1');
    await audit('services');
    if (shots) await show('en', 'light');
    await until(`!document.getElementById('toast').textContent`);
    await click('Logs: web');
    await sees('<b>world</b>');
    assert.equal(await run(`return document.querySelectorAll('pre b').length`), 0);
    await shot('services-light-en.png', 'light', 'en');
    await click('Services');
    await click('Restart: web');
    await click('Restart');
    await sees('All steps finished.');
    assert.match(s.read('calls'), /restart web/);
  });
  await step('manual rollback and history', async () => {
    await click('Roll back');
    await click('Roll back');
    await sees('Back on 1.4.0.');
    await click('History');
    await sees('1.4.1 → 1.4.0');
    await audit('history');
    await run(`document.querySelector('td button').click()`);
    await sees('Back on 1.4.0.');
  });
  await step('tabs work with the keyboard and settings survive a reload', async () => {
    await run(`document.getElementById('tab-release').focus()`);
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await until(`document.activeElement.id==='tab-services'`);
    await click('Türkçe');
    await sees('Sunucular');
    await send('Page.reload');
    await sees('Sunucular');
    await click('English');
  });
  await step('a profile is deleted', async () => { await click('Delete'); await click('Delete'); await sees('Add your first server'); });
  assert.deepEqual(errors, []);
  console.log(`all steps passed, ${looks} views audited`);
} catch (e) { failed = 1; console.error(e); console.error(errors); } finally {
  ws.close(); const end = new Promise((r) => browser.once('exit', r)); browser.kill(); await end;
  await app.stop(); await s.stop();
  await sleep(500);
  try { fs.rmSync(browserData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.warn(`left behind: ${browserData}`); }
}
process.exit(failed);
