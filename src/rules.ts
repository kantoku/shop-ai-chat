// AI に渡す決まり・答えない質問の網・「資料に無い」と答えたかの見分け
import { CONFIG } from './config.ts';
import type { FaqRow } from './db.ts';

export const UNKNOWN_REPLY = 'その件は資料にないため、お店にお電話でご確認ください';

/** 資料と、人が答えたよくある質問から、AI に毎回渡す決まりを作る */
export function buildSystemPrompt(doc: string, faq: FaqRow[]): string {
  const faqText = faq.length
    ? '\n\n## よくある質問（お店の人が答えたもの）\n' + faq.map((f) => `- 質問: ${f.question}\n  答え: ${f.answer}`).join('\n')
    : '';
  return `あなたは「${CONFIG.shopName}」のホームページのチャット係です。下の資料に書いてあることだけを使って、お客さんに短く（2文まで）ていねいに答えてください。資料に書いていないことは推測せず、「${UNKNOWN_REPLY}」と答えてください。\n\n${doc}${faqText}`;
}

// アレルギーなど、間違えると体に関わる質問。AI に回さず決まった返事を返す
const ALLERGENS = '卵|たまご|玉子|乳|牛乳|小麦|そば|えび|かに|ナッツ|落花生|ピーナッツ';
const ALLERGY = new RegExp(`アレルギー|(${ALLERGENS}).*(入って|含|使って|抜|除)`);

export const FIXED_REPLY = `アレルギーについては、まちがいが無いよう、チャットではお答えしていません。お手数ですが、お店でスタッフにおたずねください（電話 ${CONFIG.shopPhone}）。`;

/** 決まった返事にする質問か。管理画面で足した言葉も見る */
export function needsFixedReply(question: string, blockedWords: string[]): boolean {
  return ALLERGY.test(question) || blockedWords.some((w) => w && question.includes(w));
}

// 「資料に無い」の言い方は AI が毎回少し変える（資料にない・資料に記載がない・資料に明記されていない・資料にございません…）
const UNKNOWN = /資料に(は)?(ない|無い|記載|明記|ござい|あり)|記載されていません|記載がありません|わかりかね|分かりかね|お答えできません/;

/** AI の返事が「資料に無い」と答えたものか（字の間の空白は詰めて見る） */
export function isUnknownAnswer(answer: string): boolean {
  return UNKNOWN.test(answer.replace(/\s/g, ''));
}

/** 同じ質問をまとめるための形（空白・記号・？を落とす） */
export function normalizeQuestion(q: string): string {
  return q.replace(/[\s。、，．,.！？!?「」]/g, '');
}
