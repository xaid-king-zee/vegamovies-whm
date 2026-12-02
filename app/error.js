'use client';
export default function ErrorPage({reset}){return <section className="message"><h1>We couldn’t load this page.</h1><p>Please try again in a moment.</p><button className="primary" onClick={reset}>Try again</button></section>;}
