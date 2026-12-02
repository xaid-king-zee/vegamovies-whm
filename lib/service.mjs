import {isOwner,safeEqual} from './auth.mjs';
import {catalogue,categories,config,saveConfig,ingest,tombstone,mirrorBatch,status,verifySignature,uploadPoster} from './store.mjs';
const json=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store'}});
export {isOwner} from './auth.mjs';
function authorized(req,env){return isOwner(req,env)||(!!env.SYNC_SECRET&&safeEqual(req.headers.get('authorization')||'','Bearer '+env.SYNC_SECRET));}
export async function service(req,env,path){
 try{
 if(path==='catalog'&&req.method==='GET'){const q=Object.fromEntries(new URL(req.url).searchParams);const d=q.kind==='categories'?{items:await categories(env)}:await catalogue(env,q);return Response.json(d,{headers:{'Cache-Control':'public,max-age=20,stale-while-revalidate=40'}});}
 if(path==='sync'&&req.method==='POST'){
  if(Number(req.headers.get('content-length'))>14000000)return json({error:'Payload too large'},413);
  const raw=await req.text();if(raw.length>14000000)return json({error:'Payload too large'},413);
  if(!verifySignature(raw,req.headers.get('x-vega-timestamp'),req.headers.get('x-vega-signature'),env.SYNC_SECRET))return json({error:'Invalid signature'},401);
  const data=JSON.parse(raw);if(!/^[\w-]{8,100}$/.test(data.eventId||''))return json({error:'Invalid event'},400);
  if(await env.DB.prepare('SELECT id FROM events WHERE id=?').bind(data.eventId).first())return json({duplicate:true});
  if(data.action==='asset')return json(await uploadPoster(env,data));
  if(data.action==='tick')return json(await mirrorBatch(env));
  if(data.action==='batch'){if(!Array.isArray(data.posts)||data.posts.length>20)return json({error:'Maximum 20 posts'},400);let imported=0;for(const entry of data.posts){if(entry.action==='delete')await tombstone(env,Number(entry.id),Number(entry.revision));else await ingest(env,entry.post,{revision:entry.revision});imported++;}await env.DB.prepare('INSERT INTO events(id,created) VALUES(?,?)').bind(data.eventId,Date.now()).run();const posters=[];for(const entry of data.posts){if(entry.action!=='delete'){const p=await env.DB.prepare('SELECT p.id,p.poster AS key,p.revision,m.state FROM posts p LEFT JOIN media m ON m.key=p.poster WHERE p.id=?').bind(entry.post.id).first();if(p?.key&&p.state!=='ready')posters.push(p);}}return json({imported,posters});}
  if(data.action==='delete'){if(!Number.isSafeInteger(data.id)||!Number.isFinite(data.revision))return json({error:'Invalid removal'},400);await tombstone(env,data.id,data.revision,data.eventId);return json({removed:true});}
  if(data.action==='upsert'){const result=await ingest(env,data.post,{revision:data.revision,eventId:data.eventId});return json(result);}
  return json({error:'Unknown action'},400);
 }
 if(path.startsWith('admin/')){
  if(!authorized(req,env))return json({error:'Owner access required'},403);
  if(req.method==='POST'&&isOwner(req,env)&&req.headers.get('origin')!==(env.SITE_URL||new URL(req.url).origin))return json({error:'Invalid origin'},403);
  const action=path.slice(6);
  if(action==='marketing'&&req.method==='POST'){const data=await req.json();const allowed=['analytics','header','listing','post','footer'];const marketing={};for(const k of allowed){marketing[k]=String(data[k]||'');if(marketing[k].length>100000)return json({error:'Code too long'},400);}const cfg=await config(env);await saveConfig(env,{...cfg,marketing});return json({saved:true});}

  if(action==='status'&&req.method==='GET')return json(await status(env));
  if(action==='connection'&&req.method==='GET'){if(!isOwner(req,env))return json({error:'Owner session required'},403);return json({url:(env.SITE_URL||new URL(req.url).origin),secret:env.SYNC_SECRET,serviceToken:env.SITE_SERVICE_TOKEN||''});}
  if(action==='settings'&&req.method==='POST'){
   const data=await req.json(),cfg=await config(env);let source=new URL(data.source||cfg.source);if(source.protocol!=='https:'||!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(source.hostname)||source.port||source.username||source.password) return json({error:'Use a public HTTPS source domain'},400);
   const publicUrl=data.publicUrl?new URL(data.publicUrl):null;if(publicUrl&&(publicUrl.protocol!=='https:'||publicUrl.username||publicUrl.password))return json({error:'Use an HTTPS public site domain'},400);
   const hosts=[...new Set([...cfg.imageHosts,source.hostname,...(data.imageHosts||[])])];if(hosts.some(h=>!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(h)))return json({error:'Invalid image host'},400);
   const next={...cfg,source:source.origin,publicUrl:publicUrl?.origin||'',indexable:!!data.indexable,imageHosts:hosts};await saveConfig(env,next);
   if(cfg.source!==source.origin){await env.DB.prepare("UPDATE media SET url=REPLACE(url,?,?),state=CASE WHEN state='ready' THEN state ELSE 'pending' END,next_try=0 WHERE url LIKE ?").bind(cfg.source+'/',source.origin+'/',cfg.source+'/%').run();}
   return json({saved:true});
  }
  if(action==='import'&&req.method==='POST'){
   const cfg=await config(env),body=await req.json(),page=Math.max(1,Number.parseInt(body.page)||1);const url=new URL('/wp-json/wp/v2/posts',cfg.source);url.search=new URLSearchParams({per_page:'50',page:String(page),orderby:'id',order:'asc',_embed:'1',status:'publish'});
   const r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(30000)});if(!r.ok)return json({error:'WordPress import returned '+r.status},502);const posts=await r.json();for(const post of posts)await ingest(env,post);
   const progress={page,pages:Number(r.headers.get('x-wp-totalpages')),total:Number(r.headers.get('x-wp-total')),at:new Date().toISOString()};await env.DB.prepare("INSERT INTO settings(key,value) VALUES('import',?) ON DUPLICATE KEY UPDATE value=VALUES(value)").bind(JSON.stringify(progress)).run();return json({...progress,imported:posts.length});
  }
  if(action==='seed'&&req.method==='POST'){const data=await req.json();if(!Array.isArray(data.posts)||data.posts.length>50)return json({error:'Maximum 50 posts per batch'},400);const result=[];for(const p of data.posts)result.push(await ingest(env,p));return json({imported:result.length});}
  if(action==='media'&&req.method==='POST')return json(await mirrorBatch(env));
  if(action==='retry-media'&&req.method==='POST'){await env.DB.prepare("UPDATE media SET next_try=0,state='pending' WHERE state='retry'").run();return json({queued:true});}
  if(action==='export'&&req.method==='GET'){const page=Math.max(1,Number.parseInt(new URL(req.url).searchParams.get('page'))||1);return json((await env.DB.prepare('SELECT * FROM posts ORDER BY id LIMIT 100 OFFSET ?').bind((page-1)*100).all()).results);}
  return json({error:'Not found'},404);
 }
 return json({error:'Not found'},404);
 }catch(e){console.error('catalogue service',path,e.message);return json({error:'The request could not be completed. Please retry.'},500);}
}
