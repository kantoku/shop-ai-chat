import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isUnknownAnswer, needsFixedReply, normalizeQuestion } from './rules.ts';

test('「資料に無い」のいろいろな言い方を拾う', () => {
  for (const a of [
    'その件は資料にないため、お店にお電話でご確認ください',
    'グルテンフリーのメニューについては資料に記載がないため、お電話で',
    '駅からの徒歩分については資料に明記されていないため、お電話で',
    '日替わりランチの情報は資料にございませんので、お電話で',
    '店長さんの名前は資料に 記載されていません',
  ]) assert.equal(isUnknownAnswer(a), true, a);
});

test('答えた返事は拾わない（「お電話でご確認」だけでは資料に無いとしない）', () => {
  for (const a of ['毎週水曜日は定休日です。詳しくは、お店までお電話でご確認ください。', '18時まで営業しております。']) {
    assert.equal(isUnknownAnswer(a), false, a);
  }
});

test('アレルギーと、足した言葉は決まった返事', () => {
  assert.equal(needsFixedReply('卵アレルギーです', []), true);
  assert.equal(needsFixedReply('ケーキに小麦は使っていますか', []), true);
  assert.equal(needsFixedReply('たまごサンドはありますか', []), false);
  assert.equal(needsFixedReply('予約の確定は？', ['予約の確定']), true);
});

test('同じ質問の形にそろえる', () => {
  assert.equal(normalizeQuestion('駅から 何分？'), normalizeQuestion('駅から何分'));
});
