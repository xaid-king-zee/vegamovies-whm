import {load} from 'cheerio/slim';
import sanitize from 'sanitize-html';
export const strip=s=>load(String(s||'')).text().replace(/\s+/g,' ').trim();
export const safeUrl=(s,base)=>{if(!s)return null;try{const u=new URL(s,base);return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}};
export function parsePost(p,origin='https://zeefliz2.xyz'){
 const html=p.content?.rendered||'', $=load(html);$('script,style,iframe,form').remove();
 const title=strip(p.title?.rendered),info={};
 $('p').each((_,el)=>{const block=load($(el).html()||'');block('br').replaceWith('\n');for(const line of block.text().split('\n')){const m=line.trim().match(/^(Movie Name|Series Name|Season|Episode|Release Year|Released Year|Language|Subtitle|Size|Episode Size|Complete Zip|Quality|Format)\s*:\s*(.*)$/i);if(m)info[m[1].toLowerCase()]=m[2].trim();}});
 const kind=info['series name']||/\bseason\b|\bweb.series\b|\btv.show\b/i.test(title)?'series':'movie';
 const name=info['movie name']||info['series name']||title.replace(/^Download\s+/i,'').split(/\s(?:Hindi|English|WEB.DL|Netflix|Primevideo|Dual.Audio|Multi.Audio)/i)[0];
 let synopsis='';$('h1,h2,h3,h4,h5').each((_,el)=>{if(/synopsis|plot|storyline/i.test($(el).text())&&!synopsis){const paragraphs=[];$(el).nextUntil('h1,h2,h3,h4,h5').each((_,p)=>{if($(p).is('p')&&!$(p).find('a,img').length)paragraphs.push($(p).text().trim());});synopsis=paragraphs.join(' ').slice(0,4000);}});
 const groups=[];let label='Available links';$('h1,h2,h3,h4,h5,p a').each((_,el)=>{const e=$(el);if(/^h[1-5]$/.test(el.tagName)){label=strip(e.text());return;}const href=safeUrl(e.attr('href'),origin);if(!href)return;const u=new URL(href);if(u.hostname===new URL(origin).hostname||/imdb\.com$|youtube\.com$|youtu\.be$|t\.me$/.test(u.hostname))return;let group=groups.find(g=>g.label===label);if(!group){group={label,links:[]};groups.push(group);}if(!group.links.some(l=>l.url===href))group.links.push({url:href,label:strip(e.text()).replace(/^[⚡👉]+\s*/,'')||'Open link'});});
 const screenshots=[];$('img').each((_,el)=>{const src=safeUrl($(el).attr('data-src')||$(el).attr('src'),origin);if(src&&!/youtube\.com|ytimg\.com/.test(new URL(src).hostname)&&!screenshots.includes(src))screenshots.push(src);});
 const trailer=$('[data-yt-id]').attr('data-yt-id');
 const genres=strip($('p').first().text()).match(/based on\s+([^.]+)/i)?.[1]||'';
 const categories=(p._embedded?.['wp:term']||[]).flat().filter(c=>c.taxonomy==='category').map(c=>({id:c.id,name:strip(c.name),slug:c.slug}));
 const clean=sanitize(html,{allowedTags:['p','br','strong','em','ul','ol','li','h2','h3','h4','h5','blockquote','a'],allowedAttributes:{a:['href']},allowedSchemes:['https','http'],transformTags:{a:(tag,attr)=>({tagName:tag,attribs:{href:safeUrl(attr.href,origin)||'#'}})}});
 return {id:Number(p.id),slug:p.slug,title,name,kind,year:info['release year']||info['released year']||title.match(/\b(?:19|20)\d{2}\b/)?.[0]||'',language:info.language||'',quality:info.quality||'',synopsis,details:{info,groups,screenshots,genres,trailer:/^[\w-]{11}$/.test(trailer||'')?trailer:null},content:clean,posterUrl:safeUrl(p._embedded?.['wp:featuredmedia']?.[0]?.source_url,origin),categories,categoryIds:p.categories||[],published:p.date_gmt||p.date||'',modified:p.modified_gmt||p.modified||'',revision:Date.parse((p.modified_gmt||p.modified||'1970-01-01T00:00:00').replace(/Z$/,'')+'Z')||0,status:p.status||'publish'};
}
export function ftsQuery(input){return String(input||'').normalize('NFKC').match(/[\p{L}\p{N}]+/gu)?.slice(0,8).map(s=>'"'+s+'"*').join(' AND ')||'';}
