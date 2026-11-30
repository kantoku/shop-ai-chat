// 起動: node src/main.ts → チャット http://127.0.0.1:8792 ・管理画面 http://127.0.0.1:8793
// 手元の AI（llama-server）は別に起動しておく（README は CLAUDE.md の「よく使うコマンド」）
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { CONFIG } from './config.ts';
import { openDb, purgeOld } from './db.ts';
import { streamChat } from './ai.ts';
import { createChatHandler } from './chat-server.ts';
import { createAdminHandler } from './admin-server.ts';

const db = openDb(CONFIG.dbPath);
if (CONFIG.allowLoadTest) console.warn('⚠ ALLOW_LOAD_TEST=1: 試しの印（X-Load-Test）を受けます。お店で使うときは付けないでください');
// 古い記録は残さない（起動するたびと、毎日1回）
purgeOld(db, CONFIG.keepDays);
setInterval(() => purgeOld(db, CONFIG.keepDays), 24 * 60 * 60 * 1000).unref();
// 資料は質問のたびに読み直す（お店の人が書き換えたら、すぐ効くように）
const doc = () => readFileSync(CONFIG.docPath, 'utf8');

const chatServer = createServer(createChatHandler({ db, doc, ask: (m, onPiece, signal) => streamChat(CONFIG.aiUrl, m, onPiece, signal) }));
// 遅い接続で居座らせない
chatServer.requestTimeout = 30_000;
chatServer.headersTimeout = 15_000;
chatServer.listen(CONFIG.chatPort, '127.0.0.1', () => console.log(`チャット http://127.0.0.1:${CONFIG.chatPort}`));
createServer(createAdminHandler({ db }))
  .listen(CONFIG.adminPort, '127.0.0.1', () => console.log(`管理画面 http://127.0.0.1:${CONFIG.adminPort}（このパソコンの中だけ）`));
