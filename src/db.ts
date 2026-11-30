// 記録の真値（SQLite 1つ）。質問・よくある質問（人が答えたもの）・答えない言葉・夜の見直しの結果
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { maskPersonal } from './pii.ts';

export { maskPersonal };

export type AnsweredBy = 'ai' | 'fixed' | 'error';

export interface QuestionRow {
  id: number;
  at: string;
  question: string;
  answer: string;
  answered_by: AnsweredBy;
  unknown: number;
  first_ms: number | null;
  total_ms: number | null;
  handled: number;
  reviewed: number;
}

export interface FaqRow { id: number; question: string; answer: string; created_at: string }
export interface ReviewRow {
  id: number;
  kind: 'unknown' | 'unsupported';
  title: string;
  detail: string;
  question_ids: string;
  status: 'open' | 'answered' | 'blocked' | 'dismissed';
  created_at: string;
}

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      answered_by TEXT NOT NULL CHECK (answered_by IN ('ai', 'fixed', 'error')),
      unknown INTEGER NOT NULL DEFAULT 0,
      first_ms INTEGER,
      total_ms INTEGER,
      test INTEGER NOT NULL DEFAULT 0,
      handled INTEGER NOT NULL DEFAULT 0,
      reviewed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS questions_open ON questions (unknown, handled, test);
    CREATE TABLE IF NOT EXISTS faq (
      id INTEGER PRIMARY KEY,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS blocked_words (
      id INTEGER PRIMARY KEY,
      word TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('unknown', 'unsupported')),
      title TEXT NOT NULL,
      detail TEXT NOT NULL,
      question_ids TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'blocked', 'dismissed')),
      created_at TEXT NOT NULL,
      closed_at TEXT
    );
  `);
  return db;
}

const now = () => new Date().toISOString();

/** keepDays より古い質問を消す（夜の見直しの項目は閉じたものだけ消す） */
export function purgeOld(db: DatabaseSync, keepDays: number): void {
  const before = new Date(Date.now() - keepDays * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('DELETE FROM questions WHERE at < ?').run(before);
  db.prepare("DELETE FROM reviews WHERE status <> 'open' AND created_at < ?").run(before);
  // 開いたままの項目も、記録の2倍の日数が過ぎたら消す（中にチャットの答えの写しがある）
  db.prepare('DELETE FROM reviews WHERE created_at < ?').run(new Date(Date.now() - keepDays * 2 * 24 * 60 * 60 * 1000).toISOString());
}

export function saveQuestion(db: DatabaseSync, r: {
  question: string; answer: string; answeredBy: AnsweredBy; unknown: boolean; firstMs?: number | null; totalMs?: number | null; test?: boolean;
}): number {
  const res = db.prepare(
    'INSERT INTO questions (at, question, answer, answered_by, unknown, first_ms, total_ms, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(now(), maskPersonal(r.question), maskPersonal(r.answer), r.answeredBy, r.unknown ? 1 : 0, r.firstMs ?? null, r.totalMs ?? null, r.test ? 1 : 0);
  return Number(res.lastInsertRowid);
}

/** まだ人が見ていない「資料に無い」と答えた質問（試しの流しは除く） */
export function openUnknownQuestions(db: DatabaseSync): QuestionRow[] {
  return db.prepare('SELECT * FROM questions WHERE unknown = 1 AND handled = 0 AND test = 0 ORDER BY at').all() as unknown as QuestionRow[];
}

/** 夜の見直しがまだの質問（試しの流しは除く） */
const PENDING = "reviewed = 0 AND test = 0 AND answered_by = 'ai'";

/** 夜の見直しがまだの質問。同じ文は1件（いちばん新しいもの）にまとめ、新しい順に limit 件取って、来た順に並べ直す
 *  （同じ文を大量に送り込まれても、本物の質問が押し出されないように） */
export function notReviewed(db: DatabaseSync, limit = 300): QuestionRow[] {
  return db.prepare(
    `SELECT * FROM (SELECT * FROM questions WHERE id IN (SELECT MAX(id) FROM questions WHERE ${PENDING} GROUP BY question) ORDER BY id DESC LIMIT ?) ORDER BY id`,
  ).all(limit) as unknown as QuestionRow[];
}

/** 同じ文で、まだ見直していないほかの質問の id */
export function sameTextPending(db: DatabaseSync, q: QuestionRow): number[] {
  return (db.prepare(`SELECT id FROM questions WHERE ${PENDING} AND question = ? AND id <> ?`).all(q.question, q.id) as { id: number }[]).map((r) => r.id);
}

/** 見直しが追いつかずに積み残した古い質問は、見ずに済みにする（消さない。管理画面の「答えられなかった質問」には残る）。済みにした数を返す */
export function skipStale(db: DatabaseSync, olderThanDays: number): number {
  const before = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();
  return Number(db.prepare("UPDATE questions SET reviewed = 1 WHERE reviewed = 0 AND at < ?").run(before).changes);
}

export function markReviewed(db: DatabaseSync, ids: number[]): void {
  const st = db.prepare('UPDATE questions SET reviewed = 1 WHERE id = ?');
  for (const id of ids) st.run(id);
}

export function markHandled(db: DatabaseSync, ids: number[]): void {
  const st = db.prepare('UPDATE questions SET handled = 1 WHERE id = ?');
  for (const id of ids) st.run(id);
}

export function addFaq(db: DatabaseSync, question: string, answer: string): number {
  return Number(db.prepare('INSERT INTO faq (question, answer, created_at) VALUES (?, ?, ?)').run(question, answer, now()).lastInsertRowid);
}
export const listFaq = (db: DatabaseSync) => db.prepare('SELECT * FROM faq ORDER BY id').all() as unknown as FaqRow[];
export const deleteFaq = (db: DatabaseSync, id: number) => db.prepare('DELETE FROM faq WHERE id = ?').run(id);

export function addBlockedWord(db: DatabaseSync, word: string): void {
  db.prepare('INSERT OR IGNORE INTO blocked_words (word, created_at) VALUES (?, ?)').run(word, now());
}
export const listBlockedWords = (db: DatabaseSync) =>
  (db.prepare('SELECT word FROM blocked_words ORDER BY id').all() as { word: string }[]).map((r) => r.word);

export function addReview(db: DatabaseSync, r: { kind: ReviewRow['kind']; title: string; detail: string; questionIds: number[] }): number {
  return Number(db.prepare('INSERT INTO reviews (kind, title, detail, question_ids, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(r.kind, r.title, r.detail, JSON.stringify(r.questionIds), now()).lastInsertRowid);
}
export const openReviews = (db: DatabaseSync) =>
  db.prepare("SELECT * FROM reviews WHERE status = 'open' ORDER BY id").all() as unknown as ReviewRow[];

export function closeReview(db: DatabaseSync, id: number, status: Exclude<ReviewRow['status'], 'open'>): ReviewRow | null {
  const row = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id) as unknown as ReviewRow | undefined;
  if (!row) return null;
  db.prepare('UPDATE reviews SET status = ?, closed_at = ? WHERE id = ?').run(status, now(), id);
  markHandled(db, JSON.parse(row.question_ids) as number[]);
  return { ...row, status };
}
