import { getSql } from '@/lib/db';
let ready: Promise<void> | undefined;
export function ensureStudio(){
  return ready ??= install().catch(e=>{ready=undefined;throw e});
}
async function install(){
 const sql=getSql();
 await sql.transaction([
 // 여러 서버가 동시에 켜져도 표 준비 작업이 한 번에 하나씩만 돌도록 줄을 세웁니다.
 sql`SELECT pg_advisory_xact_lock(727274001)`,
 sql`CREATE TABLE IF NOT EXISTS studio_versions(id bigserial primary key, work text not null, saved timestamptz default now(), payload jsonb not null)`,
 sql`CREATE INDEX IF NOT EXISTS studio_version_idx ON studio_versions(work,id DESC)`,
 sql`DO $do$
 BEGIN
 IF to_regproc('studio_save') IS NULL THEN
 CREATE FUNCTION studio_save() RETURNS trigger LANGUAGE plpgsql AS $fn$
 BEGIN
 IF OLD.payload IS DISTINCT FROM NEW.payload THEN
 INSERT INTO studio_versions(work,payload) VALUES(OLD.id,OLD.payload);
 DELETE FROM studio_versions WHERE work=OLD.id AND id IN (SELECT id FROM studio_versions WHERE work=OLD.id ORDER BY id DESC OFFSET 20);
 END IF;
 RETURN NEW;
 END $fn$;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='studio_snapshot' AND tgrelid='webtoon_creator_works'::regclass) THEN
 CREATE TRIGGER studio_snapshot BEFORE UPDATE OF payload ON webtoon_creator_works FOR EACH ROW EXECUTE FUNCTION studio_save();
 END IF;
 END $do$`,
 sql`CREATE TABLE IF NOT EXISTS studio_log(id bigserial primary key, actor text, action text, target text, at_time timestamptz default now())`,
 sql`CREATE TABLE IF NOT EXISTS studio_hits(work text, ep int, reader text, day date default (now() at time zone 'Asia/Seoul')::date, furthest int, primary key(work,ep,reader,day))`,
 sql`CREATE INDEX IF NOT EXISTS studio_hits_day ON studio_hits(day,work)`,
 sql`CREATE TABLE IF NOT EXISTS studio_info(work text primary key, note text default '', credits text default '', waiting boolean default false, featured boolean default false)`,
 sql`ALTER TABLE studio_info ADD COLUMN IF NOT EXISTS promos boolean default false`,
 sql`CREATE TABLE IF NOT EXISTS studio_bonus(reader text, work text, kind text,expires timestamptz,primary key(reader,kind))`,
 sql`CREATE TABLE IF NOT EXISTS studio_days(reader text, day date default (now() at time zone 'Asia/Seoul')::date, primary key(reader,day))`,
 sql`CREATE TABLE IF NOT EXISTS studio_contacts(id bigserial primary key,member text,topic text,message text,created timestamptz default now(),handled boolean default false)`,
 sql`CREATE TABLE IF NOT EXISTS studio_paid_out(payment text primary key,amount int,recorded timestamptz default now())`,
 sql`CREATE TABLE IF NOT EXISTS studio_ads(id bigserial primary key, message text,link text,starts timestamptz,ends timestamptz)`,
 sql`CREATE TABLE IF NOT EXISTS studio_reviews(work text, reader text, stars int, review text, added timestamptz default now(), primary key(work,reader))`,
 sql`CREATE TABLE IF NOT EXISTS studio_pass(reader text, work text, ep int, granted timestamptz default now(), primary key(reader,work,ep))`,
 sql`CREATE TABLE IF NOT EXISTS studio_policy(singleton boolean primary key default true check(singleton),price int default 3900,free int default 5,share int default 70)`,
 sql`INSERT INTO studio_policy(singleton) VALUES(true) ON CONFLICT DO NOTHING`,
 sql`CREATE TABLE IF NOT EXISTS studio_emails(member text primary key, code text, sent timestamptz, attempts int default 0, verified timestamptz)`,
 sql`CREATE TABLE IF NOT EXISTS studio_limits(bucket text primary key, minute bigint, hits int)`,
 sql`CREATE TABLE IF NOT EXISTS studio_news(id bigserial primary key, message text, posted timestamptz default now())`
 ]);
}
export async function freeEpisodes(id?:string){
 if(!id)return [];
 const sql=getSql();
 return sql`SELECT p.work,p.ep FROM studio_pass p JOIN studio_info i ON i.work=p.work
 WHERE p.reader=${id} AND p.granted>now()-interval '24 hours'
 UNION SELECT work_id,episode_number FROM webtoon_payment_orders WHERE user_id=${id} AND product='episode' AND status IN ('PAID','PARTIAL_CANCELLED') AND expires_at>now()`;
}

export async function mail(to:string,subject:string,text:string){
 const key=process.env.RESEND_API_KEY,from=process.env.RESET_FROM_EMAIL;
 if(!key||!from)return false;
 const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({from,to:[to],subject,text}),signal:AbortSignal.timeout(5000)});
 return res.ok;
}
export async function ownerAlert(email:string){
 await mail(email,'웹툰스튜디오 관리자 로그인 알림',new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' (한국 시간) 관리자 로그인이 있었습니다. 본인이 아니라면 비밀번호를 변경하고 등록된 세션을 확인해 주세요.').catch(()=>false);
}

export async function policy(){
 const [row]=await getSql()`SELECT price,free,share FROM studio_policy`;
 return {price:Number(row.price),free:Number(row.free),share:Number(row.share)};
}