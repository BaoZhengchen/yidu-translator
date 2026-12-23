import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readdirSync} from 'node:fs';
const cwd=fileURLToPath(new URL('..',import.meta.url));
function run(args,extra={}){
  console.log('> node',args.join(' '),extra.YIDU_EXACT?'(unmodified manifest)':'');
  const child=spawnSync(process.execPath,args,{cwd,stdio:'inherit',env:{...process.env,...extra}});
  if(child.error)throw child.error;
  if(child.status!==0)process.exit(child.status||1);
}
for(const file of readdirSync(new URL('../extension/',import.meta.url)).filter(p=>p.endsWith('.js')))run(['--check','extension/'+file]);
run(['--test','tests/engine.mjs','tests/export.mjs']);
for(const file of ['page','reader','hover','captions','video-options','layers','line-fit','recording-replay','paired-clock','transcript','preload','full-track','workbench','sites','memory','youtube-flow','extension'])run(['tests/'+file+'.cjs'],{YIDU_EXACT:''});
run(['tests/extension.cjs'],{YIDU_EXACT:'1',YIDU_SHOTS:''});
console.log('All offline suites passed.');
