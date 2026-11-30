// 夜の見直しを1回流す: node src/cli-review.ts [正確な AI の入口]
// 正確な AI（gpt-oss-20b）は scripts/nightly.ps1 が小さい AI と入れ替えて起動する
import { readFileSync } from 'node:fs';
import { CONFIG } from './config.ts';
import { openDb } from './db.ts';
import { askOnce } from './ai.ts';
import { runReview } from './review.ts';

const url = process.argv[2] ?? 'http://127.0.0.1:8094/v1/chat/completions';
const db = openDb(CONFIG.dbPath);
const t0 = Date.now();
const r = await runReview(db, readFileSync(CONFIG.docPath, 'utf8'), (m, signal) => askOnce(url, m, signal), { maxQuestions: CONFIG.reviewMaxQuestions, maxMinutes: CONFIG.reviewMaxMinutes });
console.log(`${new Date().toISOString()} 見直した質問 ${r.checked}・まとめた質問 ${r.groups}・資料に無いことを言ったかも ${r.unsupported}・${Math.round((Date.now() - t0) / 1000)}秒${r.stopped ? `・途中で止めた（${r.reason}）。残りは次の晩` : ''}${r.duplicates ? `・同じ形の質問 ${r.duplicates}件はまとめた` : ''}${r.skipped ? `・7日より古い積み残し ${r.skipped}件は見ずに済みにした` : ''}`);
