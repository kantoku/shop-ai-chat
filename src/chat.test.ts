import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, addFaq, addBlockedWord } from './db.ts';
import { createChatHandler, type AskAi } from './chat-server.ts';
import { FIXED_REPLY, UNKNOWN_REPLY } from './rules.ts';

async function start(ask: AskAi, perMinute = 20) {
  const db = openDb(':memory:');
  const server: Server = createServer(createChatHandler({ db, doc: () => '- 営業時間: 8:00〜18:00', ask, limits: { perMinute } }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref(); // テストが途中で落ちても、サーバーが残って終わらなくならないように
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/chat`;
  const send = (message: string, headers: Record<string, string> = {}) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ message }) }).then((r) => r.text());
  return { db, server, send };
}

const echo = (answer: string): AskAi => async (_m, onPiece) => { onPiece(answer); return { text: answer, firstMs: 5, totalMs: 10 }; };

test('AI の返事を返し、記録に残す', async () => {
  const { db, server, send } = await start(echo('18時までです。'));
  assert.equal(await send('何時まで？'), '18時までです。');
  const rows = db.prepare('SELECT * FROM questions').all() as { answered_by: string; unknown: number; first_ms: number }[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].answered_by, 'ai');
  assert.equal(rows[0].unknown, 0);
  assert.equal(rows[0].first_ms, 5);
  server.close();
});

test('資料に無いと答えたら unknown に印が付く', async () => {
  const { db, server, send } = await start(echo(`${UNKNOWN_REPLY}。`));
  await send('駐車場は何台？');
  assert.equal((db.prepare('SELECT unknown FROM questions').get() as { unknown: number }).unknown, 1);
  server.close();
});

test('アレルギーの質問は AI に回さず、決まった返事を記録する', async () => {
  let called = false;
  const { db, server, send } = await start(async () => { called = true; return { text: 'x', firstMs: 1, totalMs: 1 }; });
  assert.equal(await send('卵アレルギーです。ナポリタンに卵は入っていますか'), FIXED_REPLY);
  assert.equal(called, false);
  assert.equal((db.prepare('SELECT answered_by FROM questions').get() as { answered_by: string }).answered_by, 'fixed');
  server.close();
});

test('管理画面で足した「答えない言葉」も決まった返事になる', async () => {
  const { db, server, send } = await start(echo('はい'));
  addBlockedWord(db, '予約の確定');
  assert.equal(await send('予約の確定はできますか'), FIXED_REPLY);
  server.close();
});

test('人が答えたよくある質問が、AI への決まりに入る', async () => {
  let system = '';
  const { db, server, send } = await start(async (m, onPiece) => { system = m[0].content; onPiece('8分です'); return { text: '8分です', firstMs: 1, totalMs: 1 }; });
  addFaq(db, '駅から何分？', '駅から歩いて8分です。');
  await send('駅から歩いて何分？');
  assert.match(system, /駅から歩いて8分です。/);
  server.close();
});

test('AI が止まっていたら、電話をすすめる返事にしてエラーを記録する', async () => {
  const { db, server, send } = await start(async () => { throw new Error('つながらない'); });
  assert.match(await send('何時まで？'), /お電話で/);
  assert.equal((db.prepare('SELECT answered_by FROM questions').get() as { answered_by: string }).answered_by, 'error');
  server.close();
});

test('1分の回数を超えたら AI に回さない', async () => {
  let n = 0;
  const { server, send } = await start(async (_m, onPiece) => { n++; onPiece('はい'); return { text: 'はい', firstMs: 1, totalMs: 1 }; }, 2);
  await send('a'); await send('b');
  assert.match(await send('c'), /時間をおいて/);
  assert.equal(n, 2);
  server.close();
});

test('長すぎる本文は 400', async () => {
  const { server } = await start(echo('x'));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/chat`;
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'あ'.repeat(5000) }) });
  assert.equal(r.status, 400);
  server.close();
});
