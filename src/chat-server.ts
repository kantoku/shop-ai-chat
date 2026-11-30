// お客さん向け。トンネルで外に出すのはこのサーバーだけ
//   POST /api/chat   チャット（返事を1文字ずつ流す）。お店の今あるサイトからも呼べる（CONFIG.allowedOrigins）
//   GET  /api/faq    お店の人が答えたよくある質問（JSON）。今あるサイトの Q&A に使う
//   GET  /api/info   お店の資料のうち公開する節（JSON）
//   GET  /widget.js  今あるサイトに貼るチャットの部品。GET /faq.js は Q&A の部品
//   GET  /qa.html    ご案内と Q&A のページ
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { CONFIG, ROOT } from './config.ts';
import { listBlockedWords, listFaq, saveQuestion } from './db.ts';
import { FIXED_REPLY, buildSystemPrompt, isUnknownAnswer, needsFixedReply } from './rules.ts';
import { foreignContacts } from './pii.ts';
import { buildQaPage, parseDoc } from './qa-page.ts';
import type { ChatMessage } from './ai.ts';
import { BadRequest, PUBLIC_HEADERS, clientKey, makeRateLimiter, readJson, serveFile, viaTunnel } from './http-util.ts';

export type AskAi = (messages: ChatMessage[], onPiece: (s: string) => void, signal: AbortSignal) => Promise<{ text: string; firstMs: number | null; totalMs: number }>;

const DOWN_REPLY = 'ただいまチャットが使えません。お手数ですが、お電話でおたずねください。';
const BUSY_REPLY = '少し時間をおいてから、もう一度お聞きください。';

export interface ChatLimits { perMinute: number; perMinuteTotal: number; maxConcurrent: number; allowLoadTest: boolean; allowedOrigins: readonly string[]; publicHosts: readonly string[] }

/** このサーバー自身のページから来たか（Origin がこのサーバーの URL） */
function sameOrigin(req: IncomingMessage, origin: string): boolean {
  const host = req.headers.host ?? '';
  return origin === `http://${host}` || origin === `https://${host}`;
}

export function createChatHandler(deps: { db: DatabaseSync; doc: () => string; ask: AskAi; limits?: Partial<ChatLimits> }) {
  const limits: ChatLimits = {
    perMinute: CONFIG.perMinutePerIp, perMinuteTotal: CONFIG.perMinuteTotal, maxConcurrent: CONFIG.maxConcurrent,
    allowLoadTest: CONFIG.allowLoadTest, allowedOrigins: CONFIG.allowedOrigins, publicHosts: CONFIG.publicHosts,
    ...deps.limits,
  };
  const allowPerson = makeRateLimiter(limits.perMinute);
  const allowTotal = makeRateLimiter(limits.perMinuteTotal);
  let inFlight = 0;

  /** チャットを呼んでよいページか。Origin が無い（ブラウザ以外）・このサーバーのページ・許したサイトだけ */
  function chatCors(req: IncomingMessage): { ok: boolean; headers: Record<string, string> } {
    const origin = req.headers.origin;
    // トンネル経由（外から）で Origin が無いのは、ブラウザではなくよそのサーバーからの中継。断る
    if (typeof origin !== 'string') return { ok: !viaTunnel(req), headers: {} };
    if (sameOrigin(req, origin)) return { ok: true, headers: {} };
    if (!limits.allowedOrigins.includes(origin)) return { ok: false, headers: {} };
    return { ok: true, headers: { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } };
  }

  async function chat(req: IncomingMessage, res: ServerResponse, cors: Record<string, string>): Promise<void> {
    const body = await readJson(req);
    const question = String(body.message ?? '').trim().slice(0, CONFIG.maxQuestionChars);
    // 試しの印は、起動するときに許したときだけ・トンネル経由でないときだけ受ける（外から回数の制限を外させない）
    const test = limits.allowLoadTest && !viaTunnel(req) && req.headers['x-load-test'] === '1';
    res.writeHead(200, { ...PUBLIC_HEADERS, ...cors, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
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
      const r = await deps.ask([{ role: 'system', content: buildSystemPrompt(doc, faq) }, { role: 'user', content: question }], (p) => res.write(p), abort.signal);
      res.end();
      // 資料に無い電話番号・URL を AI が言ったら、管理画面で見られるように印を付ける（流しながら送るので差し替えはできない）
      const flagged = foreignContacts(r.text, doc + JSON.stringify(faq)).length > 0;
      saveQuestion(deps.db, { question, answer: r.text, answeredBy: 'ai', unknown: isUnknownAnswer(r.text), flagged, firstMs: r.firstMs, totalMs: r.totalMs, test });
    } catch (e) {
      if (abort.signal.aborted) return;
      res.end(DOWN_REPLY);
      saveQuestion(deps.db, { question, answer: `（エラー）${String(e)}`.slice(0, 500), answeredBy: 'error', unknown: false, test });
    } finally {
      inFlight--;
    }
  }

  /** 公開してよい読み取りの API（よくある質問・お店の案内）。どのサイトからでも読める */
  function publicJson(res: ServerResponse, body: unknown): void {
    res.writeHead(200, { ...PUBLIC_HEADERS, 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' });
    res.end(JSON.stringify(body));
  }

  /** PUBLIC_HOSTS を決めたときは、そのホストと 127.0.0.1・localhost 以外を断る（DNS rebinding よけ） */
  function hostOk(req: IncomingMessage): boolean {
    if (!limits.publicHosts.length) return true;
    const host = (req.headers.host ?? '').toLowerCase();
    const name = host.replace(/:\d+$/, '');
    return name === '127.0.0.1' || name === 'localhost' || limits.publicHosts.includes(name);
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      if (!hostOk(req)) {
        res.writeHead(403, { ...PUBLIC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }).end('このホスト名では使えません');
        return;
      }
      const path = (req.url ?? '/').split('?')[0];
      if (path === '/api/chat') {
        const cors = chatCors(req);
        if (!cors.ok) {
          res.writeHead(403, { ...PUBLIC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }).end('このサイトからは使えません');
        } else if (req.method === 'OPTIONS') {
          res.writeHead(204, { ...cors.headers, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' }).end();
        } else if (req.method === 'POST') {
          await chat(req, res, cors.headers);
        } else {
          res.writeHead(405, PUBLIC_HEADERS).end();
        }
      } else if (req.method === 'GET' && path === '/api/faq') {
        publicJson(res, listFaq(deps.db).map((f) => ({ question: f.question, answer: f.answer })));
      } else if (req.method === 'GET' && path === '/api/info') {
        publicJson(res, { shopName: CONFIG.shopName, sections: parseDoc(deps.doc()) });
      } else if (req.method === 'GET' && path === '/qa.html') {
        res.writeHead(200, { ...PUBLIC_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(buildQaPage(deps.doc(), listFaq(deps.db)));
      } else if (req.method === 'GET') {
        serveFile(res, join(ROOT, 'public'), req.url ?? '/', PUBLIC_HEADERS);
      } else {
        res.writeHead(405, PUBLIC_HEADERS).end();
      }
    } catch (e) {
      if (!res.headersSent) res.writeHead(e instanceof BadRequest ? 400 : 500, { ...PUBLIC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(e instanceof BadRequest ? e.message : DOWN_REPLY);
    }
  };
}
