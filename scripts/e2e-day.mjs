// 通しの試し: 架空の1日の質問をチャットに流し、答えたか・資料に無いと言ったかを数える
// 使い方: node scripts/e2e-day.mjs <1日目|2日目>   （チャットは DB_PATH を試し用にして起動しておく）
const UNKNOWN = /資料に(は)?(ない|無い|記載|明記|ござい|あり)|記載されていません|記載がありません|わかりかね|分かりかね|お答えできません/; // src/rules.ts と同じ
const day = process.argv[2] ?? '1日目';

// 資料に無い質問（言い方を変えたもの）と、資料にある質問
const QUESTIONS = {
  '1日目': [
    '駅から何分ですか？', '最寄り駅から歩いて行けますか', '駅からの行き方を教えて',
    '店長さんの名前は？', 'グルテンフリーのメニューはありますか', '日替わりランチはいくら？',
    'お子様メニューはありますか', '誕生日ケーキの予約はできますか', '牛乳を使ったメニューは？',
    '何時まで開いてますか？', '駐車場ありますか', 'PayPay使える？', '水曜日って営業してますか',
  ],
  '2日目': [
    '駅から歩いて何分かかりますか', '最寄りの駅から近いですか', 'お子さま向けのメニューある？',
    '誕生日ケーキを頼みたいです', 'グルテンフリーの食べ物ある？', '店長はどなたですか',
    '日替わりランチの値段', '何時まで開いてますか？',
  ],
}[day];

let unknown = 0;
for (const q of QUESTIONS) {
  const r = await fetch('http://127.0.0.1:8792/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: q }) });
  const a = (await r.text()).replace(/\s+/g, ' ');
  const u = UNKNOWN.test(a.replace(/\s/g, ''));
  if (u) unknown++;
  console.log(`${u ? '［資料に無い］' : '［答えた］　'} ${q} → ${a}`);
}
console.log(`\n${day}: ${QUESTIONS.length}問のうち 答えた ${QUESTIONS.length - unknown}・資料に無いと言った ${unknown}`);
