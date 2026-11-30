import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, addFaq } from './db.ts';
import { buildQaPage, parseDoc } from './qa-page.ts';
import { createChatHandler } from './chat-server.ts';
import { createAdminHandler } from './admin-server.ts';

const DOC = '# お店\n## 基本\n- 営業時間: 8:00〜18:00\n- 定休日: 水曜日\n\n## メニュー\n- ブレンド 480円\n- モーニング（8:00〜10:30）: ドリンク代＋150円\n';

test('資料の見出しと項目を、ご案内の節に分ける', () => {
  assert.deepEqual(parseDoc(DOC), [
    { title: '基本', items: [{ label: '営業時間', text: '8:00〜18:00' }, { label: '定休日', text: '水曜日' }] },
    { title: 'メニュー', items: [{ label: '', text: 'ブレンド 480円' }, { label: 'モーニング（8:00〜10:30）', text: 'ドリンク代＋150円' }] },
  ]);
});

test('Q&A のページは、よくある質問の字を全部エスケープし、FAQPage の JSON からも抜け出せない', () => {
  const html = buildQaPage(DOC, [{ id: 1, question: '<script>alert(1)</script>', answer: 'a</script><b>x', created_at: '' }]);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? '';
  assert.doesNotMatch(ld, /<\/script>/i);
  assert.equal(JSON.parse(ld).mainEntity[0].acceptedAnswer.text, 'a</script><b>x');
});

test('チャットの /qa.html は、答えを足すとすぐ変わる', async () => {
  const db = openDb(':memory:');
  const server = createServer(createChatHandler({ db, doc: () => DOC, ask: async () => ({ text: '', firstMs: 0, totalMs: 0 }) }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/qa.html`;
  assert.match(await (await fetch(url)).text(), /まだありません/);
  addFaq(db, '駅から何分ですか', '歩いて8分です。');
  const html = await (await fetch(url)).text();
  assert.match(html, /駅から何分ですか/);
  assert.match(html, /営業時間/);
  server.close();
});

test('管理画面から HTML を書き出せる（ダウンロード）', async () => {
  const db = openDb(':memory:');
  addFaq(db, '駅から何分ですか', '歩いて8分です。');
  let port = 0;
  const server = createServer((req, res) => createAdminHandler({ db, port })(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(`${base}/api/admin/qa-page`)).status, 400); // GET では書き出さない
  assert.equal((await fetch(`${base}/api/admin/qa-page`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', 'X-Admin': '1' }, body: '{}' })).status, 403);
  const r = await fetch(`${base}/api/admin/qa-page`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Admin': '1' }, body: '{}' });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition') ?? '', /attachment/);
  assert.match(await r.text(), /歩いて8分です。/);
  server.close();
});

test('ご案内のページには、決めた節だけを出す（小見出しの下・コードの囲みの中・ほかの節・アレルギーの中身は出さない）', () => {
  const doc = [
    '## 基本', '- 営業時間: 8:00〜18:00', '### スタッフ向け', '- 仕入れ先の電話: 090-1111-2222',
    '## AI にだけ', '- 言わないで: 店長は休み',
    '## その他', '```', '- コードの中: 秘密', '```', '- アレルギー: たまごサンドに卵', '- 電源: カウンターのみ',
  ].join('\n');
  const html = buildQaPage(doc, []);
  for (const hidden of ['仕入れ先', '090-1111-2222', '店長は休み', 'コードの中', 'たまごサンドに卵']) assert.doesNotMatch(html, new RegExp(hidden), hidden);
  assert.match(html, /営業時間/);
  assert.match(html, /お店でスタッフにおたずねください/);
  assert.match(html, /カウンターのみ/);
});

test('公開する節は名前で見る。「基本（スタッフ向けメモ）」のような節は出さない', () => {
  const doc = ['## 基本', '- 営業時間: 8:00〜18:00', '## 基本（スタッフ向けメモ）', '- 合言葉: ひみつ', '## メニュー（税込）', '- ブレンド 480円', '## 予約の断り方', '- 常連以外: 断る'].join('\n');
  const html = buildQaPage(doc, []);
  assert.match(html, /営業時間/);
  assert.match(html, /ブレンド 480円/);
  for (const hidden of ['合言葉', 'ひみつ', '常連以外']) assert.doesNotMatch(html, new RegExp(hidden), hidden);
});
