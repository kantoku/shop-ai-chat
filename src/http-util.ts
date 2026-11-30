// 2つのサーバーで使う小さな道具（本文を読む・ファイルを返す・回数の制限）
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

export class BadRequest extends Error {}

export async function readJson(req: IncomingMessage, limit = 4000): Promise<Record<string, unknown>> {
  let s = '';
  for await (const c of req) {
    s += c;
    if (s.length > limit) throw new BadRequest('送られた中身が長すぎます');
  }
  try {
    const v = JSON.parse(s || '{}');
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new BadRequest('形が違います');
    return v as Record<string, unknown>;
  } catch (e) {
    if (e instanceof BadRequest) throw e;
    throw new BadRequest('JSON として読めません');
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** dir の中のファイルだけを返す（外へ出る道は 404） */
export function serveFile(res: ServerResponse, dir: string, urlPath: string): void {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const base = resolve(dir);
  const full = resolve(join(base, rel));
  if (!(full === base || full.startsWith(base + sep)) || !existsSync(full)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('ありません');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(full)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
  res.end(readFileSync(full));
}

/** 1分あたりの回数の制限（覚えるのはメモリだけ。再起動で消えてよい） */
export function makeRateLimiter(perMinute: number) {
  const hits = new Map<string, number[]>();
  return (key: string, nowMs = Date.now()): boolean => {
    const recent = (hits.get(key) ?? []).filter((t) => nowMs - t < 60_000);
    if (recent.length >= perMinute) {
      hits.set(key, recent);
      return false;
    }
    hits.set(key, [...recent, nowMs]);
    if (hits.size > 10_000) hits.clear();
    return true;
  };
}

/** お客さんの IP。Cloudflare 経由なら CF-Connecting-IP */
export function clientKey(req: IncomingMessage): string {
  const cf = req.headers['cf-connecting-ip'];
  return (Array.isArray(cf) ? cf[0] : cf) ?? req.socket.remoteAddress ?? 'unknown';
}
