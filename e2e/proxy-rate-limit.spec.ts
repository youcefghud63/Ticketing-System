import { createServer, request as upstreamRequest } from "node:http";
import { test, expect, openSession } from "./support/test";
import { startOrbit } from "./support/server";

// A real local reverse proxy supplies deterministic client addresses and overwrites forwarded headers.
async function proxy(upstream: string) {
  const server=createServer((incoming,outgoing)=>{
    const {["x-audit-client"]:client,...headers}=incoming.headers;
    const forwarded=client==="b"?"198.51.100.20":"198.51.100.10";
    const target=upstreamRequest(upstream+(incoming.url??"/"),{
      method:incoming.method, headers:{...headers,"x-forwarded-for":forwarded}
    },response=>{
      outgoing.writeHead(response.statusCode??502,response.headers);
      response.pipe(outgoing);
    });
    target.on("error",()=>{outgoing.writeHead(502).end()});
    incoming.pipe(target);
  });
  await new Promise<void>((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  const address=server.address();
  if(!address||typeof address==="string")throw new Error("Proxy could not bind");
  return {url:"http://127.0.0.1:"+address.port,close:()=>new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))};
}

for(const trusted of [false,true]){
  test("C1 "+(trusted?"trusted proxy isolates client rate limits":"default proxy trust ignores forwarded identities"),async()=>{
    const orbit=await startOrbit({seed:false, trustedProxies:trusted?"127.0.0.1/32":""});
    try{
      const bridge=await proxy(orbit.baseURL);
      try{
        const session=await openSession(bridge.url);
        try{
          const attempt=(client:string)=>session.send("POST","/auth/login",{headers:{"x-audit-client":client},data:{}});
          for(let index=0;index<20;index++)expect((await attempt("a")).status()).toBe(400);
          expect((await attempt("a")).status()).toBe(429);
          expect((await attempt("b")).status()).toBe(trusted?400:429);
        }finally{await session.client.dispose()}
      }finally{await bridge.close()}
    }finally{await orbit.close()}
  });
}
