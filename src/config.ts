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
} as const;
