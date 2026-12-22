import './build.mjs';
import {createServer} from 'node:http';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../dist/server/index.js';
const db=new DatabaseSync(':memory:');
for(const name of readdirSync('drizzle').filter(n=>n.endsWith('.sql')).sort()) db.exec(readFileSync('drizzle/'+name,'utf8'));
function prepare(sql,args=[]){
  const stmt=db.prepare(sql);
  return {bind:(...values)=>prepare(sql,values),first:async()=>stmt.get(...args)||null,all:async()=>({results:stmt.all(...args)}),run:async()=>({meta:stmt.run(...args)}),batch(){return stmt.columns().length?{results:stmt.all(...args)}:{results:[],meta:stmt.run(...args)}}};
}
const DB={prepare,batch:async queries=>{db.exec('BEGIN');try{const result=queries.map(q=>q.batch());db.exec('COMMIT');return result;}catch(err){db.exec('ROLLBACK');throw err;}}};
const arg=flag=>process.argv[process.argv.indexOf(flag)+1];
const port=process.argv.includes('--port')?Number(arg('--port')):4173;
const host=process.argv.includes('--host')?arg('--host'):'127.0.0.1';
createServer(async (incoming,outgoing)=>{
 try{
  const headers=new Headers();
  for(const [key,value] of Object.entries(incoming.headers)) if(value&&!key.startsWith('oai-authenticated-'))headers.set(key,String(value));
  const req=new Request('http://'+incoming.headers.host+incoming.url,{method:incoming.method,headers,...(['GET','HEAD'].includes(incoming.method)?{}:{body:incoming,duplex:'half'})});
  const res=await worker.fetch(req,{DB});outgoing.writeHead(res.status,Object.fromEntries(res.headers));outgoing.end(Buffer.from(await res.arrayBuffer()));
 }catch{outgoing.writeHead(500);outgoing.end();}
}).listen(port,host,()=>console.log('Preview ready on port '+port));
