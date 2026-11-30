// 夜の見直し: 正確な AI（gpt-oss-20b）で、その日の質問を見直して「人に聞くこと」を作る
// ①答えられなかった質問を、意味の近いもの同士でまとめる ②資料に無いことを言った返事に印を付ける
// お客さんへの返事を AI が勝手に足すことはしない。資料に入るのは管理画面で人が答えたものだけ
import type { DatabaseSync } from 'node:sqlite';
import { addReview, listFaq, markReviewed, notReviewed, type QuestionRow } from './db.ts';
import type { ChatMessage } from './ai.ts';

export type AskJson = (messages: ChatMessage[]) => Promise<string>;

const BATCH = 15;

function parse<T>(text: string, key: string): T[] {
  try {
    const v = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, unknown>;
    return Array.isArray(v[key]) ? v[key] as T[] : [];
  } catch {
    return [];
  }
}

const numbered = (rows: QuestionRow[]) => rows.map((q, i) => `${i + 1}. ${q.question}`).join('\n');
const pick = (rows: QuestionRow[], nums: unknown): QuestionRow[] =>
  (Array.isArray(nums) ? nums : []).map((n) => rows[Number(n) - 1]).filter((q): q is QuestionRow => Boolean(q));

/** ① 答えられなかった質問をまとめ、お店の人への質問を下書きする */
export async function groupUnknownQuestions(ask: AskJson, rows: QuestionRow[]): Promise<{ title: string; ask: string; ids: number[] }[]> {
  if (!rows.length) return [];
  const text = await ask([
    { role: 'system', content: 'あなたはお店のチャットの記録を整理する係です。必ず JSON だけを返してください。' },
    { role: 'user', content: `お店のチャットで「資料に無い」と答えた質問です。同じことを聞いている質問を1つのまとまりにしてください。まとめてよいのは、お店の人が1つの答えを書けば全部に答えられる質問だけです。答えの中身が違う質問（例: グルテンフリーとお子様メニュー）は、話題が近くても別のまとまりにしてください。迷ったら分けてください。\n各まとまりに、代表の質問（title）と、答えを書いてもらうためにお店の人へ聞く一文（ask）を付けてください。\n次の形で返してください: {"groups":[{"title":"代表の質問","ask":"お店の人への質問","numbers":[1,3]}]}\n\n${numbered(rows)}` },
  ]);
  const groups = parse<{ title?: string; ask?: string; numbers?: unknown }>(text, 'groups');
  const used = new Set<number>();
  const out = groups.map((g) => {
    const qs = pick(rows, g.numbers).filter((q) => !used.has(q.id));
    qs.forEach((q) => used.add(q.id));
    return { title: String(g.title || qs[0]?.question || '').slice(0, 200), ask: String(g.ask || '').slice(0, 300), ids: qs.map((q) => q.id) };
  }).filter((g) => g.ids.length && g.title);
  // AI がまとめ漏らした質問も、1つずつ並べる（落とさない）
  for (const q of rows) if (!used.has(q.id)) out.push({ title: q.question, ask: '', ids: [q.id] });
  return out;
}

/** ② 資料に無いことを言っていないか確かめる */
export async function findUnsupported(ask: AskJson, doc: string, rows: QuestionRow[]): Promise<{ id: number; reason: string }[]> {
  if (!rows.length) return [];
  const list = rows.map((q, i) => `${i + 1}. 質問: ${q.question}\n   答え: ${q.answer.replace(/\s+/g, ' ')}`).join('\n');
  const text = await ask([
    { role: 'system', content: 'あなたはお店のチャットの答えを確かめる係です。必ず JSON だけを返してください。' },
    { role: 'user', content: `下の「資料」だけを正しいものとして、チャットの答えに資料に書いていない事実（推測・作り話）が入っていないか確かめてください。\n入っている答えだけを、番号と理由（どこが資料に無いか）で返してください。問題が無ければ空にしてください。\n次の形で返してください: {"problems":[{"number":2,"reason":"資料に無い○○を言っている"}]}\n\n## 資料\n${doc}\n\n## チャットの答え\n${list}` },
  ]);
  return parse<{ number?: unknown; reason?: unknown }>(text, 'problems')
    .map((p) => ({ q: rows[Number(p.number) - 1], reason: String(p.reason ?? '').slice(0, 300) }))
    .filter((p): p is { q: QuestionRow; reason: string } => Boolean(p.q) && Boolean(p.reason))
    .map((p) => ({ id: p.q.id, reason: p.reason }));
}

/** 見直しを1回流す。結果は reviews に入り、管理画面の「夜の見直しで見つかったこと」に並ぶ */
export async function runReview(db: DatabaseSync, doc: string, ask: AskJson): Promise<{ checked: number; groups: number; unsupported: number }> {
  const rows = notReviewed(db);
  const faqDoc = doc + (listFaq(db).length ? '\n\n## よくある質問（お店の人が答えたもの）\n' + listFaq(db).map((f) => `- ${f.question}: ${f.answer}`).join('\n') : '');
  const unknown = rows.filter((q) => q.unknown === 1 && q.handled === 0);
  // 「資料に無い」と言った返事も、前半で推測を言っていることがある（例: カフェオレは牛乳を…。他は資料にない）ので全部確かめる
  const answered = rows;

  let groups = 0;
  for (let i = 0; i < unknown.length; i += BATCH * 2) {
    for (const g of await groupUnknownQuestions(ask, unknown.slice(i, i + BATCH * 2))) {
      addReview(db, { kind: 'unknown', title: g.title, detail: g.ask || 'お客さんへの答えを書いてください', questionIds: g.ids });
      groups++;
    }
  }
  let unsupported = 0;
  for (let i = 0; i < answered.length; i += BATCH) {
    const batch = answered.slice(i, i + BATCH);
    for (const p of await findUnsupported(ask, faqDoc, batch)) {
      const q = batch.find((r) => r.id === p.id);
      if (!q) continue;
      addReview(db, { kind: 'unsupported', title: q.question, detail: `チャットの答え: ${q.answer.replace(/\s+/g, ' ')}\n気になる所: ${p.reason}`, questionIds: [q.id] });
      unsupported++;
    }
  }
  markReviewed(db, rows.map((q) => q.id));
  return { checked: rows.length, groups, unsupported };
}
