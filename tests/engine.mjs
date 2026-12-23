import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEngine,request,checkTexts,model} from '../extension/engine.js';
const settings={model,target:'zh-CN',tone:'film',glossary:'camera=摄影机\nmovie=电影'};
const simulated='not-a-key';
test('fixed endpoint, no cookie/redirect, filtered glossary, JSON data boundary and retry',async t=>{
  const sent=[],meter=[];
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch=async(url,request)=>{
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    assert.equal(request.redirect,'error');
    assert.equal(request.credentials,'omit');
    sent.push(JSON.parse(request.body));
    return Response.json({choices:[{message:{content:sent.length===1?' ':JSON.stringify({translations:['摄影机']})}}],usage:{total_tokens:16}});
  };
  assert.deepEqual(await request(['camera'],'page',settings,simulated,n=>meter.push(n)),['摄影机']);
  assert.deepEqual(meter,[16,16]);
  assert.equal(sent[0].thinking.type,'disabled');
  assert.match(sent[0].messages[0].content,/摄影机/);
  assert(!sent[0].messages[0].content.includes('movie='));
  assert(!JSON.stringify(sent).includes(simulated));
  assert.deepEqual(JSON.parse(sent[0].messages[1].content),{inputs:['camera']});
});
test('validation and 401 error suppress request details',async t=>{
  const old=globalThis.fetch;
  t.after(()=>{globalThis.fetch=old;});
  let attempts=0;
  globalThis.fetch=async()=>{attempts++;return new Response(simulated,{status:401});};
  assert.throws(()=>checkTexts(['x'.repeat(5001)],'page'));
  assert.throws(()=>checkTexts(['ok'],'other'));
  await assert.rejects(request(['x'],'page',settings,''),/连接/);
  await assert.rejects(request(['x'],'page',settings,simulated),/密钥无效/);
  assert.equal(attempts,1);
});
test('coalescing, language and tone partition, forced retranslation, memory clear',async()=>{
  const sent=[];
  const e=buildEngine(()=>{},async texts=>{sent.push(texts);return texts.map(t=>'t'+t);});
  const tr=(texts,c=settings,force=false)=>e.translate(texts,'caption',c,simulated,force);
  const [a,b]=await Promise.all([tr(['a','a','b']),tr(['a'])]);
  assert.deepEqual(a,['ta','ta','tb']);assert.deepEqual(b,['ta']);
  assert.deepEqual(sent,[['a','b']]);
  await tr(['a']);await tr(['a'],{...settings,tone:'faithful'});await tr(['a'],{...settings,target:'en'});
  await tr(['a'],settings,true);
  assert.equal(sent.length,4);assert.equal(e.size(),4);
  e.clear();assert.equal(e.size(),0);
});
test('discard replies after a key change',async()=>{
  let finish;
  const e=buildEngine(()=>{},()=>new Promise(r=>{finish=r;}));
  const started=e.translate(['q'],'page',settings,simulated);
  e.reset();finish(['old']);
  await assert.rejects(started,/更新/);assert.equal(e.size(),0);
});
test('timeline keeps two identical lines in different contexts and preserves order',async t=>{
  const saved=globalThis.fetch;
  t.after(()=>{globalThis.fetch=saved;});
  let sent=0;
  globalThis.fetch=async(url,options)=>{
    const data=JSON.parse(options.body);
    const input=JSON.parse(data.messages[1].content);
    assert.deepEqual(input.inputs,['Right.','Right.']);
    assert.equal(input.before,'Which way?');
    assert.equal(input.after,'Are you sure?');
    sent++;
    return Response.json({choices:[{message:{content:JSON.stringify({translations:['右边。','对。']})}}]});
  };
  const e=buildEngine(()=>{});
  for(let i=0;i<2;i++)assert.deepEqual(await e.translate(['Right.','Right.'],'timeline',
    {...settings,before:'Which way?',after:'Are you sure?'},simulated),['右边。','对。']);
  assert.equal(sent,1);
});
test('an on-screen caption can start while two background batches are blocked',async()=>{
  const sent=[],release=[];
  const e=buildEngine(()=>{},async texts=>{
    sent.push(texts[0]);
    if(texts[0].startsWith('bulk'))await new Promise(r=>release.push(r));
    return texts;
  });
  const all=['bulk1','bulk2','bulk3'].map(t=>e.translate([t],'page',settings,simulated));
  const now=e.translate(['now'],'caption',settings,simulated);
  assert.deepEqual(sent,['bulk1','bulk2','now']);
  await now;
  release.shift()();
  await all[0];
  await new Promise(r=>setImmediate(r));
  assert.equal(sent[3],'bulk3');
  release.forEach(r=>r());
  await Promise.all(all);
});
