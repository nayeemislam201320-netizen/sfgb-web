self.addEventListener("install",event=>self.skipWaiting());
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>{
  const req=event.request;
  if(req.mode!=="navigate") return;
  const url=new URL(req.url);
  if(!url.pathname.startsWith("/app/")) return;
  event.respondWith((async()=>{
    const response=await fetch(req);
    const type=response.headers.get("content-type")||"";
    if(!response.ok||!type.includes("text/html")) return response;
    let html=await response.text();
    if(!html.includes("/app/project-premium.css")){
      html=html.replace(/<\/head>/i,'<link rel="stylesheet" href="/app/project-premium.css?v=1"></head>');
    }
    const headers=new Headers(response.headers);
    headers.delete("content-length");
    headers.set("cache-control","no-store");
    return new Response(html,{status:response.status,statusText:response.statusText,headers});
  })());
});