// 記録の真値（SQLite 1つ）。質問・よくある質問（人が答えたもの）・答えない言葉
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
  /** AI が「資料に無い」と答えた */
  unknown: number;
  /** AI の返事に、資料に無い電話番号・URL が入っていた */
  flagged: number;
  first_ms: number | null;
  total_ms: number | null;
  /** お店の人が管理画面で見た（答えた・足さない・答えない言葉に足した） */
  handled: number;
}

export interface FaqRow { id: number; question: string; answer: string; created_at: string }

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
      flagged INTEGER NOT NULL DEFAULT 0,
      first_ms INTEGER,
      total_ms INTEGER,
      test INTEGER NOT NULL DEFAULT 0,
      handled INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS questions_open ON questions (handled, test, unknown, flagged);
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
  `);
  // 前の版（夜の見直しがあった版）の記録にも flagged を足す
  const cols = (db.prepare('PRAGMA table_info(questions)').all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes('flagged')) db.exec('ALTER TABLE questions ADD COLUMN flagged INTEGER NOT NULL DEFAULT 0');
  return db;
}

const now = () => new Date().toISOString();

/** keepDays より古い質問を消す */
export function purgeOld(db: DatabaseSync, keepDays: number): void {
  const before = new Date(Date.now() - keepDays * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('DELETE FROM questions WHERE at < ?').run(before);
}

export function saveQuestion(db: DatabaseSync, r: {
  question: string; answer: string; answeredBy: AnsweredBy; unknown: boolean; flagged?: boolean; firstMs?: number | null; totalMs?: number | null; test?: boolean;
}): number {
  const res = db.prepare(
    'INSERT INTO questions (at, question, answer, answered_by, unknown, flagged, first_ms, total_ms, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(now(), maskPersonal(r.question), maskPersonal(r.answer), r.answeredBy, r.unknown ? 1 : 0, r.flagged ? 1 : 0, r.firstMs ?? null, r.totalMs ?? null, r.test ? 1 : 0);
  return Number(res.lastInsertRowid);
}

/** お店の人がまだ見ていない、答えられなかった質問（試しの流しは除く） */
export function openUnknownQuestions(db: DatabaseSync): QuestionRow[] {
  return db.prepare('SELECT * FROM questions WHERE unknown = 1 AND handled = 0 AND test = 0 ORDER BY at').all() as unknown as QuestionRow[];
}

/** お店の人がまだ見ていない、資料に無い電話番号・URL を言った返事（新しい順に50件まで） */
export function openFlaggedAnswers(db: DatabaseSync): QuestionRow[] {
  return db.prepare('SELECT * FROM questions WHERE flagged = 1 AND handled = 0 AND test = 0 ORDER BY at DESC LIMIT 50').all() as unknown as QuestionRow[];
}

export const countFlaggedAnswers = (db: DatabaseSync): number =>
  (db.prepare('SELECT count(*) n FROM questions WHERE flagged = 1 AND handled = 0 AND test = 0').get() as { n: number }).n;

export function markHandled(db: DatabaseSync, ids: number[]): void {
  const st = db.prepare('UPDATE questions SET handled = 1 WHERE id = ?');
  for (const id of ids) st.run(id);
}

export function addFaq(db: DatabaseSync, question: string, answer: string): number {
  return Number(db.prepare('INSERT INTO faq (question, answer, created_at) VALUES (?, ?, ?)').run(question, answer, now()).lastInsertRowid);
}
export const listFaq = (db: DatabaseSync): FaqRow[] => db.prepare('SELECT * FROM faq ORDER BY id').all() as unknown as FaqRow[];
export const deleteFaq = (db: DatabaseSync, id: number): void => { db.prepare('DELETE FROM faq WHERE id = ?').run(id); };

export function addBlockedWord(db: DatabaseSync, word: string): void {
  db.prepare('INSERT OR IGNORE INTO blocked_words (word, created_at) VALUES (?, ?)').run(word, now());
}
export const listBlockedWords = (db: DatabaseSync): string[] =>
  (db.prepare('SELECT word FROM blocked_words ORDER BY id').all() as { word: string }[]).map((r) => r.word);
