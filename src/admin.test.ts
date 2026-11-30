import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, saveQuestion, listFaq, listBlockedWords, addReview, openReviews } from './db.ts';
import { createAdminHandler } from './admin-server.ts';

async function start() {
  const db = openDb(':memory:');
  let port = 0;
  const server = createServer((req, res) => createAdminHandler({ db, port })(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref(); // テストが途中で落ちても、サーバーが残って終わらなくならないように
  port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = { Origin: base, 'X-Admin': '1' }) =>
    fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const todo = () => fetch(base + '/api/admin/todo').then((r) => r.json()) as Promise<{ unknown: { question: string; count: number; ids: number[] }[]; reviews: unknown[] }>;
  return { db, server, base, post, todo };
}

const unknownQ = (db: ReturnType<typeof openDb>, q: string) =>
  saveQuestion(db, { question: q, answer: 'その件は資料にないため、お店にお電話でご確認ください', answeredBy: 'ai', unknown: true });

test('答えられなかった質問を、同じ質問ごとにまとめて並べる', async () => {
  const { db, server, todo } = await start();
  unknownQ(db, '駅から何分？'); unknownQ(db, '駅から 何分'); unknownQ(db, '店長の名前は？');
  saveQuestion(db, { question: '試し', answer: '資料にない', answeredBy: 'ai', unknown: true, test: true });
  const d = await todo();
  assert.equal(d.unknown.length, 2);
  assert.equal(d.unknown[0].count, 2);
  server.close();
});

test('答えを足すと、よくある質問に入り、その質問は一覧から消える', async () => {
  const { db, server, post, todo } = await start();
  const id = unknownQ(db, '駅から何分？');
  const r = await post('/api/admin/faq', { question: '駅から何分？', answer: '歩いて8分です。', questionIds: [id] });
  assert.equal(r.status, 200);
  assert.equal(listFaq(db)[0].answer, '歩いて8分です。');
  assert.equal((await todo()).unknown.length, 0);
  server.close();
});

test('答えない言葉を足せる。夜の見直しの項目も閉じる', async () => {
  const { db, server, post } = await start();
  const qid = unknownQ(db, '予約は確定ですか');
  const rid = addReview(db, { kind: 'unknown', title: '予約の確定', detail: 'まとめ', questionIds: [qid] });
  await post('/api/admin/block', { word: '予約の確定', reviewId: rid });
  assert.deepEqual(listBlockedWords(db), ['予約の確定']);
  assert.equal(openReviews(db).length, 0);
  server.close();
});

test('よその Origin からの操作は 403（管理画面のふりをした別のページを止める）', async () => {
  const { server, post } = await start();
  const r = await post('/api/admin/faq', { question: 'a', answer: 'b' }, { Origin: 'https://evil.example', 'X-Admin': '1' });
  assert.equal(r.status, 403);
  const r2 = await post('/api/admin/faq', { question: 'a', answer: 'b' }, {});
  assert.equal(r2.status, 403);
  server.close();
});

test('Host が違う（DNS のすり替え）なら一覧も見せない', async () => {
  const { server, base } = await start();
  const port = new URL(base).port;
  const { request } = await import('node:http');
  const status = await new Promise<number>((resolve) => {
    request({ host: '127.0.0.1', port, path: '/api/admin/todo', headers: { Host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).end();
  });
  assert.equal(status, 403);
  server.close();
});

test('空の答えは 400', async () => {
  const { server, post } = await start();
  const r = await post('/api/admin/faq', { question: '駅から何分？', answer: '  ' });
  assert.equal(r.status, 400);
  server.close();
});

test('夜の見直しでまとめた質問は、答えられなかった質問の一覧に重ねて出さない', async () => {
  const { db, server, todo } = await start();
  const a = unknownQ(db, '駅から何分？');
  unknownQ(db, '店長の名前は？');
  addReview(db, { kind: 'unknown', title: '駅からのアクセス', detail: 'x', questionIds: [a] });
  const d = await todo();
  assert.equal(d.reviews.length, 1);
  assert.deepEqual(d.unknown.map((g) => g.question), ['店長の名前は？']);
  server.close();
});
