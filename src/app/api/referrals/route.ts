import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getSql } from '@/lib/db';
import { ensureReferralAccessSchema } from '@/lib/referral-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });

    await ensureReferralAccessSchema();
    const sql = getSql();
    await sql`
      INSERT INTO webtoon_referral_codes (user_id, code)
      VALUES (${user.id}, ${randomUUID()})
      ON CONFLICT (user_id) DO NOTHING
    `;
    const [summary] = await sql`
      SELECT code,
        (SELECT count(*)::int FROM webtoon_referrals WHERE inviter_id = ${user.id}) AS "signups",
        (SELECT count(*)::int FROM webtoon_referrals
          WHERE inviter_id = ${user.id} AND first_payment_id IS NOT NULL) AS "paid",
        (SELECT count(*)::int FROM webtoon_referral_rewards WHERE recipient_id = ${user.id}) AS "rewards"
      FROM webtoon_referral_codes WHERE user_id = ${user.id}
    `;
    const history = await sql`
      SELECT work_id AS "workId", redeemed_at AS "used", expires_at AS "expires"
      FROM webtoon_referral_redemptions WHERE recipient_id = ${user.id}
      ORDER BY redeemed_at DESC
    `;
    return NextResponse.json({ ...summary, history }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('GET /api/referrals error:', error);
    return NextResponse.json({ error: '초대 정보를 불러오지 못했습니다.' }, { status: 500 });
  }
}
