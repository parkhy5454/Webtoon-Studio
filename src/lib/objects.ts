export const useR2=()=>!!(process.env.R2_ACCOUNT_ID&&process.env.R2_BUCKET&&process.env.R2_API_TOKEN);
async function object(id:string,body?:Uint8Array<ArrayBuffer>){
 if(!useR2())throw Error('Storage unavailable');
 const url='https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(process.env.R2_ACCOUNT_ID!)+'/r2/buckets/'+encodeURIComponent(process.env.R2_BUCKET!)+'/objects/'+encodeURIComponent(id);
 const response=await fetch(url,{method:body?'PUT':'GET',body,headers:{Authorization:'Bearer '+process.env.R2_API_TOKEN!,'Content-Type':'application/octet-stream'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('Storage status '+response.status);
 return response;
}
export async function storeAsset(id:string,bytes:Buffer){
 if(!useR2())return bytes.toString('base64');
 await object(id,new Uint8Array(bytes));
 return 'r2:'+id;
}
export async function readAsset(value:string){
 return value.startsWith('r2:')?new Uint8Array(await (await object(value.slice(3))).arrayBuffer()):new Uint8Array(Buffer.from(value,'base64'));
}