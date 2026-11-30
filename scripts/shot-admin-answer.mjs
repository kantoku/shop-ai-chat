// 管理画面の最初の質問に、答えを書き込んだところを撮る（記事の画像用。押さない）。ライブラリは使わない
// 使い方: node scripts/shot-admin-answer.mjs <出力.png> <よくある質問として残す質問> <答え>
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [out, question, answer] = process.argv.slice(2);
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9335;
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
try {
  await send('Emulation.setDeviceMetricsOverride', { width: 760, height: 900, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: 'http://127.0.0.1:8793/' });
  await sleep(2500);
  // 「答えられなかった質問」の最初のカードに書き込み、そのカードが画面の上に来るようにする
  await send('Runtime.evaluate', { expression: `(() => {
    const card = document.querySelector('#unknown .card');
    card.querySelector('input').value = ${JSON.stringify(question)};
    card.querySelector('textarea').value = ${JSON.stringify(answer)};
    window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 70);
    return true; })()` });
  await sleep(500);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log('撮った', out);
} finally {
  ws.close();
  chrome.kill();
}
