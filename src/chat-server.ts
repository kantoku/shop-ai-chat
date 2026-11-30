// お客さん向け: チャットのページと /api/chat。トンネルで外に出すのはこのサーバーだけ
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { CONFIG, ROOT } from './config.ts';
import { listBlockedWords, listFaq, saveQuestion } from './db.ts';
import { FIXED_REPLY, buildSystemPrompt, isUnknownAnswer, needsFixedReply } from './rules.ts';
import type { ChatMessage } from './ai.ts';
import { BadRequest, PUBLIC_HEADERS, clientKey, makeRateLimiter, readJson, serveFile, viaTunnel } from './http-util.ts';

export type AskAi = (messages: ChatMessage[], onPiece: (s: string) => void, signal: AbortSignal) => Promise<{ text: string; firstMs: number | null; totalMs: number }>;

const DOWN_REPLY = 'ただいまチャットが使えません。お手数ですが、お電話でおたずねください。';
const BUSY_REPLY = '少し時間をおいてから、もう一度お聞きください。';

export interface ChatLimits { perMinute: number; perMinuteTotal: number; maxConcurrent: number; allowLoadTest: boolean }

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
    if (!test && (!allowPerson(clientKey(req)) || !allowTotal('all'))) {
      res.end(BUSY_REPLY);
      return;
    }
    if (needsFixedReply(question, listBlockedWords(deps.db))) {
      res.end(FIXED_REPLY);
      saveQuestion(deps.db, { question, answer: FIXED_REPLY, answeredBy: 'fixed', unknown: false, test });
      return;
    }
    if (inFlight >= limits.maxConcurrent) {
      res.end(BUSY_REPLY);
      return;
    }
    inFlight++;
    // お客さんが途中で閉じたら、AI への問い合わせも止める（グラボを無駄に使わない）
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    try {
      const system = buildSystemPrompt(deps.doc(), listFaq(deps.db));
      const r = await deps.ask([{ role: 'system', content: system }, { role: 'user', content: question }], (p) => res.write(p), abort.signal);
      res.end();
      saveQuestion(deps.db, { question, answer: r.text, answeredBy: 'ai', unknown: isUnknownAnswer(r.text), firstMs: r.firstMs, totalMs: r.totalMs, test });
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
      else if (req.method === 'GET') serveFile(res, join(ROOT, 'public'), req.url ?? '/', PUBLIC_HEADERS);
      else res.writeHead(405, PUBLIC_HEADERS).end();
    } catch (e) {
      if (!res.headersSent) res.writeHead(e instanceof BadRequest ? 400 : 500, { ...PUBLIC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(e instanceof BadRequest ? e.message : DOWN_REPLY);
    }
  };
}
