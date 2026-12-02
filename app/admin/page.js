import {redirect} from 'next/navigation';
import {headers} from 'next/headers';
import {environment} from '../../lib/env';
import Panel from './panel';
import {isOwner} from '../../lib/service.mjs';
export const dynamic='force-dynamic';
export const metadata={title:'Catalogue manager | Vegamovies NL',robots:{index:false,follow:false}};
export default async function Admin(){const h=await headers(),env=environment();if(!isOwner({headers:h},env))redirect('/admin/login');return <Panel/>;}
