import {policy} from '@/lib/studio';
import { getReferralWorks } from '@/lib/referral-access';
import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getSql } from '@/lib/db';
import { ensurePaymentSchema, getPaidWorks, paymentConfig, PASS_DAYS, PASS_PRICE, verifyWorkPayment } from '@/lib/work-payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const enabled = process.env.PAYMENTS_ENABLED === 'true' && !!paymentConfig();
  try {
    const user = await getSessionUser(request);
    await ensurePaymentSchema();
    return NextResponse.json({ enabled, ...await policy(), days: PASS_DAYS,
      paidWorks: user ? [...await getPaidWorks(user.id), ...await getReferralWorks(user.id)] : [],
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: '이용권을 불러오지 못했습니다.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const config = paymentConfig();
  try {
    const user = await getSessionUser(request);
    if (!user) return NextResponse.json({ error: '로그인 후 이용권을 구매해 주세요.' }, { status: 401 });
    const body = await request.json();
    if (body?.action === 'confirm' && config && typeof body.paymentId === 'string' &&
        /^workpass-[a-f0-9-]{36}$/.test(body.paymentId)) {
      const result = await verifyWorkPayment(body.paymentId, user.id);
      return result ? NextResponse.json(result) : NextResponse.json({ error: '주문을 찾지 못했습니다.' }, { status: 404 });
    }

    if (!config || process.env.PAYMENTS_ENABLED !== 'true') {
      return NextResponse.json({ error: '결제 서비스는 준비 중입니다.' }, { status: 503 });
    }
    const workId = typeof body?.workId === 'string' ? body.workId : '';
    if (body?.action !== 'start' || !workId || workId.length > 200) {
      return NextResponse.json({ error: '구매할 작품을 확인해 주세요.' }, { status: 400 });
    }
    await ensurePaymentSchema();
    const terms=await policy();
    const product = String(body.product || 'pass');
    const ep = product==='episode'?Number(body.ep):0;
    if(!['pass','collection','episode','support','gift'].includes(product)||!Number.isSafeInteger(ep)||ep>2147483647||(product==='episode'&&ep<=terms.free))return NextResponse.json({error:'상품을 확인하세요.'},{status:400});
    const price=product==='episode'?200:product==='collection'?9900:product==='support'?1000:terms.price;
    if((product==='pass'||product==='gift')&&body.price!==price)return NextResponse.json({error:'가격이 바뀌었습니다. 새로고침하세요.'},{status:409});
    if (['pass','episode','collection'].includes(product)&&(await getReferralWorks(user.id)).includes(workId)) {
      return NextResponse.json({ error: '이미 무료 이용권을 사용 중인 작품입니다.' }, { status: 409 });
    }
    await ensurePaymentSchema();
    const sql = getSql();
    let recipient=user.id;
    if(product==='gift'){
      const [target]=await sql`SELECT id FROM webtoon_users WHERE email=${String(body.recipient||'').trim().toLowerCase()} AND NOT suspended AND id<>${user.id}`;
      if(!target)return NextResponse.json({error:'선물 받을 회원을 확인하세요.'},{status:400});
      recipient=target.id;
    }
    if(product==='gift'&&(await getReferralWorks(recipient)).includes(workId))return NextResponse.json({error:'현재 선물할 수 없습니다.'},{status:409});
    const [work] = await sql`
      SELECT id, LEFT(payload->>'title', 70) AS title FROM webtoon_creator_works
      WHERE id = ${workId} AND author_id <> ${user.id}
       AND NOT EXISTS (SELECT 1 FROM webtoon_hidden_works hidden WHERE hidden.work_id = webtoon_creator_works.id)
          AND author_id<>${recipient}
          AND (${product}<>'collection' OR payload->'completed'='true'::jsonb)
          AND (${product}<>'episode' OR EXISTS(SELECT 1 FROM jsonb_array_elements(payload->'episodes') e WHERE e->'num'=to_jsonb(${ep}::int) AND (e->>'releaseAt' IS NULL OR (e->>'releaseAt')::bigint BETWEEN 1 AND extract(epoch from now())*1000)))
          AND (${product}='support' OR jsonb_path_exists(payload, '$.episodes[*] ? (@.num > $free && (!exists(@.releaseAt) || (@.releaseAt > 0 && @.releaseAt <= $now)))', jsonb_build_object('free',${terms.free}::int,'now', EXTRACT(EPOCH FROM NOW()) * 1000)))
    `;
    if (!work?.title) return NextResponse.json({ error: '구매할 수 있는 작품을 찾지 못했습니다.' }, { status: 404 });
    const [,, orders] = await sql.transaction([
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${'paid-work:' + user.id + ':' + workId}, 0))`,
      sql`UPDATE webtoon_payment_orders SET status='EXPIRED' WHERE user_id=${user.id} AND work_id=${workId} AND status='PENDING' AND created_at<now()-interval '30 minutes'`,
      sql`
      INSERT INTO webtoon_payment_orders (id, user_id, work_id, amount, pass_days, product,episode_number,beneficiary,creator_rate)
      SELECT ${'workpass-' + randomUUID()}, ${user.id}, ${workId}, ${price}, ${PASS_DAYS}, ${product}, ${ep}, ${recipient}, ${terms.share}
      WHERE NOT EXISTS (
        SELECT 1 FROM webtoon_payment_orders WHERE COALESCE(beneficiary,user_id)=${recipient} AND ${product}<>'support' AND product<>'support'
        AND (product<>'episode' OR (episode_number=${ep} AND ${product}='episode')) AND work_id = ${workId}
        AND status IN ('PAID', 'PARTIAL_CANCELLED') AND expires_at > NOW()
      )
      ON CONFLICT (user_id, work_id) WHERE status = 'PENDING' DO UPDATE SET user_id = EXCLUDED.user_id
      WHERE webtoon_payment_orders.product=EXCLUDED.product AND webtoon_payment_orders.episode_number=EXCLUDED.episode_number
       AND COALESCE(webtoon_payment_orders.beneficiary,webtoon_payment_orders.user_id)=EXCLUDED.beneficiary AND webtoon_payment_orders.amount=EXCLUDED.amount
      RETURNING id, amount
      `,
    ]);
    const [order] = orders;
    if (!order) return NextResponse.json({ error: '이미 이용 중이거나 다른 상품의 미완료 주문이 있습니다.' }, { status: 409 });
    return NextResponse.json({
      paymentId: order.id, orderName: work.title+' '+(product==='episode'?ep+'화':product==='support'?'작가 후원':product==='gift'?'이용권 선물':product==='collection'?'전권 소장':'30일 이용권'), totalAmount: order.amount,
      storeId: config.storeId, channelKey: config.channelKey, currency: 'KRW', payMethod: 'CARD',
    });
  } catch {
    console.error('PortOne order processing failed');
    return NextResponse.json({ error: '주문 확인 중 오류가 발생했습니다.' }, { status: 500 });
  }
}
