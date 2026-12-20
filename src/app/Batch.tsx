'use client';
import {useState} from 'react';

export async function upload(file:File){
 const data=new FormData(); data.append('files',file);
 const result=await fetch('/api/uploads',{method:'POST',body:data});
 const response=await result.json();
 if(!result.ok||!response.assets?.[0]?.url)throw Error(response.error||'이미지 업로드 실패');
 return String(response.assets[0].url);
}

// Read one image at a time so a large archive never expands into memory all at once.
async function entries(file:File){
 const tail=new DataView(await file.slice(Math.max(0,file.size-65557)).arrayBuffer());
 let end=tail.byteLength-22;
 while(end>=0&&tail.getUint32(end,true)!==0x06054b50)end--;
 if(end<0)throw Error('ZIP 형식을 확인해 주세요.');
 const count=tail.getUint16(end+10,true),size=tail.getUint32(end+12,true),start=tail.getUint32(end+16,true);
 if(count>10000||size>8e6||start+size>file.size)throw Error('ZIP을 나누어 주세요.');
 const index=new DataView(await file.slice(start,start+size).arrayBuffer());
 const list:{name:string;read:()=>Promise<File>}[]=[];
 for(let n=0,p=0;n<count;n++){
  if(index.getUint32(p,true)!==0x02014b50)throw Error('잘못된 ZIP입니다.');
  const len=index.getUint16(p+28,true), flags=index.getUint16(p+8,true),method=index.getUint16(p+10,true);
  const name=new TextDecoder(flags&2048?'utf-8':'euc-kr').decode(new Uint8Array(index.buffer,p+46,len)).replace(/\\/g,'/');
  const offset=index.getUint32(p+42,true),compressed=index.getUint32(p+20,true),bytes=index.getUint32(p+24,true),crc=index.getUint32(p+16,true);
  p+=46+len+index.getUint16(p+30,true)+index.getUint16(p+32,true);
  if(!/\.(png|webp|jpe?g)$/i.test(name)||/(^|\/)(\.|__MACOSX)/.test(name))continue;
  if(flags&1||![0,8].includes(method)||bytes>25000000||compressed>26000000)throw Error(name+' · 암호나 크기, 압축 방식을 확인하세요.');
  list.push({name,read:async()=>{
   const header=new DataView(await file.slice(offset,offset+30).arrayBuffer());
   if(header.getUint32(0,true)!==0x04034b50)throw Error(name);
   const pos=offset+30+header.getUint16(26,true)+header.getUint16(28,true);
   const blob=file.slice(pos,pos+compressed);
   const stream=method===8?blob.stream().pipeThrough(new DecompressionStream('deflate-raw')):blob.stream();
   const reader=stream.getReader(),buf=new Uint8Array(bytes);let used=0;
   while(true){const chunk=await reader.read();if(chunk.done)break;
    if(used+chunk.value.length>bytes){await reader.cancel();throw Error(name)}
    buf.set(chunk.value,used);used+=chunk.value.length;
   }
   if(used!==bytes||checksum(buf)!==crc)throw Error(name+' · 손상된 파일입니다.');
   return new File([buf],name.split('/').pop()!,{type:/\.webp$/i.test(name)?'image/webp':/\.png$/i.test(name)?'image/png':'image/jpeg'});
  }});
 }
 return list.sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true}));
}
const table=Array.from({length:256},(_,c)=>{for(let i=0;i<8;i++)c=(c&1)?(0xedb88320^(c>>>1)):c>>>1;return c});
function checksum(bytes:Uint8Array){let c=-1;for(let i=0;i<bytes.length;i++)c=table[(c^bytes[i])&255]^(c>>>8);return (c^-1)>>>0}

export function Batch({work,compress}:{work:{id:string;title:string;episodes:{num:number}[]};compress:(file:File)=>Promise<File>}){
 const [busy,set]=useState(false),[msg,status]=useState('');
 return <details className="py-3"><summary className="font-bold cursor-pointer">여러 회차 ZIP 일괄 등록</summary>
 <p className="my-3 text-sm">{work.title} · ZIP 안에 ‘01 첫 만남’, ‘02 다시 만난 날’처럼 회차별 폴더를 만드세요. 기존 회차는 건너뜁니다. 날짜를 비우면 임시저장합니다.</p>
 <form className="space-y-3" onSubmit={async e=>{
 e.preventDefault();if(busy)return;
 const data=new FormData(e.currentTarget),file=data.get('zip') as File;
 const date=String(data.get('date')),first=date?Date.parse(date):0;
 if(date&&!(first>Date.now()))return status('미래의 공개 시간을 선택하세요.');
 set(true);
 try{
 const files=await entries(file);
 const groups=new Map<number,{folder:string;items:typeof files}>();
 for(const item of files){
 const folder=item.name.split('/').slice(-2,-1)[0]||'',num=Number(folder.match(/^(?:제\s*)?(\d+)/)?.[1]);
 if(!Number.isSafeInteger(num)||num<1||num>2147483647)throw Error('폴더 앞에 회차 번호가 필요합니다. '+item.name);
 if(work.episodes.some(ep=>ep.num===num))continue;
 if(!groups.has(num))groups.set(num,{folder,items:[]});
 const group=groups.get(num)!;if(group.folder!==folder)throw Error('회차 번호 중복 '+num);
 group.items.push(item);
 }
 if(!groups.size)return status('새로 등록할 회차가 없습니다.');
 const nums=Array.from(groups.keys()).sort((a,b)=>a-b);
 if(!confirm(work.title+' · '+nums.join(', ')+'화 '+(date?'매일 1화씩 예약':'임시저장')+'할까요?'))return;
 let done=0;
 for(const num of nums){
 const {folder,items}=groups.get(num)!;
 const cuts:{img:string}[]=[];
 const checkpoints:string[]=[];
 for(const item of items){
 status(num+'화 · '+(cuts.length+1)+' / '+items.length+'컷 · 완료 '+done+'화');
 const original=await item.read();
 const hash=await crypto.subtle.digest('SHA-256',await original.arrayBuffer());
 const key='ws-upload-v1:'+work.id+':'+num+':'+Array.from(new Uint8Array(hash)).join('-');
 let img='';
 try{img=sessionStorage.getItem(key)||''}catch{}
 if(!img){img=await upload(await compress(original));try{sessionStorage.setItem(key,img)}catch{}}
 checkpoints.push(key);
 cuts.push({img});
 }
 const episode={num,title:folder.replace(/^(?:제\s*)?\d+\s*화?[\s._-]*/,'')||num+'화',cuts,releaseAt:first?first+done*86400000:0};
 const res=await fetch('/api/creator/works',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:work.id,episode,editing:false})});
 if(!res.ok)throw Error(num+'화 · '+(await res.json()).error);
 for(const key of checkpoints)try{sessionStorage.removeItem(key)}catch{}
 done++;
 }
 status(done+'개 회차 저장 완료. 새로고침으로 목록을 확인하세요.');
 }catch(err){status(String(err)+' · 일부 저장된 경우 새로고침 후 다시 선택하세요.')}finally{set(false)}
 }}>
 <fieldset disabled={busy} className="space-y-3"><input className="w-full" type="file" name="zip" accept=".zip" required/>
 <label className="block">첫 공개 일시 · 이후 24시간 간격<input className="block max-w-full" type="datetime-local" name="date"/></label>
 <button className="rounded-lg bg-amber-400 text-slate-950 font-bold p-3">회차 확인 후 등록</button></fieldset></form>
 <p role="status">{msg}</p></details>
}