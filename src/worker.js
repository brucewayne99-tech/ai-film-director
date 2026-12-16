import { buildRequest } from './director.js';
import { buildImage } from './images.js';
const API='https://api.icreat.ai/v1';
const fail=(error,status=400)=>Response.json({error},{status});
async function samePassword(a,b){const hash=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));const [x,y]=await Promise.all([hash(a),hash(b)]);return x.reduce((d,v,i)=>d|(v^y[i]),0)===0}
export default {async fetch(request,env){
 const {pathname}=new URL(request.url);
 if(pathname==='/api/health'&&request.method==='GET')return Response.json({ok:true,service:'AI Film Director',version:'studio-v2'});
 if(!['/api/plan','/api/image','/api/video','/api/result'].includes(pathname))return fail('not found',404);
 if(request.method!=='POST')return fail('method not allowed',405);
 if(!env.ICREAT_API_KEY||!env.APP_PASSWORD)return fail('Configure ICREAT_API_KEY and APP_PASSWORD as Worker Secrets.',500);
 if(!(await samePassword(request.headers.get('x-app-password')??'',env.APP_PASSWORD)))return fail('Unauthorized',401);
 let path,body;
 try{
  const input=await request.json();
  if(pathname==='/api/plan'){[path,body]=['chat/completions',buildRequest(input)]}
  else if(pathname==='/api/image'){const img=buildImage(input);[path,body]=[`task/submit/${img.path}`,img.body]}
  else if(pathname==='/api/video'){
   const model=String(input.model||'').trim(),prompt=String(input.prompt||'').trim();
   if(!model||!prompt)throw Error('A model and prompt are required');
   if(prompt.length>12000)throw Error('Prompt is too long');
   const duration=Number(input.duration||5);
   if(!Number.isFinite(duration)||duration<1||duration>30)throw Error('Invalid duration');
   const ratio=['16:9','9:16','1:1'].includes(input.aspect)?input.aspect:'16:9';
   const content=[{type:'text',text:prompt}];
   if(input.mode==='i2v'){if(!/^https:\/\//i.test(String(input.image_url||'')))throw Error('Image-to-video requires an https image URL');content.push({type:'image_url',image_url:{url:String(input.image_url)}})}
   path=`task/submit/${model}`;
   body={content,ratio,resolution:String(input.resolution||'720p'),duration,generate_audio:false,watermark:false};
  }else{if(!input.task_id)throw Error('task_id is required');[path,body]=['task/result',{task_id:String(input.task_id)}]}
 }catch(e){return fail(e.message,400)}
 let upstream;try{upstream=await fetch(`${API}/${path}`,{method:'POST',headers:{authorization:`Bearer ${env.ICREAT_API_KEY}`,'content-type':'application/json'},body:JSON.stringify(body)})}catch{return fail('Could not reach iCreat',502)}
 if(!upstream.ok)return fail(`iCreat ${upstream.status}: ${(await upstream.text()).slice(0,500)}`,502);
 return new Response(upstream.body,{status:upstream.status,headers:{'content-type':upstream.headers.get('content-type')||'application/json','cache-control':'no-store'}});
}};