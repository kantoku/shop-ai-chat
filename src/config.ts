// 設定の真値（ポート・場所・AI の入口・お店の名前）。数字や場所はここ以外に書かない
import { join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..');

export const CONFIG = {
  shopName: '喫茶しろねこ',
  shopPhone: '000-000-0000',
  /** お客さん向け（チャットのページと /api/chat）。トンネルで外に出すのはこちらだけ */
  chatPort: Number(process.env.CHAT_PORT ?? 8792),
  /** 管理画面。このパソコンの中だけ（127.0.0.1）で開く。トンネルに載せない */
  adminPort: Number(process.env.ADMIN_PORT ?? 8793),
  /** 手元の AI（llama-server）の入口 */
  aiUrl: process.env.AI_URL ?? 'http://127.0.0.1:8091/v1/chat/completions',
  docPath: join(ROOT, '資料', '喫茶しろねこ.md'),
  dbPath: process.env.DB_PATH ?? join(ROOT, 'data', 'chat.sqlite'),
  /** 1つの質問の長さの上限（字） */
  maxQuestionChars: 300,
  /** 1人（IP）あたり1分に受ける質問の数 */
  perMinutePerIp: Number(process.env.PER_MINUTE_PER_IP ?? 20),
  /** AI に同時に回す質問の数。超えたら「少し時間をおいて」と返す（測った値: 8人同時でも書き出し約1.2秒） */
  maxConcurrent: Number(process.env.MAX_CONCURRENT ?? 8),
  /** 全体で1分に受ける質問の数（測った上限は約200件。余裕を見て半分） */
  perMinuteTotal: Number(process.env.PER_MINUTE_TOTAL ?? 100),
  /** 負荷の試しの印（X-Load-Test）を受けるか。起動するときに ALLOW_LOAD_TEST=1 のときだけ。トンネル経由では受けない */
  allowLoadTest: process.env.ALLOW_LOAD_TEST === '1',
  /** 記録を残す日数（それより古い質問は消す） */
  keepDays: Number(process.env.KEEP_DAYS ?? 90),
  /** よくある質問の「質問」の長さの上限（お客さんの長い文がそのまま入らないように） */
  maxFaqQuestionChars: 80,
  /** ご案内のページに出す資料の見出し（`## ` の名前。かっこ書きは外して比べる）。ここに無い節・小見出し（###）の下・コードの囲みの中は出さない */
  publicSections: ['基本', 'メニュー', '予約', '支払い', 'その他'],
  /** トンネルで外から使うときのホスト名（例: chat.example.jp）。カンマ区切り。決めたら、それと 127.0.0.1・localhost 以外の Host は断る（DNS rebinding よけ） */
  publicHosts: (process.env.PUBLIC_HOSTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  /** チャットの API（/api/chat）を呼んでよい、お店の今あるサイト（例: https://www.example.jp）。カンマ区切り。
   *  ここに無いサイトのページからは、お客さんのブラウザがチャットを呼べない（よそのサイトに勝手に付けさせない） */
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
} as const;
