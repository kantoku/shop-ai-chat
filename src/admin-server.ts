// 管理画面（このパソコンの中だけ）。答えられなかった質問にお店の人が答え（補足し）、「よくある質問」に足す。
// 足した答えは、チャットにも、ご案内と Q&A のページにも、今あるサイト向けの API（/api/faq）にも、すぐ出る
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { CONFIG, ROOT } from './config.ts';
import {
  addBlockedWord, addFaq, countFlaggedAnswers, deleteFaq, listBlockedWords, listFaq, markHandled, openFlaggedAnswers, openUnknownQuestions,
} from './db.ts';
import { normalizeQuestion } from './rules.ts';
import { foreignContacts } from './pii.ts';
import { buildQaPage } from './qa-page.ts';
import { ADMIN_HEADERS, BadRequest, readJson, sendJson, serveFile } from './http-util.ts';

export interface UnknownGroup { question: string; count: number; ids: number[]; lastAt: string; answers: string[] }

/** 答えられなかった質問を、同じ形の質問ごとにまとめる（AI は使わない。空白や？の違いだけをまとめる） */
export function groupUnknown(db: DatabaseSync): UnknownGroup[] {
  const groups = new Map<string, UnknownGroup>();
  for (const q of openUnknownQuestions(db)) {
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
      const flagged = openFlaggedAnswers(db).map((q) => ({ id: q.id, question: q.question, answer: q.answer, at: q.at }));
      sendJson(res, 200, {
        unknown: groupUnknown(db), flagged, flaggedTotal: countFlaggedAnswers(db), faq: listFaq(db), blocked: listBlockedWords(db),
        maxFaqQuestionChars: CONFIG.maxFaqQuestionChars, chatPort: CONFIG.chatPort,
      });
      return;
    }
    if (req.method !== 'POST') throw new BadRequest('POST で送ってください');
    if (path === '/api/admin/qa-page') {
      // POST にして Origin と X-Admin を見る（よそのサイトから勝手に書き出させない）
      res.writeHead(200, { ...ADMIN_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'attachment; filename="qa.html"', 'Cache-Control': 'no-store' });
      res.end(buildQaPage(readFileSync(CONFIG.docPath, 'utf8'), listFaq(db)));
      return;
    }
    const b = await readJson(req);
    if (path === '/api/admin/faq') {
      const question = text(b.question, CONFIG.maxFaqQuestionChars);
      const answer = text(b.answer, 500);
      // 資料に無い電話番号・URL は入れさせない（お客さんの文や AI の返事から写してしまうのを止める）
      if (foreignContacts(question + answer, readFileSync(CONFIG.docPath, 'utf8')).length) {
        throw new BadRequest('資料に無い電話番号か URL が入っています。お店の番号なら、先に資料に書いてください');
      }
      const id = addFaq(db, question, answer);
      markHandled(db, ids(b.questionIds));
      sendJson(res, 200, { ok: true, id });
    } else if (path === '/api/admin/block') {
      addBlockedWord(db, text(b.word, 30));
      markHandled(db, ids(b.questionIds));
      sendJson(res, 200, { ok: true });
    } else if (path === '/api/admin/dismiss') {
      markHandled(db, ids(b.questionIds));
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
