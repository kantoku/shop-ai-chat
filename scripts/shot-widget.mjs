// 今あるサイトに貼ったチャットの部品（widget.js）を開いて質問し、スマホの幅で撮る（記事の画像と、付けたら動くかの確かめ用）
// 使い方: node scripts/shot-widget.mjs <サイトの URL> <出力.png> ["質問" …]
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, out, ...questions] = process.argv.slice(2);
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9336;
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'shot-'))}`, 'about:blank']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 40 && !target; i++) {
  await sleep(250);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* 起動中 */ }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
const ROOT = "[...document.body.children].find((e) => e.shadowRoot).shadowRoot";
try {
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await send('Page.navigate', { url });
  await sleep(2500);
  console.log('Q&A の数', await js("document.querySelectorAll('#shop-ai-faq dt').length"));
  if (questions.length) await js(`${ROOT}.getElementById('open').click()`);
  for (const q of questions) {
    const before = await js(`${ROOT}.querySelectorAll('.msg.ai').length`);
    await js(`(() => { const r = ${ROOT}; r.getElementById('q').value = ${JSON.stringify(q)}; r.getElementById('f').requestSubmit(); })()`);
    let last = '';
    for (let t = 0; t < 120; t++) {
      await sleep(500);
      const now = await js(`(() => { const a = ${ROOT}.querySelectorAll('.msg.ai'); return a.length > ${before} ? a[a.length - 1].textContent : '' })()`);
      if (now && now !== '…' && now === last) break;
      last = now;
    }
    console.log('答え', last);
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log('撮った', out);
} finally {
  ws.close();
  chrome.kill();
}
