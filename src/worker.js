import { buildRequest } from './director.js';
import { buildImage } from './images.js';
const API='https://api.icreat.ai/v1';
const fail=(error,status=400)=>Response.json({error},{status});
async function samePassword(a,b){const hash=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));const [x,y]=await Promise.all([hash(a),hash(b)]);return x.reduce((d,v,i)=>d|(v^y[i]),0)===0}
async function post(path,env,body){const r=await fetch(API+'/'+path,{method:'POST',headers:{authorization:'Bearer '+env.ICREAT_API_KEY,'content-type':'application/json'},body:JSON.stringify(body)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data={error:raw.slice(0,500)}}if(!r.ok)throw Error('iCreat '+r.status+': '+(data.error||data.message||raw.slice(0,400)));return data}
export default {async fetch(request,env){
 const {pathname}=new URL(request.url);
 if(pathname==='/api/health'&&request.method==='GET')return Response.json({ok:true,service:'AI Film Director',version:'studio-v2',configured:Boolean(env.ICREAT_API_KEY&&env.APP_PASSWORD)});
 if(!['/api/plan','/api/image','/api/video','/api/result'].includes(pathname))return fail('not found',404);
 if(request.method!=='POST')return fail('method not allowed',405);
 if(!env.ICREAT_API_KEY||!env.APP_PASSWORD)return fail('Configure ICREAT_API_KEY and APP_PASSWORD as Worker Secrets.',500);
 if(!(await samePassword(request.headers.get('x-app-password')||'',env.APP_PASSWORD)))return fail('Unauthorized',401);
 try{const input=await request.json();
 if(pathname==='/api/plan'){const data=await post('chat/completions',env,buildRequest(input));return Response.json(data,{headers:{'cache-control':'no-store'}})}
 if(pathname==='/api/image'){const img=buildImage(input);const data=await post('task/submit/'+img.path,env,img.body);return Response.json(data,{headers:{'cache-control':'no-store'}})}
 if(pathname==='/api/video'){
  const model=String(input.model||'').trim(),prompt=String(input.prompt||'').trim();if(!model||!prompt)throw Error('A model and prompt are required');if(prompt.length>12000)throw Error('Prompt is too long');
  if(!model.startsWith('bytedance/seedance-2-5'))throw Error('This video model does not yet have a verified iCreat schema. Choose Seedance 2.5.');
  const mode=input.mode==='i2v'?'image-to-video':'text-to-video',duration=Number(input.duration||5);if(!Number.isInteger(duration)||duration<4||duration>30)throw Error('Seedance duration must be 4–30 whole seconds');
  const ratio=['16:9','4:3','1:1','3:4','9:16','21:9','adaptive'].includes(input.aspect)?input.aspect:'16:9';const resolution=['480p','720p'].includes(input.resolution)?input.resolution:'720p';
  const content=[{type:'text',text:prompt}];if(mode==='image-to-video'){const url=String(input.image_url||'');if(!/^https:\/\//i.test(url))throw Error('Image-to-video requires an HTTPS image URL');content.push({type:'image_url',image_url:{url},role:'first_frame',need_review:Boolean(input.need_review)})}
  const data=await post('task/submit/bytedance/seedance-2-5/'+mode,env,{content,ratio,resolution,duration,generate_audio:Boolean(input.generate_audio),watermark:false});return Response.json(data,{headers:{'cache-control':'no-store'}})
 }
 if(!input.task_id)throw Error('task_id is required');
 if(String(input.model||'').startsWith('bytedance/seedance-2-5')){const status=await post('task/query-status',env,{task_id:String(input.task_id)});if(status.status==='FAILED'||status.status!=='SUCCEEDED')return Response.json(status);const result=await post('task/get-result',env,{task_id:String(input.task_id)});return Response.json({status:'SUCCEEDED',result:Array.isArray(result)?result:(result.result||[]),costUSD:result.costUSD})}
 const result=await post('task/result',env,{task_id:String(input.task_id)});return Response.json(result,{headers:{'cache-control':'no-store'}})
 }catch(e){const message=e.message||'Request failed';return fail(message,message.startsWith('iCreat ')?502:400)}
}};