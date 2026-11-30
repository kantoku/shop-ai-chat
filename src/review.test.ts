import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, saveQuestion, openReviews, notReviewed } from './db.ts';
import { runReview, type AskJson } from './review.ts';

const UNK = 'その件は資料にないため、お店にお電話でご確認ください';

test('答えられなかった質問をまとめ、まとめ漏れも落とさず、見直し済みにする', async () => {
  const db = openDb(':memory:');
  saveQuestion(db, { question: '駅から何分？', answer: UNK, answeredBy: 'ai', unknown: true });
  saveQuestion(db, { question: '最寄り駅から歩ける？', answer: UNK, answeredBy: 'ai', unknown: true });
  saveQuestion(db, { question: '店長の名前は？', answer: UNK, answeredBy: 'ai', unknown: true });
  const ask: AskJson = async (m) => m[1].content.includes('同じことを聞いている')
    ? '{"groups":[{"title":"駅から何分？","ask":"最寄り駅から歩いて何分ですか？","numbers":[1,2]}]}'
    : '{"problems":[]}';
  const r = await runReview(db, '資料', ask);
  assert.equal(r.groups, 2); // まとめた1つ＋まとめ漏れの「店長の名前」
  const rv = openReviews(db);
  assert.deepEqual(JSON.parse(rv[0].question_ids), [1, 2]);
  assert.equal(rv[0].detail, 'AI の下書き: 最寄り駅から歩いて何分ですか？');
  assert.equal(rv[0].title, '駅から何分？'); // 代表はお客さんの元の質問
  assert.equal(notReviewed(db).length, 0);
});

test('資料に無いことを言った返事に印を付ける', async () => {
  const db = openDb(':memory:');
  saveQuestion(db, { question: '牛乳のメニューは？', answer: 'カフェオレです', answeredBy: 'ai', unknown: false });
  saveQuestion(db, { question: '何時まで？', answer: '18時までです', answeredBy: 'ai', unknown: false });
  const ask: AskJson = async (m) => m[1].content.includes('確かめて')
    ? '{"problems":[{"number":1,"reason":"カフェオレに牛乳とは書いていない"}]}'
    : '{"groups":[]}';
  const r = await runReview(db, '資料', ask);
  assert.equal(r.unsupported, 1);
  assert.match(openReviews(db)[0].detail, /カフェオレに牛乳/);
});

test('AI が形の崩れた返事をしても止まらない（まとめ漏れとして並ぶ）', async () => {
  const db = openDb(':memory:');
  saveQuestion(db, { question: '駅から何分？', answer: UNK, answeredBy: 'ai', unknown: true });
  const r = await runReview(db, '資料', async () => 'すみません');
  assert.equal(r.groups, 1);
});

test('試しの流しと、決まった返事は見直さない', async () => {
  const db = openDb(':memory:');
  saveQuestion(db, { question: 'a', answer: UNK, answeredBy: 'ai', unknown: true, test: true });
  saveQuestion(db, { question: 'b', answer: '決まった返事', answeredBy: 'fixed', unknown: false });
  let called = 0;
  await runReview(db, '資料', async () => { called++; return '{}'; });
  assert.equal(called, 0);
});
