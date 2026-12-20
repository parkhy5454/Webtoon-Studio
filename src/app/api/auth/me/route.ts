import { NextRequest, NextResponse } from 'next/server';
import { hasDatabaseUrl } from '@/lib/db';
import { ensureAuthSchema, getSessionUser } from '@/lib/auth';

import { canRequestAdmin, getAdminSession } from '@/lib/admin-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const admin = getAdminSession(request);
  if (!hasDatabaseUrl()) return NextResponse.json({ user: admin });
  try {
    await ensureAuthSchema();
    const member = await getSessionUser(request);
    const user = member?.role === 'creator' && canRequestAdmin(member.email)
      ? { ...member, canRequestAdmin: true, isAdmin: admin?.email === member.email }
      : admin ?? member;
    return NextResponse.json({ user }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('GET /api/auth/me error:', error);
    return NextResponse.json({ error: '로그인 상태 조회 실패' }, { status: 500 });
  }
}
