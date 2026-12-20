'use client';

import { useEffect, useState } from 'react';

type Member = {
  id: string; name: string; email: string; role: 'reader' | 'creator';
  joined: string; login: string | null; paid: boolean; suspended: boolean; works: number;
};

const day = (time: string | number) => new Date(new Date(time).getTime() + 9 * 3600000).toISOString().slice(0, 10);
const stamp = (time: string | null) => time ? new Date(time).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '기록 없음';
const roleName = (m: Member) => m.role === 'reader' ? '독자' : '작가';

function download(rows: Member[]) {
  const table = [['닉네임','이메일','유형','가입일','최근 로그인','유료 이용권','등록 작품','상태'],
    ...rows.map(m => [m.name,m.email,roleName(m),stamp(m.joined),stamp(m.login),
      m.paid ? '보유' : '없음',String(m.works),m.suspended ? '정지' : '정상'])];
  const xml = table.map(row => '<Row>' + row.map(value => {
    const safe = value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    return '<Cell><Data ss:Type="String">' + safe + '</Data></Cell>';
  }).join('') + '</Row>').join('');
  const file = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="회원"><Table>' +
    xml + '</Table></Worksheet></Workbook>';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([file], {type:'application/vnd.ms-excel'}));
  link.download = '웹툰스튜디오_회원.xml';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export default function MemberPanel() {
  const [data,setData] = useState<{rows:Member[]; now:number} | null>(null);
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState('');
  const [limit,setLimit] = useState(20);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [refresh,setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/admin/members',{cache:'no-store',signal:controller.signal});
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setError('회원 조회 실패 · 총괄 관리자 로그인을 확인해 주세요.');
        }
      }
    }
    void read();
    const timer = window.setInterval(() => void read(), 30000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [refresh]);

  async function change(m: Member) {
    const action = m.suspended ? '정지 해제' : '이용 정지';
    if (!window.confirm(m.name + ' (' + m.email + ') 계정을 ' + action + '하시겠습니까?')) return;
    setBusy(true);
    try {
      const response = await fetch('/api/admin/members',{method:'PATCH',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:m.id,suspended:!m.suspended})});
      if (!response.ok) throw new Error();
      setRefresh(n => n + 1);
    } catch { setError('회원 상태를 변경하지 못했습니다. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }

  const rows = data?.rows ?? [];
  const today = day(data?.now ?? Date.now());
  const stats = [
    ['전체 회원',rows.length],['오늘 가입',rows.filter(m => day(m.joined) === today).length],
    ['이번 달 가입',rows.filter(m => day(m.joined).slice(0,7) === today.slice(0,7)).length],
    ['독자',rows.filter(m => m.role === 'reader').length],['작가',rows.filter(m => m.role === 'creator').length],
    ['유료 회원',rows.filter(m => m.paid).length]
  ];
  const visible = rows.filter(m => (!filter || filter === m.role || (filter === 'paid' && m.paid) ||
    (filter === 'blocked' && m.suspended)) && (m.name+' '+m.email).toLowerCase().includes(query.trim().toLowerCase()));

  return <section className="min-w-0 space-y-4">
    <div className="flex items-center justify-between">
      <h2 className="text-xl font-bold">회원 관리</h2>
      <button type="button" className="p-2 text-sm" onClick={() => setRefresh(n => n+1)}>새로고침</button>
    </div>
    {error && <p role="alert" className="text-rose-400">{error}</p>}
    {!data && !error && <p>회원 조회 중…</p>}
    {data && <>
      <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {stats.map(([label,value]) => <div key={label} className="rounded-lg bg-slate-900 p-2">
          <dt className="text-xs text-slate-300">{label}</dt><dd className="text-lg font-bold">{value}명</dd>
        </div>)}
      </dl>
      <div className="flex flex-wrap gap-2">
        <input type="search" aria-label="닉네임 또는 이메일 검색" placeholder="닉네임 또는 이메일" value={query}
          onChange={e => { setQuery(e.target.value); setLimit(20); }} className="min-w-0 flex-1 rounded-lg bg-slate-900 p-3" />
        <select aria-label="회원 필터" className="rounded-lg bg-slate-900 p-2" value={filter}
          onChange={e => { setFilter(e.target.value); setLimit(20); }}>
          <option value="">전체</option><option value="reader">독자</option><option value="creator">작가</option>
          <option value="paid">유료 회원</option><option value="blocked">이용 정지</option>
        </select>
      </div>
      <div className="flex items-center justify-between text-sm">
        <span>최근 가입순 · {visible.length}명</span>
        <button type="button" disabled={!visible.length} onClick={() => download(visible)} className="rounded-lg bg-slate-800 p-2">엑셀 다운로드</button>
      </div>
      {visible.slice(0,limit).map(m => <details key={m.id} className="border-t border-slate-700 pt-3 text-sm">
        <summary className="cursor-pointer break-all"><strong>{m.name}</strong> · {roleName(m)} {m.paid && '· 유료'} {m.suspended && '· 정지'}
          <span className="block text-slate-300">{m.email} · {day(m.joined)} 가입</span>
        </summary>
        <div className="space-y-1 py-3">
          <p>가입일시 {stamp(m.joined)}</p><p>최근 로그인 {stamp(m.login)}</p>
          <p>유료 이용권 {m.paid ? '보유' : '없음'} · 등록 작품 {m.works}편</p>
          <button type="button" disabled={busy} onClick={() => void change(m)} className="rounded-lg border border-rose-400 p-2 text-rose-300">
            {m.suspended ? '정지 해제' : '이용 정지'}
          </button>
        </div>
      </details>)}
      {visible.length > limit && <button type="button" onClick={() => setLimit(n => n+20)} className="w-full p-3">회원 더 보기</button>}
    </>}
  </section>;
}
