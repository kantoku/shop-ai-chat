// 起動: node src/main.ts → チャット http://127.0.0.1:8792 ・管理画面 http://127.0.0.1:8793
// 手元の AI（llama-server）は別に起動しておく（README は CLAUDE.md の「よく使うコマンド」）
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { CONFIG } from './config.ts';
import { openDb } from './db.ts';
import { streamChat } from './ai.ts';
import { createChatHandler } from './chat-server.ts';
import { createAdminHandler } from './admin-server.ts';

const db = openDb(CONFIG.dbPath);
// 資料は質問のたびに読み直す（お店の人が書き換えたら、すぐ効くように）
const doc = () => readFileSync(CONFIG.docPath, 'utf8');

createServer(createChatHandler({ db, doc, ask: (m, onPiece) => streamChat(CONFIG.aiUrl, m, onPiece) }))
  .listen(CONFIG.chatPort, '127.0.0.1', () => console.log(`チャット http://127.0.0.1:${CONFIG.chatPort}`));
createServer(createAdminHandler({ db }))
  .listen(CONFIG.adminPort, '127.0.0.1', () => console.log(`管理画面 http://127.0.0.1:${CONFIG.adminPort}（このパソコンの中だけ）`));
