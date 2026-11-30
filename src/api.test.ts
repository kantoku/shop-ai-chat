// 今あるサイトに付けるための API と部品（チャット・よくある質問・お店の案内）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, addFaq } from './db.ts';
import { createChatHandler, type AskAi } from './chat-server.ts';

const ok: AskAi = async (_m, onPiece) => { onPiece('18時までです。'); return { text: '18時までです。', firstMs: 1, totalMs: 1 }; };

async function start(allowedOrigins: string[] = [], publicHosts: string[] = []) {
  const db = openDb(':memory:');
  const server = createServer(createChatHandler({ db, doc: () => '## 基本\n- 営業時間: 8:00〜18:00\n## 裏\n- 仕入れ: 秘密', ask: ok, limits: { perMinute: 100, allowedOrigins, publicHosts } }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { db, server, base };
}

const chat = (base: string, origin?: string) =>
  fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ message: '何時まで？' }) });

test('許したサイト（ALLOWED_ORIGINS）のページからは、チャットを呼べる（CORS）', async () => {
  const { server, base } = await start(['https://www.example.jp']);
  const pre = await fetch(`${base}/api/chat`, { method: 'OPTIONS', headers: { Origin: 'https://www.example.jp', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://www.example.jp');
  const r = await chat(base, 'https://www.example.jp');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://www.example.jp');
  assert.equal(await r.text(), '18時までです。');
  server.close();
});

test('許していないサイトのページからは、チャットを呼べない（よそのサイトに勝手に付けさせない）', async () => {
  const { server, base } = await start(['https://www.example.jp']);
  assert.equal((await chat(base, 'https://evil.example')).status, 403);
  const pre = await fetch(`${base}/api/chat`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.status, 403);
  server.close();
});

test('チャットのサーバー自身のページと、ブラウザ以外（Origin なし）からは呼べる', async () => {
  const { server, base } = await start();
  assert.equal((await chat(base)).status, 200);
  assert.equal((await chat(base, base)).status, 200);
  server.close();
});

test('/api/faq は、お店の人が答えたよくある質問だけを返し、どのサイトからでも読める', async () => {
  const { db, server, base } = await start();
  addFaq(db, '駅から何分ですか', '歩いて8分です。');
  const r = await fetch(`${base}/api/faq`);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await r.json(), [{ question: '駅から何分ですか', answer: '歩いて8分です。' }]);
  server.close();
});

test('/api/info は、資料の公開する節だけを返す', async () => {
  const { server, base } = await start();
  const d = await (await fetch(`${base}/api/info`)).json() as { sections: { title: string }[] };
  assert.deepEqual(d.sections.map((s) => s.title), ['基本']);
  assert.doesNotMatch(JSON.stringify(d), /仕入れ/);
  server.close();
});

test('今あるサイトに貼る部品（widget.js・faq.js）を配る', async () => {
  const { server, base } = await start();
  const w = await fetch(`${base}/widget.js`);
  assert.equal(w.status, 200);
  assert.match(w.headers.get('content-type') ?? '', /javascript/);
  assert.match(await w.text(), /attachShadow/);
  assert.equal((await fetch(`${base}/faq.js`)).status, 200);
  server.close();
});

test('トンネル経由（外から）で Origin の無い呼び出しは断る（よそのサーバーからの中継）', async () => {
  const { server, base } = await start();
  const r = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' }, body: JSON.stringify({ message: 'a' }) });
  assert.equal(r.status, 403);
  server.close();
});

test('PUBLIC_HOSTS を決めたら、それと 127.0.0.1・localhost 以外の Host は断る（DNS rebinding よけ）', async () => {
  const { server, base } = await start([], ['chat.example.jp']);
  assert.equal((await fetch(`${base}/api/faq`)).status, 200);
  const { request } = await import('node:http');
  const port = new URL(base).port;
  const status = (host: string) => new Promise<number>((resolve) => {
    request({ host: '127.0.0.1', port, path: '/api/faq', headers: { Host: host } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).end();
  });
  assert.equal(await status('evil.example:' + port), 403);
  assert.equal(await status('chat.example.jp'), 200);
  server.close();
});
