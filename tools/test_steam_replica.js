#!/usr/bin/env node
'use strict';
const fs=require('fs'),path=require('path'),puppeteer=require('puppeteer');
const ROOT=path.resolve(__dirname,'..'),OUT=path.join(ROOT,'docs/实验巡检/九年级全一册/第十四章内能的利用/原图复刻');
fs.mkdirSync(OUT,{recursive:true});
const results=[];function check(name,pass,detail){results.push({name,pass:!!pass,detail})}
(async()=>{
 const browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setViewport({width:1440,height:1000});await page.goto('http://127.0.0.1:8123/'+encodeURIComponent('水蒸气对外做功_原图动态模拟.html')+'?trial=1&freeze=1',{waitUntil:'networkidle0'});await page.waitForFunction(()=>!!window.__steamReplica);
 const canvas=await page.$('#simCanvas');await canvas.screenshot({path:path.join(OUT,'教材静帧.png')});await page.screenshot({path:path.join(OUT,'桌面首屏.png'),fullPage:true});
 const initial=await page.evaluate(()=>{const L=__steamReplica,G=L.G;return{state:JSON.parse(JSON.stringify(L.state)),mouth:G.tube.mouth,corkBase:G.cork.base,angle:G.tube.angle,canvas:[document.querySelector('canvas').width,document.querySelector('canvas').height]}});
 check('静帧：装置坐标与教材一致，塞子与管口同轴',Math.abs(initial.state.corkX-initial.corkBase.x)<1e-9&&Math.abs(initial.state.corkY-initial.corkBase.y)<1e-9&&initial.angle<0,initial);
 await page.evaluate(()=>{const L=__steamReplica;L.start();let n=0;while(L.state.steam<.35&&n++<100)L.step(.05)});await canvas.screenshot({path:path.join(OUT,'加热沸腾.png')});
 const heating=await page.evaluate(()=>JSON.parse(JSON.stringify(__steamReplica.state)));check('正例：持续加热先升温，再积累蒸汽',heating.T===100&&heating.steam>=.35&&!heating.corkOff,heating);
 await page.evaluate(()=>{const L=__steamReplica;L.pause();window.__paused=JSON.stringify(L.state);for(let i=0;i<100;i++)L.step(.1)});
 const paused=await page.evaluate(()=>({same:JSON.stringify(__steamReplica.state)===window.__paused,state:JSON.parse(JSON.stringify(__steamReplica.state))}));check('反例：暂停后温度、蒸汽与塞子均不自动变化',paused.same,paused.state);
 await page.evaluate(()=>{const L=__steamReplica;L.reset();L.start();let n=0;while(!L.state.corkOff&&n++<200)L.step(.05);L.step(.35)});await canvas.screenshot({path:path.join(OUT,'冲塞瞬间.png')});
 const launched=await page.evaluate(()=>JSON.parse(JSON.stringify(__steamReplica.state)));check('冲塞：塞子脱离管口并获得位移',launched.corkOff&&Math.hypot(launched.corkX-initial.corkBase.x,launched.corkY-initial.corkBase.y)>20&&launched.mist>0,launched);
 const reset=await page.evaluate(()=>{__steamReplica.reset();return JSON.parse(JSON.stringify(__steamReplica.state))});check('复位：恢复教材静帧和安全初态',reset.T===20&&reset.steam===0&&!reset.corkOff&&reset.corkX===initial.corkBase.x&&reset.corkY===initial.corkBase.y,reset);
 await page.setViewport({width:390,height:844});await new Promise(r=>setTimeout(r,200));const mobile=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,canvasVisible:document.querySelector('canvas').getBoundingClientRect().width>300}));check('手机：无横向溢出且教材图完整缩放',!mobile.overflow&&mobile.canvasVisible,mobile);await page.screenshot({path:path.join(OUT,'手机首屏.png'),fullPage:true});
 check('控制台无脚本错误',errors.length===0,errors);await browser.close();const summary={total:results.length,passed:results.filter(x=>x.pass).length,failed:results.filter(x=>!x.pass).length,results};fs.writeFileSync(path.join(OUT,'验证结果.json'),JSON.stringify(summary,null,2));console.log(JSON.stringify(summary,null,2));if(summary.failed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exit(1)});
