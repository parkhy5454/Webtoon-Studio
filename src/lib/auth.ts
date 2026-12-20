import {ensureStudio} from './studio';
import { createHash, randomBytes, scrypt as nodeScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextRequest } from 'next/server';
import { getSql } from '@/lib/db';

const scrypt = promisify(nodeScrypt);
export const AUTH_COOKIE = 'webtoon_session';
const SESSION_DAYS = 30;

export interface PublicUser {
  isAdmin?: boolean;
  id: string;
  role: 'reader' | 'creator';
  displayName: string;
  email: string;
  joinedAt: string;
}

let authReady:Promise<void>|undefined;
export function ensureAuthSchema(){
 return authReady??=initAuth().catch(e=>{authReady=undefined;throw e});
}
async function initAuth() {
  const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS webtoon_users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('reader', 'creator')),
      display_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS webtoon_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES webtoon_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE webtoon_users ADD COLUMN IF NOT EXISTS suspended BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ`;
  await sql`CREATE INDEX IF NOT EXISTS webtoon_sessions_user_id_idx ON webtoon_sessions(user_id)`;
  await sql`
    CREATE TABLE IF NOT EXISTS webtoon_assets (
      id TEXT PRIMARY KEY,
      uploader_user_id TEXT NOT NULL REFERENCES webtoon_users(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      content_type TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS webtoon_creator_works (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL REFERENCES webtoon_users(id) ON DELETE CASCADE,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS webtoon_hidden_works (
      work_id TEXT PRIMARY KEY REFERENCES webtoon_creator_works(id) ON DELETE CASCADE
    )
  `;
  await sql`ALTER TABLE webtoon_hidden_works ADD COLUMN IF NOT EXISTS deleted_by_author BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`CREATE TABLE IF NOT EXISTS webtoon_owner_binding (
    singleton BOOLEAN PRIMARY KEY CHECK (singleton),
    user_id TEXT NOT NULL UNIQUE
  )`;
  // Pin the original creator once. A later registration cannot inherit this grant.
  await sql`INSERT INTO webtoon_owner_binding (singleton, user_id)
    SELECT true, u.id FROM webtoon_users u
    WHERE u.email = ${process.env.ADMIN_EMAIL?.trim().toLowerCase() || ''}
      AND u.role = 'creator' AND NOT u.suspended
      AND u.created_at < TIMESTAMPTZ '2026-12-20 00:00:00+09'
      AND EXISTS (SELECT 1 FROM webtoon_creator_works w WHERE w.author_id = u.id
        AND w.id IN ('work-1794962336816','work-1795312855787','work-1795325684562'))
      AND NOT EXISTS (SELECT 1 FROM webtoon_owner_binding)
    ON CONFLICT DO NOTHING`;
  await sql`CREATE INDEX IF NOT EXISTS webtoon_creator_works_author_idx ON webtoon_creator_works(author_id)`;
  await ensureStudio();
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt.toString('hex')}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = (await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length)) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const digestToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(userId: string) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const sql = getSql();
  const created = await sql`
    WITH active AS (
      UPDATE webtoon_users SET last_login_at = NOW() WHERE id = ${userId} AND NOT suspended RETURNING id
    )
    INSERT INTO webtoon_sessions (token_hash, user_id, expires_at)
    SELECT ${digestToken(token)}, id, ${expiresAt.toISOString()} FROM active RETURNING user_id
  `;
  if (!created.length) throw new Error('Account unavailable');
  await sql`DELETE FROM webtoon_sessions WHERE user_id=${userId} AND token_hash IN
    (SELECT token_hash FROM webtoon_sessions WHERE user_id=${userId} ORDER BY created_at DESC,token_hash OFFSET 3)`;
  return { token, expiresAt };
}

export async function getSessionUser(request: NextRequest): Promise<PublicUser | null> {
  const token = request.cookies.get(AUTH_COOKIE)?.value;
  if (!token) return null;
  const sql = getSql();
  const rows = await sql`
    SELECT u.id, u.role, u.display_name, u.email, u.created_at,
      EXISTS (SELECT 1 FROM webtoon_owner_binding b WHERE b.user_id = u.id) AS bound_owner
    FROM webtoon_sessions s
    JOIN webtoon_users u ON u.id = s.user_id
    WHERE s.token_hash = ${digestToken(token)} AND s.expires_at > NOW() AND COALESCE((to_jsonb(u)->>'suspended')::boolean, false) = false
    LIMIT 1
  `;
  const row = rows[0] as
    | { bound_owner: boolean; id: string; role: 'reader' | 'creator'; display_name: string; email: string; created_at: Date | string }
    | undefined;
  if (!row) return null;
  return {
    isAdmin: isBoundOwner(row),
    id: row.id,
    role: row.role,
    displayName: row.display_name,
    email: row.email,
    joinedAt: new Date(row.created_at).toLocaleDateString('ko-KR'),
  };
}

export async function revokeSession(request: NextRequest) {
  const token = request.cookies.get(AUTH_COOKIE)?.value;
  if (!token) return;
  const sql = getSql();
  await sql`DELETE FROM webtoon_sessions WHERE token_hash = ${digestToken(token)}`;
}

export const sessionCookieOptions = (expires: Date) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  expires,
});

export function isBoundOwner(row: { bound_owner: boolean; role: string; email: string }) {
  return row.bound_owner === true && row.role === 'creator' && !!row.email &&
    row.email === process.env.ADMIN_EMAIL?.trim().toLowerCase();
}
