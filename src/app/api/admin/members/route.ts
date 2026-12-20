import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-auth';
import { ensurePaymentSchema } from '@/lib/work-payments';
import { getSql } from '@/lib/db';

export const dynamic = 'force-dynamic';

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(request: NextRequest) {
  if (!(await getAdminSession(request))) return reply({ error: '총괄 관리자 로그인이 필요합니다.' }, 403);
  await ensurePaymentSchema();
  const rows = await getSql()`
    SELECT u.id, u.display_name AS name, u.email, u.role, u.suspended,
      u.created_at AS joined, COALESCE(u.last_login_at, s.last_session) AS login,
      EXISTS (SELECT 1 FROM webtoon_payment_orders p WHERE p.user_id=u.id
        AND p.status IN ('PAID','PARTIAL_CANCELLED') AND p.expires_at > NOW()) AS paid,
      (SELECT count(*)::int FROM webtoon_creator_works w WHERE w.author_id=u.id
        AND NOT EXISTS (SELECT 1 FROM webtoon_hidden_works h WHERE h.work_id=w.id AND h.deleted_by_author)) AS works
    FROM webtoon_users u LEFT JOIN (
      SELECT user_id, max(created_at) AS last_session FROM webtoon_sessions GROUP BY user_id
    ) s ON s.user_id=u.id
    ORDER BY u.created_at DESC, u.id
  `;
  return reply({ rows, now: Date.now() });
}

export async function PATCH(request: NextRequest) {
  if (!(await getAdminSession(request)) || request.headers.get('origin') !== request.nextUrl.origin ||
      !request.headers.get('content-type')?.startsWith('application/json')) {
    return reply({ error: '관리자 권한을 확인해 주세요.' }, 403);
  }
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || typeof body.suspended !== 'boolean') {
    return reply({ error: '회원 정보를 확인해 주세요.' }, 400);
  }
  await ensurePaymentSchema();
  const sql = getSql();
  const [owner] = await sql`SELECT user_id FROM webtoon_owner_binding WHERE user_id = ${body.id}`;
  if (owner && body.suspended) return reply({ error: '총괄 관리자 계정은 정지할 수 없습니다.' }, 403);
  const [updated] = await sql.transaction([
    sql`UPDATE webtoon_users SET suspended=${body.suspended} WHERE id=${body.id} RETURNING id`,
    sql`INSERT INTO studio_log(actor,action,target) VALUES('admin',${body.suspended?'회원 정지':'정지 해제'},${body.id})`,
    sql`DELETE FROM webtoon_sessions WHERE user_id=${body.id} AND ${body.suspended}::boolean`
  ]);
  if (!updated.length) return reply({ error: '회원을 찾지 못했습니다.' }, 404);
  return reply({ ok: true });
}
