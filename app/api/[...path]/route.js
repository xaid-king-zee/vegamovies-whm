import {environment} from '../../../lib/env';
import {service} from '../../../lib/service.mjs';
export const dynamic='force-dynamic';
export async function GET(request,{params}){return service(request,environment(),(await params).path.join('/'));}
export const POST=GET;
