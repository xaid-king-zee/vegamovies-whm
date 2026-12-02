import {permanentRedirect} from 'next/navigation';
export default async function Page({searchParams}){const {slug}=await searchParams;permanentRedirect(slug?'/title/'+encodeURIComponent(slug):'/');}
