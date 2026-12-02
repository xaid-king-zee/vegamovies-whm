import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {parsePost,ftsQuery} from './normalize.mjs';
const now=()=>new Date().toISOString();
export const defaults={source:'https://zeefliz2.xyz',imageHosts:['zeefliz2.xyz','zeeimg.lol'],publicUrl:'',indexable:false};
export async function config(env){const row=await env.DB.prepare("SELECT value FROM settings WHERE key='config'").first();return {...defaults,...(row?JSON.parse(row.value):{})};}
export async function saveConfig(env,value){await env.DB.prepare("INSERT INTO settings(key,value) VALUES('config',?) ON DUPLICATE KEY UPDATE value=VALUES(value)").bind(JSON.stringify(value)).run();}
export const decode=p=>p?{...p,details:JSON.parse(p.details||'{}'),image:p.poster?'/api/img/'+p.poster:null}:null;
export async function categories(env){return (await env.DB.prepare("SELECT c.*,COUNT(*) AS count FROM categories c JOIN post_categories pc ON pc.category_id=c.id JOIN posts p ON p.id=pc.post_id WHERE p.status='publish' GROUP BY c.id ORDER BY count DESC,c.name LIMIT 300").all()).results;}
export async function catalogue(env,params={}){
 const q=String(params.q||'').slice(0,150),page=Math.max(1,Math.min(10000,Number.parseInt(params.page)||1)),limit=Math.min(24,Math.max(1,Number(params.limit)||24));
 const values=[],conditions=["p.status='publish'"],term=(q.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).slice(0,8);let from='posts p';
 if(q&&!term.length)return {items:[],total:0,pages:0,page};
 for(const word of term){conditions.push('EXISTS(SELECT 1 FROM search_terms st WHERE st.post_id=p.id AND st.term LIKE ?)');values.push(word.slice(0,80)+'%');}
 if(params.kind==='movie'||params.kind==='series'){conditions.push('p.kind=?');values.push(params.kind);}
 if(params.category){conditions.push('EXISTS(SELECT 1 FROM post_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.post_id=p.id AND c.slug=?)');values.push(String(params.category));}
 const where=conditions.join(' AND '),order=params.sort==='updated'?'p.modified DESC,p.id DESC':'p.published DESC,p.id DESC';
 const [count,rows]=await env.DB.batch([env.DB.prepare(`SELECT COUNT(*) n FROM ${from} WHERE ${where}`).bind(...values),env.DB.prepare(`SELECT p.id,p.slug,p.name,p.title,p.kind,p.year,p.language,p.quality,p.synopsis,p.poster,p.modified FROM ${from} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...values,limit,(page-1)*limit)]);
 const total=count.results[0].n;return {items:rows.results.map(p=>({...p,image:p.poster?'/api/img/'+p.poster:null})),total,pages:Math.ceil(total/limit),page};
}
export async function postBySlug(env,slug){let p=await env.DB.prepare("SELECT * FROM posts WHERE slug=? AND status='publish'").bind(slug).first();if(p)return {post:decode(p)};const alias=await env.DB.prepare("SELECT p.slug FROM slug_aliases a JOIN posts p ON p.id=a.post_id WHERE a.slug=? AND p.status='publish'").bind(slug).first();return alias?{redirect:'/title/'+alias.slug}:{};}
function keyFor(url,cfg,version=''){const u=new URL(url);return createHash('sha256').update((u.origin===cfg.source?'wordpress':u.hostname)+u.pathname+u.search+version).digest('hex');}
export async function ingest(env,raw,options={}){return env.DB.transaction(DB=>ingestLocked({...env,DB},raw,options));}
async function ingestLocked(env,raw,{revision,eventId}={}){
 const cfg=await config(env),p=parsePost(raw,cfg.source);if(!Number.isSafeInteger(p.id)||p.id<=0||!p.slug||p.slug.length>250)throw Error('Invalid post');
 const rev=Math.max(p.revision,Number(revision)||0),old=await env.DB.prepare('SELECT slug,revision,poster FROM posts WHERE id=?').bind(p.id).first();const removed=await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind('removed:'+p.id).first();if((old&&old.revision>rev)||(removed&&Number(removed.value)>=rev))return {id:p.id,ignored:true};
 const mediaJobs=[];function mirror(url,version=''){if(!url)return null;const u=new URL(url);if(u.protocol!=='https:'||!cfg.imageHosts.includes(u.hostname))return null;const key=keyFor(url,cfg,version);mediaJobs.push({key,url});return '/api/img/'+key;}
 const poster=mirror(p.posterUrl,raw._embedded?.['wp:featuredmedia']?.[0]?.modified_gmt||'')?.split('/').pop()||old?.poster||null;p.details.screenshots=p.details.screenshots.map(url=>mirror(url)).filter(Boolean);
 const sql=[];if(old&&old.slug!==p.slug)sql.push(env.DB.prepare('INSERT INTO slug_aliases(slug,post_id) VALUES(?,?) ON DUPLICATE KEY UPDATE post_id=VALUES(post_id)').bind(old.slug,p.id));
 sql.push(env.DB.prepare(`INSERT INTO posts(id,slug,title,name,kind,year,language,quality,synopsis,details,content,poster,published,modified,revision,status,synced) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE slug=VALUES(slug),title=VALUES(title),name=VALUES(name),kind=VALUES(kind),year=VALUES(year),language=VALUES(language),quality=VALUES(quality),synopsis=VALUES(synopsis),details=VALUES(details),content=VALUES(content),poster=VALUES(poster),published=VALUES(published),modified=VALUES(modified),revision=VALUES(revision),status=VALUES(status),synced=VALUES(synced)`).bind(p.id,p.slug,p.title,p.name,p.kind,p.year,p.language,p.quality,p.synopsis,JSON.stringify(p.details),p.content,poster,p.published,p.modified,rev,p.status,now()));
 sql.push(env.DB.prepare('DELETE FROM post_categories WHERE post_id=? AND EXISTS(SELECT 1 FROM posts WHERE id=? AND revision=?)').bind(p.id,p.id,rev));
 for(const c of p.categories)sql.push(env.DB.prepare('INSERT INTO categories(id,slug,name) VALUES(?,?,?) ON DUPLICATE KEY UPDATE slug=VALUES(slug),name=VALUES(name)').bind(c.id,c.slug,c.name));
 for(const id of p.categoryIds)sql.push(env.DB.prepare('INSERT IGNORE INTO post_categories(post_id,category_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM posts WHERE id=? AND revision=?)').bind(p.id,id,p.id,rev));
 for(const m of mediaJobs)sql.push(env.DB.prepare("INSERT INTO media(key,url,state,updated) VALUES(?,?,'pending',?) ON DUPLICATE KEY UPDATE url=VALUES(url)").bind(m.key,m.url,now()));
 sql.push(env.DB.prepare('DELETE FROM search_terms WHERE post_id=?').bind(p.id));
 for(const term of [...new Set((p.name+' '+p.title+' '+(p.language||'')).toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])].slice(0,150))sql.push(env.DB.prepare('INSERT IGNORE INTO search_terms(term,post_id) VALUES(?,?)').bind(term.slice(0,80),p.id));
 if(eventId)sql.push(env.DB.prepare('INSERT INTO events(id,created) VALUES(?,?)').bind(eventId,Date.now()));
 await env.DB.batch(sql);return {id:p.id,mediaQueued:mediaJobs.length};
}
export async function tombstone(env,id,revision,eventId){return env.DB.transaction(DB=>tombstoneLocked({...env,DB},id,revision,eventId));}
async function tombstoneLocked(env,id,revision,eventId){const sql=[env.DB.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=IF(CAST(VALUES(value) AS UNSIGNED)>CAST(value AS UNSIGNED),VALUES(value),value)").bind('removed:'+id,String(revision)),env.DB.prepare("UPDATE posts SET status='removed',revision=?,synced=? WHERE id=? AND revision<=?").bind(revision,now(),id,revision)];if(eventId)sql.push(env.DB.prepare('INSERT INTO events(id,created) VALUES(?,?)').bind(eventId,Date.now()));await env.DB.batch(sql);}
export async function mirrorBatch(env,limit=8){
 const cfg=await config(env),rows=(await env.DB.prepare("SELECT * FROM media WHERE state IN ('pending','retry') AND next_try<=? ORDER BY attempts,key LIMIT ?").bind(Date.now(),Math.min(limit,12)).all()).results;
 const result=await Promise.all(rows.map(async m=>{try{const u=new URL(m.url);if(u.protocol!=='https:'||!cfg.imageHosts.includes(u.hostname))throw Error('Image host not approved');const r=await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(15000)});const mime=(r.headers.get('content-type')||'').split(';')[0];if(!r.ok||!['image/webp','image/jpeg','image/png','image/gif','image/avif'].includes(mime))throw Error('Invalid image response '+r.status);if(Number(r.headers.get('content-length'))>10000000)throw Error('Image exceeds limit');const reader=r.body.getReader();let size=0;const chunks=[];for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>10000000){await reader.cancel();throw Error('Image exceeds limit');}chunks.push(value);}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}await env.BUCKET.put('images/'+m.key,bytes,{httpMetadata:{contentType:mime}});await env.DB.prepare("UPDATE media SET state='ready',mime=?,size=?,error=NULL,updated=? WHERE key=?").bind(mime,size,now(),m.key).run();return {ok:true};}catch(e){await env.DB.prepare("UPDATE media SET state='retry',attempts=attempts+1,next_try=?,error=?,updated=? WHERE key=?").bind(Date.now()+Math.min(86400000,60000*2**Math.min(m.attempts,10)),String(e.message).slice(0,200),now(),m.key).run();return {ok:false};}}));return {processed:rows.length,saved:result.filter(r=>r.ok).length};
}
export async function uploadPoster(env,data){
 const p=await env.DB.prepare("SELECT poster,revision FROM posts WHERE id=? AND status='publish'").bind(Number(data.id)).first();
 if(!p||p.poster!==data.key||p.revision!==Number(data.revision))return {ignored:true};
 const bytes=Buffer.from(String(data.bytes||''),'base64');if(!bytes.length||bytes.length>10000000)throw Error('Invalid image size');
 const hex=bytes.subarray(0,12).toString('hex'),ascii=bytes.subarray(0,16).toString('ascii');
 const mime=hex.startsWith('ffd8ff')?'image/jpeg':hex.startsWith('89504e470d0a1a0a')?'image/png':ascii.startsWith('GIF8')?'image/gif':ascii.startsWith('RIFF')&&ascii.slice(8,12)==='WEBP'?'image/webp':ascii.slice(4,12)==='ftypavif'?'image/avif':null;
 if(!mime)throw Error('Invalid image format');
 await env.BUCKET.put('images/'+p.poster,bytes,{httpMetadata:{contentType:mime}});
 await env.DB.prepare("UPDATE media SET state='ready',mime=?,size=?,error=NULL,updated=? WHERE key=?").bind(mime,bytes.length,now(),p.poster).run();return {saved:true};
}
export async function status(env){const r=await env.DB.batch([env.DB.prepare("SELECT COUNT(*) total,MAX(synced) synced FROM posts WHERE status='publish'"),env.DB.prepare('SELECT state,COUNT(*) count FROM media GROUP BY state'),env.DB.prepare("SELECT key,value FROM settings WHERE key NOT LIKE 'removed:%'")]);return {posts:r[0].results[0],media:r[1].results,settings:Object.fromEntries(r[2].results.map(r=>[r.key,JSON.parse(r.value)]))};}
export function verifySignature(raw,ts,sig,secret){if(!secret||!/^\d+$/.test(ts||'')||Math.abs(Date.now()/1000-Number(ts))>300||!/^\w{64}$/.test(sig||''))return false;const expected=createHmac('sha256',secret).update(ts+'.'+raw).digest('hex');return timingSafeEqual(Buffer.from(sig),Buffer.from(expected));}
