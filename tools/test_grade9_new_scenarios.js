#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs/实验巡检/九年级全一册/新增实验场景');
const SHOTS = path.join(OUT, '截图');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
function check(name, condition, detail) { results.push({ name, pass: !!condition, detail }); }
async function run() {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  async function open(file, hook) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport({ width: 1440, height: 1000 });
    const q = file.indexOf('?');
    const pathname = (q >= 0 ? file.slice(0, q) : file).split('/').map(encodeURIComponent).join('/');
    const query = q >= 0 ? file.slice(q + 1) + '&trial=1' : 'trial=1';
    await page.goto('http://127.0.0.1:8123/' + pathname + '?' + query, { waitUntil: 'networkidle0' });
    await page.waitForFunction(h => typeof window[h] === 'object', {}, hook);
    return { page, errors };
  }
  async function finish(label, ctx) {
    await ctx.page.screenshot({ path: path.join(SHOTS, label + '_桌面.png') });
    await ctx.page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await ctx.page.reload({ waitUntil: 'networkidle0' });
    const layout = await ctx.page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 2, canvas: !!document.querySelector('canvas') && document.querySelector('canvas').getBoundingClientRect().width > 100, buttons: document.querySelectorAll('button').length }));
    check(label + '：无脚本错误', ctx.errors.length === 0, ctx.errors);
    check(label + '：390px 可操作布局', !layout.overflow && layout.canvas && layout.buttons > 0, layout);
    await ctx.page.screenshot({ path: path.join(SHOTS, label + '_手机.png') });
    await ctx.page.close();
  }

  let c = await open('水蒸气对外做功_原图动态模拟.html', '__steamLab');
  let paused = await c.page.evaluate(() => { const L=__steamLab; L.reset(); L.step(5); return {T:L.state.T,steam:L.state.steam,cork:L.state.corkOff}; });
  check('水蒸气：停止加热不自动冲塞', paused.T===20 && paused.steam===0 && !paused.cork, paused);
  let steam = await c.page.evaluate(() => { const L=__steamLab; L.setPower(400); L.start(); let n=0; while(!L.state.corkOff && n++<1000)L.step(.1); return {steps:n,T:L.state.T,steam:L.state.steam,cork:L.state.corkOff,time:L.state.time}; });
  check('水蒸气：持续加热后内能转化为机械能', steam.cork && Math.abs(steam.T-100)<1e-6 && steam.steam===1, steam);
  await finish('01_水蒸气对外做功', c);

  c = await open('自制水果电池.html', '__fruitBattery');
  const fruit = await c.page.evaluate(() => { const L=__fruitBattery,out={}; L.reset();out.normal=L.model();L.set({cells:1});out.single=L.model();L.set({cells:2,left:'Cu',right:'Cu'});out.same=L.model();L.set({left:'Zn',right:'Cu',forward:false});out.reverse=L.model();L.set({forward:true,closed:false});out.open=L.model();L.reset();out.reset=L.model();return out; });
  check('水果电池：铜锌两节正向闭合可点亮', fruit.normal.on && fruit.normal.current>0, fruit.normal);
  check('水果电池：单节有电压但不足以点亮', !fruit.single.on && fruit.single.total>0 && fruit.single.total<1.8, fruit.single);
  check('水果电池：同种金属无电势差', fruit.same.total===0 && !fruit.same.on, fruit.same);
  check('水果电池：反接和断路均无电流', fruit.reverse.current===0 && fruit.open.current===0 && fruit.open.total>0, {reverse:fruit.reverse,open:fruit.open});
  check('水果电池：复位恢复有效对照', fruit.reset.on && fruit.reset.total>1.8, fruit.reset);
  await finish('02_自制水果电池', c);

  c = await open('简易线圈电动机.html', '__simpleMotor');
  const motor = await c.page.evaluate(() => { const L=__simpleMotor,out={};L.set({mode:'textbook',closed:true,angle:Math.PI/4,omega:0,total:0});let on=false,off=false;for(let i=0;i<1500;i++){L.step(.02);on=on||L.live();off=off||!L.live()}out.normal={total:L.state.total,omega:L.state.omega,on,off};L.set({mode:'full',closed:true,angle:Math.PI/4,omega:0,total:0});for(let i=0;i<1500;i++)L.step(.02);out.full={total:L.state.total,omega:L.state.omega};L.set({mode:'textbook',closed:true,angle:0,omega:0,total:0});for(let i=0;i<100;i++)L.step(.02);out.dead={angle:L.state.angle,omega:L.state.omega};L.set({mode:'none',closed:true,angle:.22,omega:1.3,total:0});for(let i=0;i<1500;i++)L.step(.02);out.none={current:L.state.current,omega:L.state.omega,total:L.state.total};return out; });
  check('简易电动机：半周通电并靠惯性连续转动', motor.normal.total>Math.PI*2 && motor.normal.on && motor.normal.off, motor.normal);
  check('简易电动机：全刮不换向不把摆动误记为整圈', Math.abs(motor.full.total)<Math.PI*2, motor.full);
  check('简易电动机：死点不会自行启动', motor.dead.angle===0 && motor.dead.omega===0, motor.dead);
  check('简易电动机：不刮漆始终没有电流', motor.none.current===0 && Math.abs(motor.none.omega)<.03, motor.none);
  await c.page.evaluate(()=>__simpleMotor.reset());
  await finish('03_简易线圈电动机', c);

  const infoModes = ['phone','wave','broadcast','fiber'];
  for (const mode of infoModes) {
    c = await open('信息传递实验台.html?mode='+mode, '__infoLab');
    if(mode==='phone'){
      const x=await c.page.evaluate(()=>{const L=__infoLab,L0=L.state.phone;L0.exchange=false;L0.phones=5;L.sync();let direct=document.getElementById('readout').textContent;L.action('exchange');L.set('phone.signal','analog');L.set('phone.noise',.3);let analog=document.getElementById('readout').textContent;L.set('phone.signal','digital');let digital=document.getElementById('readout').textContent;return{direct,switched:L0.exchange,analog,digital}});
      check('电话：交换机把 10 条直连线路降为 5 条用户线',x.direct.includes('10 条')&&x.switched,x);
      check('电话：数字信号在阈值内比模拟信号抗噪',x.analog.includes('70%')&&x.digital.includes('100%'),x);
    }else if(mode==='wave'){
      const x=await c.page.evaluate(()=>{const L=__infoLab,out={};L.action('open');out.open=document.getElementById('readout').textContent;L.action('steady');out.steady=document.getElementById('readout').textContent;L.action('pulse');out.air=document.getElementById('readout').textContent;L.action('vacuum');L.set('wave.freq',3);out.vacuum=document.getElementById('readout').textContent;L.action('radio');out.radioOff=document.getElementById('readout').textContent;return out});
      check('电磁波：断路和恒定电流均无持续干扰',x.open.includes('无干扰声')&&x.steady.includes('无干扰声'),x);
      check('电磁波：空气与真空中均可传播，3MHz 对应 100m',x.air.includes('发出咔哒声')&&x.vacuum.includes('发出咔哒声')&&x.vacuum.includes('100.0 m'),x.vacuum);
      check('电磁波：收音机关闭时无接收声音',x.radioOff.includes('无干扰声'),x.radioOff);
    }else if(mode==='broadcast'){
      const x=await c.page.evaluate(()=>{const L=__infoLab,out={};L.action('send');for(let i=0;i<100;i++)L.step(.1);out.normal=document.getElementById('readout').textContent;L.reset();L.action('modulate');L.action('send');for(let i=0;i<100;i++)L.step(.1);out.noMod=document.getElementById('readout').textContent;L.reset();L.action('demodulate');L.action('send');for(let i=0;i<100;i++)L.step(.1);out.noDemod=document.getElementById('readout').textContent;return out});
      check('广播：完整调制发射接收解调可还原',x.normal.includes('信息还原'),x);
      check('广播：缺调制或缺解调均无法还原',x.noMod.includes('无法还原')&&x.noDemod.includes('无法还原'),x);
      await c.page.evaluate(()=>{__infoLab.reset();__infoLab.action('send');for(let i=0;i<100;i++)__infoLab.step(.1)});
    }else{
      const x=await c.page.evaluate(()=>{const L=__infoLab,out={};L.action('bits');out.normal=document.getElementById('readout').textContent;L.set('fiber.angle',20);out.low=document.getElementById('readout').textContent;L.set('fiber.angle',50);L.action('flow');out.noFlow=document.getElementById('conclusion').textContent;L.action('flow');L.action('light');out.noLight=document.getElementById('readout').textContent;return out});
      check('光纤：大于临界角可完整传输比特',x.normal.includes('全反射')&&x.normal.includes('101101'),x.normal);
      check('光纤：低于临界角出现漏光',x.low.includes('折射漏光'),x.low);
      check('水流导光：停水或无光均破坏导光观察',x.noFlow.includes('水流停止')&&x.noLight.includes('无光'),x);
      await c.page.evaluate(()=>{__infoLab.reset();__infoLab.action('bits')});
    }
    await finish('04_信息传递_'+mode,c);
  }

  const energyModes=['classify','nuclear','solar','direction'];
  for(const mode of energyModes){
    c=await open('能源与可持续发展实验台.html?mode='+mode,'__energyLab');
    if(mode==='classify'){
      const x=await c.page.evaluate(()=>{const L=__energyLab,out={};L.action('type:primary');L.action('renew:non');out.coal=document.getElementById('conclusion').textContent;L.action('select:electricity');L.action('type:secondary');L.action('renew:na');out.electricity=document.getElementById('conclusion').textContent;return out});
      check('能源分类：煤炭为一次不可再生能源',x.coal.includes('一次能源')&&x.coal.includes('不可再生'),x.coal);
      check('能源分类：电能为二次能源且不直接贴可再生标签',x.electricity.includes('二次能源')&&x.electricity.includes('二次能源不直接贴'),x.electricity);
    }else if(mode==='nuclear'){
      const x=await c.page.evaluate(()=>{const L=__energyLab,out={};L.set('nuclear.rods',30);L.action('chain');for(let i=0;i<100;i++)L.step(.1);out.critical=L.state.nuclear.rate;L.set('nuclear.rods',0);for(let i=0;i<20;i++)L.step(.1);out.super=L.state.nuclear.rate;L.set('nuclear.rods',80);for(let i=0;i<100;i++)L.step(.1);out.sub=L.state.nuclear.rate;L.action('fusion');out.fusion=document.getElementById('conclusion').textContent;return out});
      check('核能：k=1 近似稳定，k>1 上升，k<1 衰减',Math.abs(x.critical-1)<.001&&x.super>x.critical&&x.sub<x.super,x);
      check('核能：聚变对照指向太阳而非铀裂变',x.fusion.includes('太阳')&&x.fusion.includes('不是铀核裂变'),x.fusion);
      await c.page.evaluate(()=>{__energyLab.reset();__energyLab.action('rods:30');__energyLab.action('chain');for(let i=0;i<30;i++)__energyLab.step(.1)});
    }else if(mode==='solar'){
      const x=await c.page.evaluate(()=>{const L=__energyLab;L.action('heat');for(let i=0;i<100;i++)L.step(.1);return{black:L.state.solar.black,white:L.state.solar.white,time:L.state.solar.time,text:document.getElementById('readout').textContent}});
      check('太阳能：同光照下黑盘升温大于白盘',x.black>x.white&&x.time===100,x);
      check('太阳能：光伏输出与辐照度同时给出',x.text.includes('16.0 W')&&x.text.includes(x.black.toFixed(2)+' ℃'),x.text);
    }else{
      const x=await c.page.evaluate(()=>{const L=__energyLab,out={};L.action('transfer');for(let i=0;i<100;i++)L.step(.1);out.after={hot:L.state.direction.hot,cold:L.state.direction.cold,sum:L.state.direction.hot+L.state.direction.cold};L.action('conduct');const a=L.state.direction.hot,b=L.state.direction.cold;for(let i=0;i<20;i++)L.step(.1);out.insulated={unchanged:a===L.state.direction.hot&&b===L.state.direction.cold};L.action('equal');out.equal={hot:L.state.direction.hot,cold:L.state.direction.cold};return out});
      check('方向性：热量从高温流向低温且总量指标不变',x.after.hot<80&&x.after.cold>20&&Math.abs(x.after.sum-100)<1e-6,x.after);
      check('方向性：断开导热通道后状态保持',x.insulated.unchanged,x.insulated);
      check('方向性：等温反例可复位观察',x.equal.hot===50&&x.equal.cold===50,x.equal);
      await c.page.evaluate(()=>{__energyLab.reset();__energyLab.action('transfer');for(let i=0;i<45;i++)__energyLab.step(.1)});
    }
    await finish('05_能源_'+mode,c);
  }
  await browser.close();
  const summary={total:results.length,passed:results.filter(x=>x.pass).length,failed:results.filter(x=>!x.pass).length,results};
  fs.writeFileSync(path.join(OUT,'场景验证结果.json'),JSON.stringify(summary,null,2));
  console.log(JSON.stringify(summary,null,2));
  if(summary.failed)process.exitCode=1;
}
run().catch(e=>{console.error(e);process.exit(1)});
