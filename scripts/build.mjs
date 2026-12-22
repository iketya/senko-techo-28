import {readFile,writeFile,mkdir,readdir,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../',import.meta.url));
const types={'.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.webmanifest':'application/manifest+json; charset=utf-8'};
const assets={};
const publicRevision=createHash('sha256');
for(const name of (await readdir(path.join(root,'public'))).sort()){
  const ext=path.extname(name);
  if(!types[ext]) throw new Error('Unsupported public asset '+name);
  const bytes=await readFile(path.join(root,'public',name));
  const binary=ext==='.webp' || ext==='.png';
  assets['/'+name]={mime:types[ext],binary,content:bytes.toString(binary?'base64':'utf8')};
  publicRevision.update(name).update('\0').update(bytes).update('\0');
}
const sw = assets['/sw.js'];
if (!sw?.content.includes('__SENKO_CACHE_VERSION__')) throw new Error('Service worker revision marker is missing.');
sw.content = sw.content.replaceAll('__SENKO_CACHE_VERSION__',publicRevision.digest('hex').slice(0,20));
// The hosted Worker takes a single ES module. Each source module has its own scope.
const modules=[];
for(const [filename,exports] of [['catalog',['catalog']],['update-public-key',['updatePublicKey']],['es',['handleES','privateRequest']],['contact',['handleContact']],['bookings',['handleBookings']],['files',['handleFiles']],['refresh',['readData','readUpdateState','updateRequest']]]){
  const src=await readFile(path.join(root,'server',filename+'.mjs'),'utf8');
  const body=src.replace(/^import [^\n]+;\s*$/gm,'').replace(/^export (?=(?:async )?(?:function|const) )/gm,'');
  modules.push('const {'+exports.join(',')+'} = (() => {\n'+body+'\nreturn {'+exports.join(',')+'};\n})();\n');
}
const route=(await readFile(path.join(root,'server/route.mjs'),'utf8')).replace(/^import [^\n]+;\s*$/gm,'');
const out=path.join(root,'dist');
await mkdir(path.join(out,'server'),{recursive:true});
await mkdir(path.join(out,'.openai'),{recursive:true});
await copyFile(path.join(root,'.openai/hosting.json'),path.join(out,'.openai/hosting.json'));
await writeFile(path.join(out,'server/index.js'),'const publicAssets='+JSON.stringify(assets)+';\n'+modules.join('\n')+route);
console.log('Worker built with '+Object.keys(assets).length+' public assets.');
