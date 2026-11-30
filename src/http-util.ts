// 2つのサーバーで使う小さな道具（本文を読む・ファイルを返す・回数の制限・守りのヘッダー）
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

/** 守りのヘッダー。管理画面はよそのページの iframe に入れさせない（クリックジャッキング） */
export const PUBLIC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'",
} as const;
export const ADMIN_HEADERS = {
  ...PUBLIC_HEADERS,
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': `${PUBLIC_HEADERS['Content-Security-Policy']}; frame-ancestors 'none'`,
} as const;

export class BadRequest extends Error {}

export async function readJson(req: IncomingMessage, limit = 4000): Promise<Record<string, unknown>> {
  // JSON 以外は受けない（よそのページから、見に来た人のブラウザに単純な POST を送らせないため）
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) throw new BadRequest('JSON で送ってください');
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

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = ADMIN_HEADERS): void {
  res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** dir の中のファイルだけを返す（外へ出る道は 404） */
export function serveFile(res: ServerResponse, dir: string, urlPath: string, headers: Record<string, string>): void {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const base = resolve(dir);
  const full = resolve(join(base, rel));
  if (!(full === base || full.startsWith(base + sep)) || !existsSync(full)) {
    res.writeHead(404, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }).end('ありません');
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(full)] ?? 'application/octet-stream' });
  res.end(readFileSync(full));
}

/** 1分あたりの回数の制限（覚えるのはメモリだけ。再起動で消えてよい）。古いキーは期限切れだけ掃除する */
export function makeRateLimiter(perMinute: number) {
  const hits = new Map<string, number[]>();
  let lastSweep = 0;
  return (key: string, nowMs = Date.now()): boolean => {
    if (nowMs - lastSweep > 60_000) {
      for (const [k, ts] of hits) if (!ts.some((t) => nowMs - t < 60_000)) hits.delete(k);
      lastSweep = nowMs;
    }
    const recent = (hits.get(key) ?? []).filter((t) => nowMs - t < 60_000);
    if (recent.length >= perMinute) {
      hits.set(key, recent);
      return false;
    }
    hits.set(key, [...recent, nowMs]);
    return true;
  };
}

/** お客さんを見分けるキー。Cloudflare 経由なら CF-Connecting-IP。IPv6 は /56 でまとめる（家庭の回線は /56 で配られることが多く、/64 を変えながら来られても同じ人として数える） */
export function clientKey(req: IncomingMessage): string {
  const cf = req.headers['cf-connecting-ip'];
  const ip = (Array.isArray(cf) ? cf[0] : cf) ?? req.socket.remoteAddress ?? 'unknown';
  if (!ip.includes(':') || ip.startsWith('::ffff:')) return ip;
  const full = ip.split('%')[0];
  const [head, tail = ''] = full.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  const fourth = (groups[3] || '0').padStart(4, '0').slice(0, 2);
  return `${groups.slice(0, 3).join(':')}:${fourth}00::/56`;
}

/** トンネル（Cloudflare）を通って来た質問か */
export const viaTunnel = (req: IncomingMessage): boolean => Boolean(req.headers['cf-connecting-ip']);
