// お客さん向け: チャットのページと /api/chat。トンネルで外に出すのはこのサーバーだけ
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { CONFIG, ROOT } from './config.ts';
import { listBlockedWords, listFaq, saveQuestion } from './db.ts';
import { FIXED_REPLY, buildSystemPrompt, isUnknownAnswer, needsFixedReply } from './rules.ts';
import type { ChatMessage } from './ai.ts';
import { BadRequest, clientKey, makeRateLimiter, readJson, serveFile } from './http-util.ts';

export type AskAi = (messages: ChatMessage[], onPiece: (s: string) => void) => Promise<{ text: string; firstMs: number | null; totalMs: number }>;

const DOWN_REPLY = 'ただいまチャットが使えません。お手数ですが、お電話でおたずねください。';
const BUSY_REPLY = '少し時間をおいてから、もう一度お聞きください。';

export function createChatHandler(deps: { db: DatabaseSync; doc: () => string; ask: AskAi; perMinute?: number }) {
  const allow = makeRateLimiter(deps.perMinute ?? CONFIG.perMinutePerIp);

  async function chat(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req);
    const question = String(body.message ?? '').trim().slice(0, CONFIG.maxQuestionChars);
    const test = req.headers['x-load-test'] === '1';
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    if (!question) {
      res.end('');
      return;
    }
    if (!test && !allow(clientKey(req))) {
      res.end(BUSY_REPLY);
      return;
    }
    if (needsFixedReply(question, listBlockedWords(deps.db))) {
      res.end(FIXED_REPLY);
      saveQuestion(deps.db, { question, answer: FIXED_REPLY, answeredBy: 'fixed', unknown: false, test });
      return;
    }
    try {
      const system = buildSystemPrompt(deps.doc(), listFaq(deps.db));
      const r = await deps.ask([{ role: 'system', content: system }, { role: 'user', content: question }], (p) => res.write(p));
      res.end();
      saveQuestion(deps.db, { question, answer: r.text, answeredBy: 'ai', unknown: isUnknownAnswer(r.text), firstMs: r.firstMs, totalMs: r.totalMs, test });
    } catch (e) {
      res.end(DOWN_REPLY);
      saveQuestion(deps.db, { question, answer: `（エラー）${String(e)}`.slice(0, 500), answeredBy: 'error', unknown: false, test });
    }
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      if (req.method === 'POST' && req.url === '/api/chat') await chat(req, res);
      else if (req.method === 'GET') serveFile(res, join(ROOT, 'public'), req.url ?? '/');
      else res.writeHead(405).end();
    } catch (e) {
      if (!res.headersSent) res.writeHead(e instanceof BadRequest ? 400 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(e instanceof BadRequest ? e.message : DOWN_REPLY);
    }
  };
}
