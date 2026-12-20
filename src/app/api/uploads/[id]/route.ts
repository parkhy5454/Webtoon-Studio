import {readAsset} from '@/lib/objects';
import {createHash} from 'node:crypto';
import { getReferralWorks } from '@/lib/referral-access';
import { NextRequest, NextResponse } from 'next/server';
import { getSql, hasDatabaseUrl } from '@/lib/db';
import { ensurePaymentSchema, getPaidWorks } from '@/lib/work-payments';
import { getAdminSession } from '@/lib/admin-auth';
import { ensureAuthSchema, getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!hasDatabaseUrl()) return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  try {
    const { id } = await context.params;
    await ensureAuthSchema();
    const sql = getSql();
    await ensurePaymentSchema();
    const member = await getSessionUser(request);
    const admin = await getAdminSession(request, member);
    const user = admin ? null : member;
    if(!admin){
      const bucket=user?.id||createHash('sha256').update(request.headers.get('x-vercel-forwarded-for')||'unknown').digest('hex');
      const [counter]=await sql`INSERT INTO studio_limits(bucket,minute,hits) VALUES(${bucket},floor(extract(epoch from now())/60),1)
        ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN studio_limits.minute=excluded.minute THEN studio_limits.hits+1 ELSE 1 END,minute=excluded.minute RETURNING hits`;
      if(counter.hits>(user?360:600))return new NextResponse('Slow down',{status:429,headers:{'Retry-After':'60'}});
    }
    const paidWorks = JSON.stringify(user ? [...await getPaidWorks(user.id), ...await getReferralWorks(user.id)] : []);
    const imageUrl = JSON.stringify(`/api/uploads/${id}`);
    const rows = await sql`
      SELECT asset.content_type, asset.data_base64 FROM webtoon_assets asset
      WHERE asset.id = ${id} AND (
        ${Boolean(admin)} OR asset.uploader_user_id = ${user?.id ?? null}
        OR EXISTS (
          SELECT 1 FROM webtoon_creator_works work
          WHERE work.author_id = asset.uploader_user_id
          AND NOT EXISTS (SELECT 1 FROM webtoon_hidden_works hidden WHERE hidden.work_id = work.id)
          AND (
            EXISTS (SELECT 1 FROM (SELECT work,ep FROM studio_pass WHERE reader=${user?.id??null} AND granted>now()-interval '24 hours'
             UNION SELECT work_id,episode_number FROM webtoon_payment_orders WHERE user_id=${user?.id??null} AND product='episode' AND status IN ('PAID','PARTIAL_CANCELLED') AND expires_at>now()) p WHERE p.work=work.id AND jsonb_path_exists(work.payload,
              '$.episodes[*] ? (@.num == $ep && (!exists(@.releaseAt) || (@.releaseAt > 0 && @.releaseAt <= $now))).cuts[*] ? (@.img == $image)',
              jsonb_build_object('ep',p.ep,'image',${imageUrl}::jsonb,'now',extract(epoch from now())*1000),true)) OR
            work.payload->'coverImg' = ${imageUrl}::jsonb OR
            jsonb_path_exists(work.payload, '$.episodes[*] ? (@.num >= 1 && @.num <= $free && (!exists(@.releaseAt) || (@.releaseAt > 0 && @.releaseAt <= $now))).cuts[*] ? (@.img == $image)', jsonb_build_object('free',(SELECT free FROM studio_policy),'image', ${imageUrl}::jsonb, 'now', EXTRACT(EPOCH FROM NOW()) * 1000), true) OR (
              ${paidWorks}::jsonb ? work.id AND
              jsonb_path_exists(work.payload, '$.episodes[*] ? ((!exists(@.releaseAt) || (@.releaseAt > 0 && @.releaseAt <= $now))).cuts[*] ? (@.img == $image)', jsonb_build_object('free',(SELECT free FROM studio_policy),'image', ${imageUrl}::jsonb, 'now', EXTRACT(EPOCH FROM NOW()) * 1000), true)
            )
          )
        )
      )
      LIMIT 1
    `;
    const asset = rows[0] as { content_type: string; data_base64: string } | undefined;
    if (!asset) return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
    return new NextResponse(await readAsset(asset.data_base64), {
      headers: {
        'Content-Type': asset.content_type,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('GET /api/uploads/[id] error:', error);
    return new NextResponse('Image unavailable', { status: 500 });
  }
}
