// 管理画面（このパソコンの中だけ）。答えられなかった質問を人に聞き、答えを「よくある質問」に足す
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { CONFIG, ROOT } from './config.ts';
import {
  addBlockedWord, addFaq, closeReview, deleteFaq, listBlockedWords, listFaq, markHandled, openReviews, openUnknownQuestions,
} from './db.ts';
import { normalizeQuestion } from './rules.ts';
import { foreignContacts } from './pii.ts';
import { foreignStats } from './chat-server.ts';
import { buildQaPage } from './qa-page.ts';
import { ADMIN_HEADERS, BadRequest, readJson, sendJson, serveFile } from './http-util.ts';

/** 答えられなかった質問を、同じ形の質問ごとにまとめる（夜の見直しの前でも並ぶように） */
export function groupUnknown(db: DatabaseSync) {
  const groups = new Map<string, { question: string; count: number; ids: number[]; lastAt: string; answers: string[] }>();
  // 夜の見直しがまとめて「見つかったこと」に並べた質問は、ここには重ねて出さない
  const inReview = new Set(openReviews(db).flatMap((r) => JSON.parse(r.question_ids) as number[]));
  for (const q of openUnknownQuestions(db).filter((r) => !inReview.has(r.id))) {
    const key = normalizeQuestion(q.question);
    const g = groups.get(key) ?? { question: q.question, count: 0, ids: [], lastAt: q.at, answers: [] };
    groups.set(key, { ...g, count: g.count + 1, ids: [...g.ids, q.id], lastAt: q.at, answers: g.answers.length < 1 ? [q.answer] : g.answers });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

const text = (v: unknown, max: number): string => {
  const s = String(v ?? '').trim();
  if (!s) throw new BadRequest('空です');
  if (s.length > max) throw new BadRequest(`${max}字までです`);
  return s;
};
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);

/** よそのページから管理画面の操作を送らせない（Host と Origin をこの画面だけに限る） */
export function isFromAdminPage(req: IncomingMessage, port: number): boolean {
  const okHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const host = req.headers.host ?? '';
  if (!okHosts.includes(host)) return false;
  if (req.method === 'GET') return true;
  const origin = req.headers.origin;
  return typeof origin === 'string' && okHosts.some((h) => origin === `http://${h}`) && req.headers['x-admin'] === '1';
}

export function createAdminHandler(deps: { db: DatabaseSync; port?: number }) {
  const { db } = deps;
  const port = deps.port ?? CONFIG.adminPort;

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    if (req.method === 'GET' && path === '/api/admin/todo') {
      // まとめた元の質問（お客さんの文）も一緒に返す。管理画面では読むためだけに表示する
      const text = (id: number) => (db.prepare('SELECT question FROM questions WHERE id = ?').get(id) as { question: string } | undefined)?.question ?? '';
      const reviews = openReviews(db).map((r) => ({ ...r, questions: (JSON.parse(r.question_ids) as number[]).map(text).filter(Boolean) }));
      sendJson(res, 200, { reviews, unknown: groupUnknown(db), faq: listFaq(db), blocked: listBlockedWords(db), maxFaqQuestionChars: CONFIG.maxFaqQuestionChars, droppedFlags: foreignStats.dropped, chatPort: CONFIG.chatPort });
      return;
    }
    if (req.method === 'POST' && path === '/api/admin/qa-page') {
      // POST にして Origin と X-Admin を見る（よそのサイトから勝手に書き出させない）
      // お店のホームページが別の場所にあるとき用に、ご案内と Q&A のページを1枚の HTML で書き出す
      res.writeHead(200, { ...ADMIN_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'attachment; filename="qa.html"', 'Cache-Control': 'no-store' });
      res.end(buildQaPage(readFileSync(CONFIG.docPath, 'utf8'), listFaq(db)));
      return;
    }
    if (req.method !== 'POST') throw new BadRequest('POST で送ってください');
    const b = await readJson(req);
    if (path === '/api/admin/faq') {
      const question = text(b.question, CONFIG.maxFaqQuestionChars);
      const answer = text(b.answer, 500);
      // 資料に無い電話番号・URL は入れさせない（お客さんの文や AI の下書きから写してしまうのを止める）
      if (foreignContacts(question + answer, readFileSync(CONFIG.docPath, 'utf8')).length) {
        throw new BadRequest('資料に無い電話番号か URL が入っています。お店の番号なら、先に資料に書いてください');
      }
      const id = addFaq(db, question, answer);
      markHandled(db, ids(b.questionIds));
      if (b.reviewId) closeReview(db, Number(b.reviewId), 'answered');
      sendJson(res, 200, { ok: true, id });
    } else if (path === '/api/admin/block') {
      addBlockedWord(db, text(b.word, 30));
      markHandled(db, ids(b.questionIds));
      if (b.reviewId) closeReview(db, Number(b.reviewId), 'blocked');
      sendJson(res, 200, { ok: true });
    } else if (path === '/api/admin/dismiss') {
      markHandled(db, ids(b.questionIds));
      if (b.reviewId) closeReview(db, Number(b.reviewId), 'dismissed');
      sendJson(res, 200, { ok: true });
    } else if (path === '/api/admin/faq/delete') {
      deleteFaq(db, Number(b.id));
      sendJson(res, 200, { ok: true });
    } else {
      sendJson(res, 404, { error: 'ありません' });
    }
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      if (!isFromAdminPage(req, port)) {
        sendJson(res, 403, { error: 'この画面の外からは使えません' });
        return;
      }
      const path = (req.url ?? '/').split('?')[0];
      if (path.startsWith('/api/admin/')) await api(req, res, path);
      else if (req.method === 'GET') serveFile(res, join(ROOT, 'admin'), path, ADMIN_HEADERS);
      else res.writeHead(405, ADMIN_HEADERS).end();
    } catch (e) {
      if (e instanceof BadRequest) sendJson(res, 400, { error: e.message });
      else sendJson(res, 500, { error: '管理画面でエラーが起きました' });
    }
  };
}
