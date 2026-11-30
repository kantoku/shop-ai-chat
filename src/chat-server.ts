// お客さん向け: チャットのページと /api/chat。トンネルで外に出すのはこのサーバーだけ
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { CONFIG, ROOT } from './config.ts';
import { addReview, listBlockedWords, listFaq, openReviews, saveQuestion } from './db.ts';
import { FIXED_REPLY, buildSystemPrompt, isUnknownAnswer, needsFixedReply, normalizeQuestion } from './rules.ts';
import { foreignContacts, maskPersonal } from './pii.ts';
import { buildQaPage } from './qa-page.ts';
import type { ChatMessage } from './ai.ts';
import { BadRequest, PUBLIC_HEADERS, clientKey, makeRateLimiter, readJson, serveFile, viaTunnel } from './http-util.ts';

export type AskAi = (messages: ChatMessage[], onPiece: (s: string) => void, signal: AbortSignal) => Promise<{ text: string; firstMs: number | null; totalMs: number }>;

const DOWN_REPLY = 'ただいまチャットが使えません。お手数ですが、お電話でおたずねください。';
const BUSY_REPLY = '少し時間をおいてから、もう一度お聞きください。';

export interface ChatLimits { perMinute: number; perMinuteTotal: number; maxConcurrent: number; allowLoadTest: boolean }

/** 資料に無い電話番号・URL を言った返事の項目。同じ質問は1つにまとめ（id は20件まで持ち、あとは数えない）、開いている項目は全部で50件まで（あふれさせない）。
 *  50件を超えて作らなかった数は dropped に足し、管理画面に出す */
export const foreignStats = { dropped: 0 };
function flagForeign(db: DatabaseSync, question: string, id: number, n: number): void {
  const title = maskPersonal(question);
  const open = openReviews(db).filter((r) => r.kind === 'unsupported');
  const same = open.find((r) => normalizeQuestion(r.title) === normalizeQuestion(title));
  if (same) {
    const ids = JSON.parse(same.question_ids) as number[];
    if (ids.length < 20) db.prepare('UPDATE reviews SET question_ids = ? WHERE id = ?').run(JSON.stringify([...ids, id]), same.id);
    return;
  }
  if (open.length >= 50) {
    foreignStats.dropped++;
    return;
  }
  addReview(db, { kind: 'unsupported', title, detail: `チャットの答えに、資料に無い電話番号・URL が入っていました（記録では伏せています）: ${n}件`, questionIds: [id] });
}

export function createChatHandler(deps: { db: DatabaseSync; doc: () => string; ask: AskAi; limits?: Partial<ChatLimits> }) {
  const limits: ChatLimits = {
    perMinute: CONFIG.perMinutePerIp, perMinuteTotal: CONFIG.perMinuteTotal, maxConcurrent: CONFIG.maxConcurrent, allowLoadTest: CONFIG.allowLoadTest,
    ...deps.limits,
  };
  const allowPerson = makeRateLimiter(limits.perMinute);
  const allowTotal = makeRateLimiter(limits.perMinuteTotal);
  let inFlight = 0;

  async function chat(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req);
    const question = String(body.message ?? '').trim().slice(0, CONFIG.maxQuestionChars);
    // 試しの印は、起動するときに許したときだけ・トンネル経由でないときだけ受ける（外から回数の制限を外させない）
    const test = limits.allowLoadTest && !viaTunnel(req) && req.headers['x-load-test'] === '1';
    res.writeHead(200, { ...PUBLIC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    if (!question) {
      res.end('');
      return;
    }
    // 試しの印があっても回数の制限は外さない（試しは起動するときに上限の数を上げる）
    if (!allowPerson(clientKey(req))) {
      res.end(BUSY_REPLY);
      return;
    }
    if (needsFixedReply(question, listBlockedWords(deps.db))) {
      res.end(FIXED_REPLY);
      saveQuestion(deps.db, { question, answer: FIXED_REPLY, answeredBy: 'fixed', unknown: false, test });
      return;
    }
    // 全体の上限は、AI を使う質問だけで数える（決まった返事で安く使い切らせない）
    if (!allowTotal('all') || inFlight >= limits.maxConcurrent) {
      res.end(BUSY_REPLY);
      return;
    }
    inFlight++;
    // お客さんが途中で閉じたら、AI への問い合わせも止める（グラボを無駄に使わない）
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    try {
      const doc = deps.doc();
      const faq = listFaq(deps.db);
      const system = buildSystemPrompt(doc, faq);
      const r = await deps.ask([{ role: 'system', content: system }, { role: 'user', content: question }], (p) => res.write(p), abort.signal);
      res.end();
      const id = saveQuestion(deps.db, { question, answer: r.text, answeredBy: 'ai', unknown: isUnknownAnswer(r.text), firstMs: r.firstMs, totalMs: r.totalMs, test });
      // 資料に無い電話番号・URL を AI が言ったら、夜を待たずに「資料に無いことを答えたかも」に並べる（流しながら送るので差し替えはできない）
      const foreign = foreignContacts(r.text, doc + JSON.stringify(faq));
      if (foreign.length && !test) flagForeign(deps.db, question, id, foreign.length);
    } catch (e) {
      if (abort.signal.aborted) return;
      res.end(DOWN_REPLY);
      saveQuestion(deps.db, { question, answer: `（エラー）${String(e)}`.slice(0, 500), answeredBy: 'error', unknown: false, test });
    } finally {
      inFlight--;
    }
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      if (req.method === 'POST' && req.url === '/api/chat') await chat(req, res);
      // ご案内と Q&A のページ（お店の資料と、人が答えたよくある質問から、開くたびに作る）
      else if (req.method === 'GET' && (req.url ?? '').split('?')[0] === '/qa.html') {
        res.writeHead(200, { ...PUBLIC_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(buildQaPage(deps.doc(), listFaq(deps.db)));
      } else if (req.method === 'GET') serveFile(res, join(ROOT, 'public'), req.url ?? '/', PUBLIC_HEADERS);
      else res.writeHead(405, PUBLIC_HEADERS).end();
    } catch (e) {
      if (!res.headersSent) res.writeHead(e instanceof BadRequest ? 400 : 500, { ...PUBLIC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(e instanceof BadRequest ? e.message : DOWN_REPLY);
    }
  };
}
