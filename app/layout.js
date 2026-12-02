import {environment} from '../lib/env';
import {config} from '../lib/store.mjs';
import CodeSlot from './code-slot';
export const dynamic='force-dynamic';
import './styles.css';
import SearchBox from './search-box';
import {Brand} from './components';
export const metadata={title:'Vegamovies NL',description:'Discover movies, Hindi dubbed titles and web series.',icons:{icon:'/poster.svg'}};
export default async function Layout({children}){const cfg=await config(environment()),m=cfg.marketing||{};return <html lang="en"><body><a className="skip" href="#main">Skip to content</a><header className="header"><div className="header-inner"><Brand/><nav aria-label="Main navigation"><a href="/">Discover</a><a href="/?kind=movie">Movies</a><a href="/?kind=series">Web Series</a></nav><SearchBox/></div></header><CodeSlot slot="header" code={m.header}/><main id="main">{children}</main><footer className="container footer"><div><Brand/><p>Movies, stories and your next favourite series.</p></div><div><a href="/">Discover</a><a href="/about">About</a><a href="/admin">Manage sync</a><p>© {new Date().getFullYear()} Vegamovies NL</p></div></footer><CodeSlot slot="footer" code={m.footer}/><CodeSlot slot="analytics" code={m.analytics}/></body></html>;}
