import {environment} from '../../lib/env';
import {config} from '../../lib/store.mjs';
export const dynamic='force-dynamic';
export async function GET(){const cfg=await config(environment());const base=cfg.publicUrl||process.env.SITE_URL||'http://localhost:3000';return new Response(cfg.indexable?`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nAllow: /api/img/\nDisallow: /*?q=\nSitemap: ${base}/sitemap.xml\n`:'User-agent: *\nDisallow: /\n',{headers:{'Content-Type':'text/plain'}});}
