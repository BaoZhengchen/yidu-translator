/* Optional live test: reads a single key from an interactive terminal, without
 * echoing or saving it. Sends only two short test strings to api.deepseek.com. */
import {request,model} from '../extension/engine.js';
const input=process.stdin;
if(!input.isTTY||!input.setRawMode)throw Error('An interactive terminal is required.');
input.setRawMode(true);
input.setEncoding('utf8');
process.stdout.write('DeepSeek API key (hidden): ');
let secret='';
for await (const chunk of input){
  if(chunk.includes('\x03'))process.exit(1);
  secret+=chunk;
  if(/[\r\n]/.test(secret))break;
}
input.setRawMode(false);
process.stdout.write('\n');
const cfg={model,target:'zh-CN',glossary:''};
if(!/^sk-[\w-]{12,200}$/.test(secret.trim()))throw Error('Invalid key format.');
try{
  const start=Date.now();
  const translations=await request(['The camera follows the actor.','Wait for me!'],'caption',cfg,secret.trim(),tokens=>console.log('tokens:',tokens));
  console.log('API OK. Items:',translations.length,'Chinese detected:',translations.every(t=>/\p{Script=Han}/u.test(t)),'ms:',Date.now()-start);
}catch(e){console.error(e.message);process.exitCode=1;}
finally{secret='';}
