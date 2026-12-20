import {ensureReferralAccessSchema} from '@/lib/referral-access';
import {createHash,randomInt} from 'node:crypto';
import {mail,policy} from '@/lib/studio';
import { NextRequest,NextResponse } from 'next/server';
import {getSessionUser} from '@/lib/auth';
import {getAdminSession} from '@/lib/admin-auth';
import {ensurePaymentSchema} from '@/lib/work-payments';
import {getSql} from '@/lib/db';
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const deny=()=>reply({error:'접근 권한을 확인해 주세요.'},403);
export async function GET(req:NextRequest){
 await ensurePaymentSchema();
 const sql=getSql(), q=req.nextUrl.searchParams, work=q.get('work')||'';
 if(q.has('public')){
 const days=Number(q.get('days'));
 const ranking=await sql`SELECT work,count(*)::int AS views FROM studio_hits h
 WHERE day >= (now() at time zone 'Asia/Seoul')::date - ${[1,7,30].includes(days)?days-1:6}::int
 AND NOT EXISTS(SELECT 1 FROM webtoon_hidden_works WHERE work_id=h.work)
 GROUP BY work ORDER BY views DESC,work LIMIT 10`;
 const [ad]=await sql`SELECT message,link FROM studio_ads WHERE starts<=now() AND ends>now() ORDER BY id DESC LIMIT 1`;
 const [news]=await sql`SELECT message FROM studio_news ORDER BY id DESC LIMIT 1`;
 const info=await sql`SELECT i.* FROM studio_info i WHERE NOT EXISTS(SELECT 1 FROM webtoon_hidden_works WHERE work_id=i.work)`;
 return reply({ad,policy:await policy(),ranking,news:news?.message,info});
 }
 if(q.has('reviews')){
 const reviews=await sql`SELECT stars,review,display_name FROM studio_reviews r JOIN webtoon_users u ON u.id=r.reader WHERE r.work=${work} AND NOT u.suspended AND NOT EXISTS(SELECT 1 FROM webtoon_hidden_works WHERE work_id=r.work) ORDER BY added DESC LIMIT 30`;
 return reply({reviews});
 }
 const user=await getSessionUser(req),admin=await getAdminSession(req,user);
 if(user&&q.has('bonus')){
 const [summary]=await sql`SELECT (SELECT count(*) FROM studio_days WHERE reader=${user.id} AND day>=(now() at time zone 'Asia/Seoul')::date-6) AS days,
 EXISTS(SELECT 1 FROM studio_days WHERE reader=${user.id} AND day=(now() at time zone 'Asia/Seoul')::date) checked,
 EXISTS(SELECT 1 FROM studio_emails WHERE member=${user.id} AND verified IS NOT NULL) verified,
 EXISTS(SELECT 1 FROM webtoon_users WHERE id=${user.id} AND created_at>now()-interval '7 days') fresh`;
 const history=await sql`SELECT kind,work,expires FROM studio_bonus WHERE reader=${user.id}`;
 return reply({summary,history});
 }
 if(user&&q.has('email')){
 const [record]=await sql`SELECT verified FROM studio_emails WHERE member=${user.id}`;
 return reply({verified:!!record?.verified,enabled:!!process.env.RESEND_API_KEY&&!!process.env.RESET_FROM_EMAIL});
 }
 if(!admin && user?.role!=='creator')return deny();
 const all=Boolean(admin)&&q.has('admin');
 const works=await sql`SELECT w.id,w.payload->>'title' title,u.display_name author,
 jsonb_array_length(w.payload->'episodes') episodes,h.deleted_by_author deleted,h.work_id IS NOT NULL hidden,
 (SELECT count(*) FROM studio_hits WHERE work=w.id) views,
 (SELECT count(distinct reader) FROM studio_hits WHERE work=w.id) readers,
 (SELECT count(distinct coalesce(beneficiary,user_id)) FROM webtoon_payment_orders WHERE work_id=w.id AND product IN ('pass','gift') AND expires_at>now() AND status IN ('PAID','PARTIAL_CANCELLED')) subscribers,
 (SELECT coalesce(sum(amount-refunded),0) FROM webtoon_payment_orders WHERE work_id=w.id AND paid_at IS NOT NULL) sales
 FROM webtoon_creator_works w JOIN webtoon_users u ON u.id=w.author_id LEFT JOIN webtoon_hidden_works h ON h.work_id=w.id
 WHERE ${all} OR w.author_id=${user?.id??null} ORDER BY w.created_at DESC`;
 const versions=await sql`SELECT v.id,v.work,v.saved FROM studio_versions v JOIN webtoon_creator_works w ON w.id=v.work WHERE w.author_id=${user?.id??null} ORDER BY v.id DESC`;
 const daily=await sql`SELECT day,work,ep,count(*) views,round(avg(furthest),1) progress FROM studio_hits h JOIN webtoon_creator_works w ON w.id=h.work WHERE (${all} OR w.author_id=${user?.id??null}) GROUP BY day,work,ep ORDER BY day DESC LIMIT 500`;
 const income=await sql`SELECT work_id, to_char(paid_at at time zone 'Asia/Seoul','YYYY-MM') period,
 sum(amount-refunded) net, sum(fees) fees,count(*) FILTER(WHERE fees IS NULL) pending,
 sum(round(greatest(amount-refunded-fees,0)*creator_rate/100.0)) FILTER(WHERE fees IS NOT NULL) earned,
 coalesce(sum(payout.paid_amount),0) settled
 FROM (SELECT o.id payment_id,o.amount,o.work_id,o.fees,o.refunded,o.paid_at,o.creator_rate FROM webtoon_payment_orders o JOIN webtoon_creator_works w ON o.work_id=w.id WHERE o.paid_at IS NOT NULL AND (${all} OR w.author_id=${user?.id??null})) receipt
 LEFT JOIN LATERAL (SELECT amount AS paid_amount FROM studio_paid_out WHERE payment=receipt.payment_id) payout ON true
 GROUP BY work_id,period ORDER BY period DESC`;
 if(!all)return reply({works,versions,daily,income});
 const [totals]=await sql`SELECT count(*) members,count(*) FILTER(WHERE role='creator') authors,count(*) FILTER(WHERE (created_at at time zone 'Asia/Seoul')::date=(now() at time zone 'Asia/Seoul')::date) today FROM webtoon_users`;
 await ensureReferralAccessSchema();
 const [metrics]=await sql`SELECT (SELECT count(*) FROM webtoon_referrals) invited,(SELECT count(*) FROM webtoon_referrals WHERE first_payment_id IS NOT NULL) converted,
 (SELECT count(*) FROM webtoon_referral_rewards) rewards,
 (SELECT count(distinct reader) FROM studio_hits WHERE day=(now() at time zone 'Asia/Seoul')::date) readers,
 (SELECT count(distinct user_id) FROM webtoon_payment_orders WHERE status IN ('PAID','PARTIAL_CANCELLED') AND expires_at>now() AND product IN ('pass','gift')) paying`;
 const recentReviews=await sql`SELECT work,reader,review FROM studio_reviews ORDER BY added DESC LIMIT 100`;
 const log=await sql`SELECT * FROM studio_log ORDER BY id DESC LIMIT 50`;
 const contacts=await sql`SELECT c.id,c.topic,c.message,u.email FROM studio_contacts c JOIN webtoon_users u ON u.id=c.member WHERE NOT c.handled ORDER BY c.id DESC LIMIT 100`;
 const orders=await sql`SELECT id,work_id,status,amount,refunded,fees,paid_at,product,
 (SELECT amount FROM studio_paid_out WHERE payment=webtoon_payment_orders.id) settled,
 CASE WHEN fees IS NOT NULL THEN round(greatest(amount-refunded-fees,0)*creator_rate/100.0) END due FROM webtoon_payment_orders WHERE paid_at IS NOT NULL ORDER BY paid_at DESC LIMIT 100`;
 return reply({works,versions,daily,totals:{...totals,...metrics},recentReviews,log,orders,income,contacts});
}
export async function POST(req:NextRequest){
 if(req.headers.get('origin')!==req.nextUrl.origin || !req.headers.get('content-type')?.startsWith('application/json'))return deny();
 await ensurePaymentSchema();
 const sql=getSql(), user=await getSessionUser(req),admin=await getAdminSession(req,user);
 if(!admin&&!user)return deny();
 const actor=user?.id??'admin-master';
 const b=await req.json(),action=String(b.action),work=String(b.work||'').slice(0,200),message=String(b.message||'').trim().slice(0,500);
 if(user&&action==='email'){
 const digest=(v:string)=>createHash('sha256').update(actor+':'+v).digest('hex');
 if(b.code){
 const [ok]=await sql`UPDATE studio_emails SET attempts=attempts+1,verified=CASE WHEN code=${digest(String(b.code))} THEN now() ELSE NULL END WHERE member=${actor} AND sent>now()-interval '10 minutes' AND verified IS NULL AND attempts<5 RETURNING verified`;
 return ok?.verified?reply({ok:true}):reply({error:'인증번호가 틀렸거나 만료되었습니다.'},400);
 }
 const code=String(randomInt(100000,1000000));
 const [created]=await sql`INSERT INTO studio_emails(member,code,sent) VALUES(${actor},${digest(code)},now()) ON CONFLICT(member) DO UPDATE SET code=excluded.code,sent=now(),attempts=0 WHERE studio_emails.verified IS NULL AND studio_emails.sent<now()-interval '1 minute' RETURNING member`;
 if(!created)return reply({error:'1분 후 다시 시도하세요.'},429);
 return await mail(user.email,'웹툰스튜디오 이메일 인증','인증번호 '+code+' (10분 동안 유효)').catch(()=>false)?reply({ok:true}):reply({error:'메일 발송에 실패했습니다.'},503);
 }
 if(action==='removeReview'&&admin){
 await sql.transaction([sql`DELETE FROM studio_reviews WHERE work=${work} AND reader=${String(b.reader)}`,sql`INSERT INTO studio_log(actor,action,target) VALUES(${actor},'리뷰 삭제',${work})`]);return reply({ok:true});
 }
 const audit=sql`INSERT INTO studio_log(actor,action,target) VALUES(${actor},${action},${work})`;
 if(user&&action==='contact'&&message&&['판권·영상화','기업 웹툰','광고 제휴'].includes(b.topic)){
 const [sent]=await sql`INSERT INTO studio_contacts(member,topic,message) SELECT ${actor},${b.topic},${message} WHERE NOT EXISTS(SELECT 1 FROM studio_contacts WHERE member=${actor} AND created>now()-interval '1 minute') RETURNING id`;
 return sent?reply({ok:true}):reply({error:'1분 후 다시 문의해 주세요.'},429);
 }
 if(admin&&action==='handled'){
 await sql.transaction([sql`UPDATE studio_contacts SET handled=true WHERE id=${work}::bigint`,audit]);return reply({ok:true});
 }
 if(admin&&action==='settled'){
 const [saved]=await sql.transaction([sql`INSERT INTO studio_paid_out(payment,amount)
 SELECT id,round(greatest(amount-refunded-fees,0)*creator_rate/100.0) FROM webtoon_payment_orders WHERE id=${work} AND fees IS NOT NULL AND status IN ('PAID','PARTIAL_CANCELLED') AND round(greatest(amount-refunded-fees,0)*creator_rate/100.0)=${Number(b.due)} AND ${Number(b.due)}>0 ON CONFLICT DO NOTHING RETURNING payment`,audit]);
 return saved.length?reply({ok:true}):reply({error:'정산 금액 또는 처리 상태를 다시 확인하세요.'},409);
 }
 if(user&&action==='checkin'){
 await sql`INSERT INTO studio_days(reader) VALUES(${actor}) ON CONFLICT DO NOTHING`;return reply({ok:true});
 }
 if(admin&&action==='ad'){
 if(!/^https:\/\/[^\s]+$/.test(b.link)||!message||!(Date.parse(b.end)>Date.parse(b.start)))return reply({error:'주소와 노출 기간을 확인하세요.'},400);
 await sql.transaction([sql`INSERT INTO studio_ads(message,link,starts,ends) VALUES(${message},${b.link},${b.start},${b.end})`,audit]);return reply({ok:true});
 }
 if(admin&&action==='policy'){
 if(![b.price,b.share,b.free].every(Number.isInteger)||b.price<100||b.price>100000||b.free<1||b.free>100||b.share<1||b.share>100)return reply({error:'가격, 무료 회차, 정산율을 확인하세요.'},400);
 await sql.transaction([sql`UPDATE studio_policy SET price=${b.price},free=${b.free},share=${b.share}`,sql`INSERT INTO studio_log(actor,action,target) VALUES(${actor},'운영 정책',${[b.price,b.free,b.share].join('/')})`]);return reply({ok:true});
 }
 if(admin&&action==='notice'){
 await sql.transaction([sql`INSERT INTO studio_news(message) VALUES(${message})`,audit]);return reply({ok:true});
 }
 const [w]=await sql`SELECT author_id, EXISTS(SELECT 1 FROM webtoon_hidden_works WHERE work_id=${work}) hidden FROM webtoon_creator_works WHERE id=${work}`;
 if(!w)return deny();
 const owner=user?.id===w.author_id;
 if(!owner&&!w.hidden&&user&&action==='bonus'&&['welcome','attendance'].includes(b.kind)){
 const [ok]=await sql`INSERT INTO studio_bonus(reader,work,kind,expires)
 SELECT ${actor},${work},${b.kind},now()+interval '7 days' FROM studio_info WHERE work=${work} AND promos
 AND EXISTS(SELECT 1 FROM studio_emails WHERE member=${actor} AND verified IS NOT NULL)
 AND ((${b.kind}='welcome' AND EXISTS (SELECT 1 FROM webtoon_users WHERE id=${actor} AND created_at>now()-interval '7 days'))
 OR (${b.kind}='attendance' AND (SELECT count(*) FROM studio_days WHERE reader=${actor} AND day>=(now() at time zone 'Asia/Seoul')::date-6)=7))
 AND NOT EXISTS(SELECT 1 FROM studio_bonus WHERE reader=${actor} AND work=${work} AND expires>now())
 ON CONFLICT DO NOTHING RETURNING work`;
 if(!ok)return reply({error:'이미 사용했거나 참여 조건이 맞지 않습니다.'},409);
 }else if(admin&&action==='feature'){
 await sql.transaction([sql`INSERT INTO studio_info(work,featured) VALUES(${work},true) ON CONFLICT(work) DO UPDATE SET featured=NOT studio_info.featured`,audit]);
 }else if(admin&&action==='hide'){
 await sql.transaction([sql`INSERT INTO webtoon_hidden_works(work_id) VALUES(${work}) ON CONFLICT DO NOTHING`,audit]);
 }else if((admin||owner)&&action==='restore'){
 const [rows]=await sql.transaction([sql`DELETE FROM webtoon_hidden_works WHERE work_id=${work} AND (deleted_by_author=${owner} OR (${!!admin} AND NOT deleted_by_author)) RETURNING work_id`,audit]);
 if(!rows.length)return deny();
 }else if(owner&&action==='version'&&/^\d+$/.test(b.version)){
 const [updated]=await sql.transaction([sql`UPDATE webtoon_creator_works w SET payload=v.payload,updated_at=now() FROM studio_versions v WHERE v.work=w.id AND w.id=${work} AND v.id=${b.version} AND w.author_id=${actor} AND NOT EXISTS(SELECT 1 FROM webtoon_payment_orders WHERE work_id=w.id AND product<>'support' AND status IN ('PAID','PARTIAL_CANCELLED') AND expires_at>now()) RETURNING w.id`,audit]);
 if(!updated.length)return reply({error:'사용 중인 구매권이 있거나 복구 기록을 찾지 못했습니다.'},409);
 }else if(owner&&action==='profile'){
 await sql.transaction([sql`INSERT INTO studio_info(work,note,credits,waiting,promos) VALUES(${work},${message},${String(b.credits||'').slice(0,200)},${b.waiting===true},${b.promos===true}) ON CONFLICT(work) DO UPDATE SET note=excluded.note,credits=excluded.credits,waiting=excluded.waiting,promos=excluded.promos`,audit]);
 }else if(!w.hidden&&user&&!owner&&!admin&&action==='hit'&&Number.isSafeInteger(b.ep)&&Number.isSafeInteger(b.cut)&&b.cut>0&&b.cut<=10000){
 await sql`INSERT INTO studio_hits(work,ep,reader,furthest) SELECT ${work},${b.ep},${actor},${b.cut} FROM webtoon_creator_works WHERE id=${work} AND payload->'episodes' @> jsonb_build_array(jsonb_build_object('num',${b.ep}::int)) ON CONFLICT(work,ep,reader,day) DO UPDATE SET furthest=greatest(studio_hits.furthest,excluded.furthest)`;
 }else if(!w.hidden&&user&&!owner&&action==='review'&&[1,2,3,4,5].includes(b.stars)){
 await sql`INSERT INTO studio_reviews(work,reader,stars,review) VALUES(${work},${actor},${b.stars},${message}) ON CONFLICT(work,reader) DO UPDATE SET stars=excluded.stars,review=excluded.review,added=now()`;
 }else if(!w.hidden&&user&&!owner&&action==='wait'&&Number.isInteger(b.ep)&&b.ep>(await policy()).free&&b.ep<=2147483647){
 const [,rows]=await sql.transaction([sql`SELECT pg_advisory_xact_lock(hashtextextended(${actor+'-wait'},0))`,
 sql`INSERT INTO studio_pass(reader,work,ep) SELECT ${actor},${work},${b.ep} FROM studio_info i JOIN webtoon_creator_works w ON w.id=i.work WHERE i.work=${work} AND waiting AND EXISTS (SELECT 1 FROM jsonb_array_elements(w.payload->'episodes') e WHERE e->'num'=to_jsonb(${b.ep}::int) AND (e->>'releaseAt' IS NULL OR (e->>'releaseAt')::bigint BETWEEN 1 AND extract(epoch FROM now())*1000))
 AND NOT EXISTS(SELECT 1 FROM studio_pass WHERE reader=${actor} AND granted>now()-interval '24 hours') ON CONFLICT(reader,work,ep) DO UPDATE SET granted=now() RETURNING ep`]);
 if(!rows.length)return reply({error:'무료 이용 후 24시간이 지나야 다시 사용할 수 있습니다.'},409);
 }else return deny();
 return reply({ok:true});
}