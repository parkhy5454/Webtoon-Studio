'use client';
import {useState,useEffect} from 'react';
type Work={freeCount?:number;id:string;title:string;authorName:string;authorId:string;genre:string;episodes:{num:number}[]};
type Info={promos:boolean;work:string;featured:boolean;waiting:boolean;credits:string;note:string};
type Report={income:{work_id:string;period:string;net:string;pending:string;earned:string|null;settled:string}[];contacts?:{id:string;topic:string;message:string;email:string}[];recentReviews?:{work:string;reader:string;review:string}[];works:{id:string;title:string;author:string;episodes:number;deleted:boolean;hidden:boolean;views:string;readers:string;subscribers:string;sales:string}[];
daily:{work:string;ep:number;day:string;views:string;progress:string}[];
versions:{id:string;work:string;saved:string}[];
totals?:{members:string;authors:string;today:string;readers:string;invited:string;converted:string;rewards:string;paying:string};orders?:{id:string;product:string;settled:number|null;due:string|null;status:string;amount:number;refunded:number;fees:number|null;work_id:string}[];
log?:{id:string;action:string;target:string;at_time:string}[]};
const btn="rounded-lg border border-slate-400 px-3 py-2 text-sm font-semibold";
const box="space-y-3 py-4 border-b border-slate-600";
const field="w-full rounded-lg bg-white text-slate-900 p-3 border border-slate-400";
export async function send(action:string,work:string,body:Record<string,unknown>={}){
 const res=await fetch('/api/studio',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,action,work})});
 if(!res.ok)throw new Error((await res.json()).error||'처리하지 못했습니다.');
}
function useData<T>(url:string){
 const [data,set]=useState<T>(),[error,fail]=useState(false),[rev,refresh]=useState(0);
 useEffect(()=>{let live=true;fail(false);set(undefined);
 fetch('/api/studio?'+url,{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(v=>{if(live)set(v)}).catch(()=>{if(live)fail(true)});
 return ()=>{live=false}
 },[url,rev]);
 return {data,error,reload:()=>refresh(x=>x+1)};
}
export function Discover({works,favorites,open}:{works:Work[];favorites:string[];open:(id:string)=>void}){
 const [days,set]=useState(7);
 const {data}=useData<{ad?:{link:string;message:string};news:string;ranking:{work:string;views:number}[];info:Info[]}>('public&days='+days);
 if(!data)return null;
 const genres=works.filter(w=>favorites.includes(w.id)).flatMap(w=>w.genre.split(/[,/]/).map(v=>v.trim()));
 const picks=works.filter(w=>w.episodes.length&&!favorites.includes(w.id)&&w.genre.split(/[,/]/).some(g=>genres.includes(g.trim()))).slice(0,5);
 return <section className={box}>
 {data.ad&&<a className="block text-sm underline" href={data.ad.link} target="_blank" rel="noopener noreferrer sponsored">광고 · {data.ad.message}</a>}
 {data.news&&<p className="font-bold text-amber-300">공지 · {data.news}</p>}
 {works.filter(w=>data.info.some(i=>i.featured&&i.work===w.id)).map(w=><button className={btn} key={w.id} onClick={()=>open(w.id)}>추천작 · {w.title}</button>)}
 {picks.length>0&&<div className="flex flex-wrap gap-2"><strong className="w-full">내가 좋아하는 장르</strong>{picks.map(w=><button className={btn} key={w.id} onClick={()=>open(w.id)}>{w.title}</button>)}</div>}
 <div className="flex items-center justify-between"><h2 className="font-bold">인기 TOP 10</h2><select className={btn} value={days} onChange={e=>set(+e.target.value)}><option value={1}>오늘</option><option value={7}>최근 7일</option><option value={30}>최근 30일</option></select></div>
 {data.ranking.length===0&&<p className="text-sm">첫 독자의 열람을 기다리고 있어요.</p>}
 {data.ranking.map((r,i)=>{const w=works.find(v=>v.id===r.work);return w&&<button className="flex w-full gap-3 text-left" key={r.work} onClick={()=>open(r.work)}><b className="text-amber-400">{i+1}</b>{w.title}<span className="ml-auto">{r.views}회</span></button>})}
 </section>
}
export function Detail({work,works,open,member}:{work:Work;works:Work[];open:(id:string)=>void;member:boolean}){
 const {data}=useData<{info:Info[]}>('public');
 const info=data?.info.find(v=>v.work===work.id);
 const {data:reviews,reload}=useData<{reviews:{display_name:string;stars:number;review:string}[]}>('reviews&work='+encodeURIComponent(work.id));
 const [msg,set]=useState('');
 return <section className={box}>
 <details><summary className="cursor-pointer font-bold">{work.authorName} 작가의 작품</summary>
 {works.filter(w=>w.authorId===work.authorId).map(w=><button key={w.id} className={btn} onClick={()=>open(w.id)}>{w.title}</button>)}</details>
 {info?.credits&&<p>{info.credits}</p>}{info?.note&&<p>연재 안내 · {info.note}</p>}
 {info?.waiting&&work.episodes.some(e=>e.num>(work.freeCount??5))&&<form className="flex flex-wrap gap-2" onSubmit={async e=>{e.preventDefault();const ep=Number(new FormData(e.currentTarget).get('ep'));try{await send('wait',work.id,{ep});location.assign('/?work='+encodeURIComponent(work.id)+'&episode='+ep)}catch(e){set(String(e))}}}>
 <strong className="w-full">기다리면 무료 · 하루 한 편, 24시간 열람</strong>
 <select name="ep" className={btn}>{work.episodes.filter(e=>e.num>(work.freeCount??5)).map(e=><option key={e.num} value={e.num}>{e.num}화</option>)}</select><button className={btn} disabled={!member}>{member?'무료로 열기':'로그인 필요'}</button></form>}
 <details><summary className="cursor-pointer">별점과 리뷰</summary>
 {member&&<form className={box} onSubmit={async e=>{e.preventDefault();const d=new FormData(e.currentTarget);try{await send('review',work.id,{stars:Number(d.get('stars')),message:d.get('message')});reload();set('저장했습니다.')}catch(e){set(String(e))}}}>
 <select className={btn} name="stars">{[5,4,3,2,1].map(n=><option key={n} value={n}>{n}점</option>)}</select>
 <input className={field} name="message" maxLength={500} placeholder="작품에 대한 한마디"/><button className={btn}>내 리뷰 저장</button></form>}
 {reviews?.reviews.map((r,i)=><p className="break-words py-2" key={i}>★ {r.stars} · {r.display_name}　{r.review}</p>)}</details>
 <p role="status">{msg}</p></section>
}
export function Console({admin=false}:{admin?:boolean}){
 const {data,error,reload}=useData<Report>(admin?'admin':'creator');
 const {data:meta,reload:refresh}=useData<{info:Info[];policy:{price:number;share:number;free:number}}>('public');
 const [msg,set]=useState('');
 async function act(action:string,id:string,body={}){
 try{await send(action,id,body);set('저장했습니다. 작품 목록은 새로고침하면 갱신됩니다.');reload();refresh()}catch(e){set(String(e))}
 }
 if(!data)return <button type="button" className={btn} onClick={reload}>{error?'통계 다시 불러오기':'통계를 불러오는 중…'}</button>;
 const total=data.totals;
 return <section className={box}>
 <h2 className="font-bold text-lg">{admin?'운영 대시보드':'작품 통계 · 연재 설정 · 복구'}</h2>
 {total&&<><p>회원 {total.members}명 · 오늘 가입 {total.today}명 · 작가 {total.authors}명</p>
 <p>오늘 열람 {total.readers}명 · 유료 결제 회원 {total.paying}명</p>
 <p>초대 가입 {total.invited}명 · 첫 결제 {total.converted}명 · 발급 {total.rewards}장</p>
 <details><summary>홍보 배너 예약</summary><form className={box} onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);void act('ad','',{message:d.get('message'),link:d.get('link'),start:new Date(String(d.get('start'))).toISOString(),end:new Date(String(d.get('end'))).toISOString()})}}>
 <input className={field} name="message" placeholder="광고 문구" required/><input name="link" className={field} type="url" required placeholder="https://"/>
 시작<input type="datetime-local" name="start" required className={field}/>종료<input type="datetime-local" name="end" required className={field}/><button className={btn}>예약</button></form></details>
 {meta?.policy&&<details><summary>운영 정책 변경</summary><form onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);if(confirm('무료 범위는 즉시, 가격과 정산율은 새 주문부터 적용할까요?'))void act('policy','',{price:Number(d.get('price')),share:Number(d.get('share')),free:Number(d.get('free'))})}}>
 <label>30일 이용권 가격<input required className={field} name="price" type="number" defaultValue={meta.policy.price}/></label>
 <label>무료 공개 회차<input required className={field} name="free" type="number" defaultValue={meta.policy.free}/></label>
 <label>작가 정산율 (%)<input required className={field} name="share" type="number" defaultValue={meta.policy.share}/></label>
 <button className={btn}>저장</button></form></details>}
 <form className="space-y-2" onSubmit={e=>{e.preventDefault();void act('notice','',{message:new FormData(e.currentTarget).get('message')})}}><input className={field} name="message" maxLength={500} placeholder="홈 공지 입력 · 비워서 저장하면 내립니다"/><button className={btn}>공지 저장</button></form></>}
 <p>작품 {data.works.length}편 · 등록 {data.works.reduce((s,w)=>s+Number(w.episodes||0),0)}화 · 누적 결제액(환불 제외) {data.works.reduce((s,w)=>s+Number(w.sales),0).toLocaleString()}원</p>
 <p className="text-xs">조회는 집계 시작 후 로그인 독자별 하루 한 회차당 1회로 계산합니다.</p>
 <p role="status">{msg}</p>
 {data.works.map(w=>{const info=meta?.info.find(i=>i.work===w.id);return <details className={box} key={w.id}><summary className="cursor-pointer font-bold">{w.deleted?'휴지통 · ':w.hidden?'비공개 · ':''}{w.title} · {w.author}</summary>
 <p>조회 {w.views}회 · 독자 {w.readers}명 · 유료 {w.subscribers}명 · {Number(w.sales).toLocaleString()}원</p>
 {w.hidden?((w.deleted&&!admin)||(!w.deleted&&admin))&&<button className={btn} onClick={()=>confirm('작품을 복구할까요?')&&act('restore',w.id)}>복구</button>:admin?<div className="flex gap-2"><button className={btn} onClick={()=>act('feature',w.id)}>{info?.featured?'추천 해제':'홈 추천'}</button><button className={btn} onClick={()=>confirm('작품을 비공개로 변경할까요?')&&act('hide',w.id)}>비공개</button></div>:meta&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);void act('profile',w.id,{credits:d.get('credits'),message:d.get('message'),waiting:d.has('wait'),promos:d.has('promos')})}}>
 <input name="credits" className={field} defaultValue={info?.credits} maxLength={200} placeholder="원작 · 글 · 그림 · 저작권 정보"/>
 <input name="message" className={field} defaultValue={info?.note} maxLength={500} placeholder="연재 요일, 휴재 및 복귀 안내"/>
 <label className="block"><input name="wait" type="checkbox" defaultChecked={info?.waiting}/> 기다리면 무료 참여 (24시간 1편 · 정산 제외)</label><label className="block"><input name="promos" type="checkbox" defaultChecked={info?.promos}/> 신규 가입·7일 출석 보상 참여 (7일 무료 · 정산 제외)</label><button className={btn}>참여 및 정보 저장</button></form>}
 {!admin&&<details><summary>작품 전체 수정 이력 · 최근 20개</summary>{data.versions.filter(v=>v.work===w.id).map(v=><button key={v.id} className={btn} onClick={()=>confirm('모든 회차와 작품 정보를 해당 시점으로 되돌릴까요?')&&act('version',w.id,{version:v.id})}>{new Date(v.saved).toLocaleString('ko-KR')} 복원</button>)}</details>}
 <h4>월별 정산 · 수수료 확정분 기준</h4>
 {data.income.filter(m=>m.work_id===w.id).map(m=><div key={m.period}><p>{m.period} · 매출 {Number(m.net).toLocaleString()}원 · 작가 몫 {Number(m.earned).toLocaleString()}원 · 수수료 대기 {m.pending}건 · 지급 기록 {Number(m.settled).toLocaleString()}원</p>
 <progress aria-label="월별 작가 수익" className="w-full" value={Number(m.earned)} max={Math.max(1,...data.income.filter(r=>r.work_id===w.id).map(r=>Number(r.earned)))}/></div>)}
 {data.daily.filter(d=>d.work===w.id).slice(0,30).map(d=><p key={d.day+d.ep}>{String(d.day).slice(0,10)} · {d.ep}화 · {d.views}회 · 평균 도달 {d.progress}컷</p>)}
 </details>})}
 {data.recentReviews&&<details><summary>최근 리뷰 관리</summary>{data.recentReviews.map(r=><div key={r.work+r.reader} className={box}>{data.works.find(w=>w.id===r.work)?.title} · {r.review} <button className={btn} onClick={()=>confirm('리뷰를 삭제할까요?')&&act('removeReview',r.work,{reader:r.reader})}>삭제</button></div>)}</details>}
 {data.contacts&&<details><summary>제휴 문의 {data.contacts.length}건</summary>{data.contacts.map(c=><p className="break-all" key={c.id}>{c.topic} · {c.email} · {c.message} <button className={btn} onClick={()=>act('handled',c.id)}>처리 완료</button></p>)}</details>}
 {data.orders&&<details><summary>최근 결제·환불 내역</summary>{data.orders.map(o=><p className="break-all" key={o.id}>{data.works.find(w=>w.id===o.work_id)?.title} · {o.product} · {o.id} · {o.status} · 결제 {o.amount}원 · 환불 {o.refunded}원 · 수수료 {o.fees??'미확정'} {o.settled!=null?'지급 기록 '+o.settled+'원':Number(o.due)>0&&<button className={btn} onClick={()=>confirm('작가에게 '+o.due+'원을 이미 지급했나요? 지급 사실만 기록하며 송금되지 않습니다.')&&act('settled',o.id,{due:o.due})}>지급 완료 기록</button>}</p>)}</details>}
 {data.log&&<details><summary>최근 운영 기록</summary>{data.log.map(l=><p key={l.id}>{new Date(l.at_time).toLocaleString('ko-KR')} · {l.action} · {l.target}</p>)}</details>}
 <button className={btn} onClick={()=>{const link=document.createElement('a');link.download='월별정산.csv';link.href=URL.createObjectURL(new Blob(['\uFEFF월,작품,매출,작가몫,수수료대기건수,지급기록\r\n'+data.income.map(m=>[m.period,'"작품 · '+String(data.works.find(w=>w.id===m.work_id)?.title).replace(/"/g,'""')+'"',m.net,m.earned??0,m.pending,m.settled].join(',')).join('\r\n')],{type:'text/csv'}));link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000)}}>월별 정산 CSV</button>
 <button className={btn} onClick={()=>window.print()}>인쇄 / PDF 저장</button>
 <button className={btn} onClick={()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF작품,조회,독자,유료,매출\r\n'+data.works.map(w=>['"작품 · '+w.title.replace(/"/g,'""')+'"',w.views,w.readers,w.subscribers,w.sales].join(',')).join('\r\n')],{type:'text/csv'}));a.download='작품통계.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)}}>통계 CSV</button>
 </section>
}
export function EmailCheck(){
 const {data,reload}=useData<{enabled:boolean;verified:boolean}>('email');
 const [msg,set]=useState('');
 if(!data?.enabled)return null;
 if(data.verified)return <p>이메일 인증 완료</p>;
 async function check(code:string){try{await send('email','',{code});if(code)reload();else set('인증번호를 발송했습니다.')}catch(e){set(String(e))}}
 return <details><summary className="cursor-pointer font-bold">이메일 인증</summary><button className={btn} onClick={()=>check('')}>인증번호 받기</button>
 <form onSubmit={e=>{e.preventDefault();void check(String(new FormData(e.currentTarget).get('code')))}}><input name="code" className={field} required inputMode="numeric" pattern="[0-9]{6}" placeholder="인증번호 6자리"/><button className={btn}>인증하기</button></form><p role="status">{msg}</p></details>
}
export function Bonus({works}:{works:Work[]}){
 const {data,reload}=useData<{summary:{days:number;checked:boolean;verified:boolean;fresh:boolean};history:{kind:string;work:string;expires:string}[]}>('bonus');
 const {data:meta}=useData<{info:Info[]}>('public');
 const [msg,set]=useState('');
 if(!data||!meta)return null;
 const eligible=works.filter(w=>meta.info.some(i=>i.work===w.id&&i.promos));
 return <section className={box}><h2 className="font-bold">7일 출석 · 최근 일주일 {data.summary.days}일</h2>
 <button className={btn} disabled={data.summary.checked} onClick={()=>send('checkin','').then(reload).catch(e=>set(String(e)))}>{data.summary.checked?'오늘 출석 완료':'오늘 출석하기'}</button>
 <p>가입 후 7일 이내 또는 7일 연속 출석하면 참여작 1편을 7일간 무료로 볼 수 있어요. 각 혜택은 계정당 1회입니다.</p>
 {!eligible.length?<p>현재 참여 작품이 없습니다.</p>:!data.summary.verified?<p>설정에서 이메일 인증 후 신청하세요.</p>:['welcome','attendance'].map(kind=>data.history.some(x=>x.kind===kind)||(kind==='welcome'?!data.summary.fresh:Number(data.summary.days)<7)?null:
 <form key={kind} onSubmit={e=>{e.preventDefault();const id=String(new FormData(e.currentTarget).get('work'));if(confirm('선택 작품에 7일 이용권을 사용하시겠습니까?'))void send('bonus',id,{kind}).then(()=>location.assign('/?work='+encodeURIComponent(id)+'&episode=1')).catch(e=>set(String(e)))}}>
 <select name="work" className={field}>{eligible.map(w=><option key={w.id} value={w.id}>{w.title}</option>)}</select><button className={btn}>{kind==='welcome'?'가입':'출석'} 혜택 사용</button></form>)}
 {data.history.map(x=><p key={x.kind}>{works.find(w=>w.id===x.work)?.title} · {new Date(x.expires).toLocaleString('ko-KR')} 만료</p>)}<p role="status">{msg}</p></section>
}
export function Contact(){
 const [msg,set]=useState('');
 return <details><summary className="cursor-pointer">판권 · 기업 웹툰 · 광고 문의</summary>
 <form className={box} onSubmit={async e=>{e.preventDefault();const form=e.currentTarget,d=new FormData(form);try{await send('contact','',{topic:d.get('topic'),message:d.get('message')});form.reset();set('문의가 접수되었습니다.')}catch(e){set(String(e))}}}>
 <select name="topic" className={field}><option>판권·영상화</option><option>기업 웹툰</option><option>광고 제휴</option></select>
 <textarea name="message" className={field} maxLength={500} required placeholder="작품명과 문의 내용을 입력하세요. 가입 이메일이 운영자에게 표시됩니다."/>
 <button className={btn}>문의 등록</button><p role="status">{msg}</p></form></details>
}