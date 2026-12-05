import { getApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getDatabase, ref, set, onValue, onDisconnect, remove } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";

// Whisper Arena uses the same Firebase project as the main Whisper Math app.
const app = getApp();
const auth = getAuth(app);
const db = getDatabase(app, "https://hidden-937e5-default-rtdb.firebaseio.com/");
const $ = id => document.getElementById(id);
const canvas = $("platformerCanvas");
const ctx = canvas.getContext("2d");
const W = canvas.width, H = canvas.height;
const WORLD_W = 2400, FLOOR = 500;
const arenaRef = ref(db, "game/arena/players");
const keys = new Set();
let platforms = [
  {x:0,y:500,w:2400,h:40}, {x:190,y:405,w:230,h:18},
  {x:540,y:330,w:230,h:18}, {x:900,y:415,w:240,h:18},
  {x:1260,y:325,w:250,h:18}, {x:1650,y:410,w:250,h:18},
  {x:2020,y:335,w:220,h:18}, {x:760,y:225,w:170,h:16},
  {x:1500,y:215,w:190,h:16}
];
let user=null, running=false, paused=false, raf=0, last=0, camera=0;
let myRef=null, playersUnsub=null, remotePlayers={};
let lastPublish=0, publishBusy=false, attackCounter=0, seenAttacks={};
let bots=[], particles=[], score=0, shards=0, crystals=[], crystalTimer=0, powerups=[], powerupTimer=0, matchMode="campaign", matchStarted=false;
const LEVELS=[
 {name:"NEON OUTSKIRTS",foes:2,hp:75,speed:0.82,reward:35,layout:0},
 {name:"PIXEL RUINS",foes:3,hp:90,speed:0.90,reward:45,layout:1},
 {name:"SKY BRIDGES",foes:3,hp:115,speed:0.98,reward:55,layout:2},
 {name:"CRYSTAL CAVES",foes:4,hp:125,speed:1.02,reward:70,layout:0},
 {name:"VOLT FACTORY",foes:4,hp:150,speed:1.08,reward:85,layout:1},
 {name:"GLITCH GARDEN",foes:5,hp:160,speed:1.12,reward:100,layout:2},
 {name:"OVERDRIVE TOWER",foes:5,hp:185,speed:1.18,reward:125,layout:1},
 {name:"THE FINAL BOSS",foes:1,hp:650,speed:1.28,reward:250,layout:2}
];
const SAVE_KEY="whisperArenaProgress_v2";
const weaponDefs={pulse:{name:"Pulse Blade",cost:0,damage:18,range:58,cooldown:.48,kind:"MELEE",desc:"Balanced starter blade."},bow:{name:"Pixel Bow",cost:90,damage:14,range:250,cooldown:.72,kind:"RANGED",desc:"Long-range energy bolts."},hammer:{name:"Comet Hammer",cost:160,damage:34,range:72,cooldown:.9,kind:"HEAVY",desc:"Slow, powerful close hit."},boomerang:{name:"Loop Disc",cost:240,damage:22,range:155,cooldown:.62,kind:"RETURN",desc:"A spinning returning disc."}};
let progress={wallet:0,power:0,health:0,magnet:0,idle:0,weapon:"pulse",ownedWeapons:["pulse"],campaignLevel:1,bestLevel:1,lastSeen:Date.now()};
function loadProgress(){try{const v=JSON.parse(localStorage.getItem(SAVE_KEY)||"{}");progress={...progress,...v};progress.campaignLevel=clamp(Number(progress.campaignLevel)||1,1,8);progress.bestLevel=clamp(Number(progress.bestLevel)||1,1,8);if(!Array.isArray(progress.ownedWeapons))progress.ownedWeapons=["pulse"];progress.wallet=Math.max(0,Number(progress.wallet)||0);const away=Math.min(8*60*60*1000,Math.max(0,Date.now()-(Number(progress.lastSeen)||Date.now())));const rate=progress.idle*.5;const earned=Math.floor(away/1000*rate);if(earned){progress.wallet+=earned;showIdleToast(earned);}progress.lastSeen=Date.now();saveProgress();}catch(e){console.warn("Could not load local arena progress",e);}}
function saveProgress(){progress.lastSeen=Date.now();try{localStorage.setItem(SAVE_KEY,JSON.stringify(progress));}catch(e){console.warn("Could not save arena progress",e);}}
function showIdleToast(n){const el=$("combatStatus");if(el)el.textContent=`Welcome back! +${n} idle crystals`;}
function weapon(){return weaponDefs[progress.weapon]||weaponDefs.pulse;}
function upgradeCost(type){return type==="power"?45+progress.power*65:type==="health"?55+progress.health*75:type==="magnet"?70+progress.magnet*85:80+progress.idle*95;}
function buyUpgrade(type){const cost=upgradeCost(type);if(progress.wallet<cost)return;progress.wallet-=cost;progress[type]++;saveProgress();renderShop();updateHud();}
function buyWeapon(id){const w=weaponDefs[id];if(!w)return;if(progress.ownedWeapons.includes(id)){progress.weapon=id;}else{if(progress.wallet<w.cost)return;progress.wallet-=w.cost;progress.ownedWeapons.push(id);progress.weapon=id;}saveProgress();renderShop();updateHud();}
function renderShop(){const bal=$("shopBalance");if(bal)bal.textContent=`${progress.wallet} CRYSTALS`;
 const upgrades=[ ["power","Strike power",`+${progress.power*4}% damage`],["health","Vitality",`+${progress.health*15} max HP`],["magnet","Crystal magnet",`+${progress.magnet*35} pickup range`],["idle","Idle generator",`${(progress.idle*.5).toFixed(1)} crystals/sec`] ];
 const up=$("upgradeShop");if(up)up.innerHTML=upgrades.map(([id,name,desc])=>`<div class="retro-buy"><span>${name}<br><small>${desc}</small></span><button ${progress.wallet<upgradeCost(id)?"disabled":""} onclick="window.whisperBuyUpgrade('${id}')">${upgradeCost(id)} ✦</button></div>`).join("");
 const ws=$("weaponShop");if(ws)ws.innerHTML=Object.entries(weaponDefs).map(([id,w])=>{const owned=progress.ownedWeapons.includes(id);const equipped=progress.weapon===id;return `<div class="retro-buy"><span>${w.name}<br><small>${w.kind} · ${w.damage} DMG</small></span><button class="${equipped?"equipped":""}" ${!owned&&progress.wallet<w.cost?"disabled":""} onclick="window.whisperBuyWeapon('${id}')">${equipped?"EQUIPPED":owned?"EQUIP":w.cost+" ✦"}</button></div>`;}).join("");
 const idle=$("idleShop");if(idle)idle.innerHTML=`<div class="retro-buy"><span>Generator level ${progress.idle}<br><small>Produces ${(progress.idle*.5).toFixed(1)} crystals/sec</small></span><button ${progress.wallet<upgradeCost("idle")?"disabled":""} onclick="window.whisperBuyUpgrade('idle')">${upgradeCost("idle")} ✦</button></div>`;
 const info=$("idleShopInfo");if(info)info.textContent="Buy generator levels to earn crystals while the game is closed. Offline earnings are capped at 8 hours.";
}
window.whisperBuyUpgrade=buyUpgrade;window.whisperBuyWeapon=buyWeapon;
loadProgress();renderShop();
setInterval(()=>{if(progress.idle>0){progress.wallet+=progress.idle*.5;renderShop();updateHud();saveProgress();}},1000);
let player={x:90,y:420,vx:0,vy:0,w:34,h:48,hp:100+progress.health*15,maxHp:100+progress.health*15,face:1,ground:false,jumps:0,attackUntil:0,cooldown:0,invuln:0,ko:0,name:"You",dashUntil:0,dashCooldown:0,blocking:false,specialUntil:0,specialCooldown:0,speedBuff:0,damageBuff:0,shieldBuff:0};
const COLORS=["#60a5fa","#fb7185","#34d399","#fbbf24","#c084fc"];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const random=(a,b)=>a+Math.random()*(b-a);
function setStatus(s){if($("combatStatus"))$("combatStatus").textContent=s;}
function setConnection(s){if($("gameConnection"))$("gameConnection").textContent=s;}
function updateHud(){
  $("combatHealth").textContent=`Health: ${Math.max(0,Math.ceil(player.hp))}/${player.maxHp||100}`;
  const level=LEVELS[progress.campaignLevel-1];
  $("combatScore").textContent=matchMode==="campaign"?`Level ${progress.campaignLevel}/8 · KOs: ${score} · Crystals: ${progress.wallet}`:`KOs: ${score} · Crystals: ${progress.wallet}`;
  const stage=$("campaignStage");if(stage)stage.textContent=`${matchMode==="campaign"?`STAGE ${progress.campaignLevel} / 8`:(matchMode==="online"?"ONLINE MATCH":"PRACTICE MODE")}`;
  const objective=$("campaignObjective");if(objective)objective.textContent=matchMode==="campaign"?(bots.every(b=>b.hp<=0)?"LEVEL CLEAR!":"DEFEAT ALL RIVALS"):"FIGHT!";
  const best=$("campaignBest");if(best)best.textContent=`BEST: ${progress.bestLevel}/8`;
  renderShop();
}
function setLevelLayout(level){
  const layouts=[
    [{x:0,y:500,w:2400,h:40},{x:190,y:405,w:230,h:18},{x:540,y:330,w:230,h:18},{x:900,y:415,w:240,h:18},{x:1260,y:325,w:250,h:18},{x:1650,y:410,w:250,h:18},{x:2020,y:335,w:220,h:18},{x:760,y:225,w:170,h:16},{x:1500,y:215,w:190,h:16}],
    [{x:0,y:500,w:2400,h:40},{x:140,y:410,w:300,h:18},{x:520,y:350,w:180,h:18},{x:820,y:280,w:240,h:18},{x:1180,y:390,w:220,h:18},{x:1510,y:315,w:250,h:18},{x:1900,y:400,w:300,h:18},{x:1000,y:180,w:190,h:16}],
    [{x:0,y:500,w:2400,h:40},{x:220,y:420,w:180,h:18},{x:500,y:300,w:210,h:18},{x:820,y:390,w:190,h:18},{x:1100,y:250,w:220,h:18},{x:1430,y:370,w:190,h:18},{x:1740,y:270,w:220,h:18},{x:2050,y:410,w:180,h:18},{x:1280,y:150,w:180,h:16}]
  ];
  platforms=layouts[level.layout].map(p=>({...p}));
}
function makeBots(){
 const lv=LEVELS[progress.campaignLevel-1]||LEVELS[0];
 const count=matchMode==="campaign"?lv.foes:3;
 bots=Array.from({length:count},(_,i)=>({id:"bot"+i,name:matchMode==="campaign"?(count===1?"GLITCH OVERLORD":`Rival ${i+1}`):["Training Bot","Rival Bot","Guard Bot"][i%3],x:520+i*(Math.min(1500,1450)/Math.max(1,count-1)),y:420,vx:0,vy:0,w:count===1?58:34,h:count===1?68:48,hp:matchMode==="campaign"?lv.hp:100,maxHp:matchMode==="campaign"?lv.hp:100,face:-1,ground:false,attackUntil:0,cooldown:random(.3,1),invuln:0,ai:random(0,2),speed:matchMode==="campaign"?lv.speed:1,color:COLORS[(i+1)%COLORS.length],ko:0,blocking:false}));
}
function startMatch(){
  matchMode=$("combatMode").value; levelClearShown=false; matchStarted=true; paused=false; score=0;shards=progress.wallet;camera=0;particles=[];crystals=[];crystalTimer=0;powerups=[];powerupTimer=0;setLevelLayout(matchMode==="campaign"?(LEVELS[progress.campaignLevel-1]||LEVELS[0]):{layout:0});
  player={x:90,y:420,vx:0,vy:0,w:34,h:48,hp:100+progress.health*15,maxHp:100+progress.health*15,face:1,ground:false,jumps:0,attackUntil:0,cooldown:0,invuln:0,ko:0,name:user?.displayName||user?.email?.split("@")[0]||"Player",dashUntil:0,dashCooldown:0,blocking:false,specialUntil:0,specialCooldown:0,speedBuff:0,damageBuff:0,shieldBuff:0};
  makeBots();
  if(matchMode==="campaign"){setConnection("CAMPAIGN · SOLO QUEST");setStatus(`Level ${progress.campaignLevel}: ${LEVELS[progress.campaignLevel-1].name}`);}
  else if(matchMode==="online"){
    if(!user){setStatus("Sign in to play online");return;}
    setConnection("Connecting to online arena…"); setStatus("Online arena");
    publishOwn();
  }else if(matchMode==="bots"){setConnection("Solo · Practice bots");setStatus("Practice match · bots respawn");}
  updateHud(); draw();
}
function jump(p){if(p.ground||p.jumps<2){p.vy=p.jumps===0?-620:-560;p.ground=false;p.jumps=(p.jumps||0)+1;burst(p.x+p.w/2,p.y+p.h,"#93c5fd");}}
function attack(p,now){if(p.cooldown>0)return;const w=p===player?weapon():weaponDefs.pulse;p.cooldown=p===player?w.cooldown:.62;p.attackUntil=now+(p===player&&w.kind==="RANGED"?.32:.18);if(p===player){p.attackRange=w.range;p.attackDamage=w.damage*(1+progress.power*.04)*(p.damageBuff>0?1.8:1);p.attackKind=w.kind;p.attackAt=Date.now();}if(p===player&&matchMode==="online"){
  attackCounter++; publishOwn();
}}
function rectHit(a,b){return a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;}
function hurt(target,amount,from){if(target.invuln>0||target.hp<=0)return;if(target===player&&target.shieldBuff>0){burst(target.x+target.w/2,target.y+target.h/2,"#67e8f9");return;}const blocked=!!target.blocking&&((target.face>0&&from.x>target.x)||(target.face<0&&from.x<target.x));if(blocked){amount*=.28;target.vx*=.35;burst(target.x+target.w/2,target.y+target.h/2,"#67e8f9");}target.hp=Math.max(0,target.hp-amount);target.invuln=blocked?.22:.48;if(!blocked){target.vx=(target.x<from.x?-1:1)*260;target.vy=-170;}burst(target.x+target.w/2,target.y+target.h/2,"#fbbf24");if(target.hp<=0){target.ko=(target.ko||0)+1;if(target===player){setStatus("Knocked out · respawning…");setTimeout(()=>{if(running&&matchStarted){player.x=Math.max(70,camera+120);player.y=400;player.hp=player.maxHp||100;player.invuln=1.5;updateHud();}},1100);}else{score++;const reward=matchMode==="campaign"?18+progress.campaignLevel*3:12;progress.wallet+=reward;shards=progress.wallet;saveProgress();renderShop();if(matchMode==="bots"){setTimeout(()=>{if(running){target.x=random(400,WORLD_W-100);target.y=420;target.hp=target.maxHp||100;target.invuln=1.2;}},900);}else if(matchMode==="campaign"){checkLevelClear();}}}updateHud();}
let levelClearShown=false;
function checkLevelClear(){
 if(matchMode!=="campaign"||levelClearShown||!bots.length||!bots.every(b=>b.hp<=0))return;
 levelClearShown=true;paused=true;
 const lv=LEVELS[progress.campaignLevel-1];progress.wallet+=lv.reward;
 progress.bestLevel=Math.max(progress.bestLevel,Math.min(8,progress.campaignLevel+1));
 if(progress.campaignLevel<8)progress.campaignLevel++;
 saveProgress();updateHud();
 setStatus(progress.campaignLevel===8&&lv.name==="THE FINAL BOSS"?"CAMPAIGN COMPLETE!":"LEVEL CLEARED! Press NEXT LEVEL / RESTART to continue.");
 setConnection(`CLEAR BONUS +${lv.reward} CRYSTALS`);
 }
function burst(x,y,color){for(let i=0;i<8;i++)particles.push({x,y,vx:random(-150,150),vy:random(-190,70),life:.35,color});}
function physics(p,dt){p.vy+=1500*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=Math.pow(.0008,dt);p.x=clamp(p.x,0,WORLD_W-p.w);p.ground=false;
  for(const q of platforms){if(p.x+p.w>q.x&&p.x<q.x+q.w&&p.y+p.h>=q.y&&p.y+p.h-p.vy*dt<=q.y+8&&p.vy>=0){p.y=q.y-p.h;p.vy=0;p.ground=true;}}
  if(p.y+p.h>FLOOR){p.y=FLOOR-p.h;p.vy=0;p.ground=true;}
  if(p.ground)p.jumps=0;
  p.cooldown=Math.max(0,p.cooldown-dt);p.invuln=Math.max(0,p.invuln-dt);p.dashCooldown=Math.max(0,(p.dashCooldown||0)-dt);p.specialCooldown=Math.max(0,(p.specialCooldown||0)-dt);
}
function playerInput(dt,now){
  const left=keys.has("ArrowLeft")||keys.has("KeyA"),right=keys.has("ArrowRight")||keys.has("KeyD");
  if(left){player.vx-=1900*dt;player.face=-1;}if(right){player.vx+=1900*dt;player.face=1;}
  player.vx=clamp(player.vx,-(player.speedBuff>0?430:300),(player.speedBuff>0?430:300));
  const jumpDown=keys.has("Space")||keys.has("ArrowUp")||keys.has("KeyW");
  if(jumpDown&&!player._jump)jump(player);player._jump=jumpDown;
  if(keys.has("KeyJ")&&!player._attack)attack(player,now);player._attack=keys.has("KeyJ");
  if(keys.has("KeyK")&&!player._dash&&player.dashCooldown<=0){player.dashUntil=now+.18;player.dashCooldown=1.35;player.vx=player.face*720;player.vy=Math.min(player.vy,25);burst(player.x+player.w/2,player.y+player.h/2,"#a78bfa");}player._dash=keys.has("KeyK");
  player.blocking=keys.has("KeyL");
  if(keys.has("KeyE")&&!player._special&&player.specialCooldown<=0){player.specialUntil=now+.28;player.specialCooldown=4.5;burst(player.x+player.w/2+player.face*30,player.y+player.h/2,"#22d3ee");if(matchMode==="bots"||matchMode==="campaign"){for(const bot of bots){const dx=bot.x-player.x;if(Math.abs(dx)<145&&Math.abs(bot.y-player.y)<90)hurt(bot,30,player);}}else{for(const foe of Object.values(remotePlayers)){const dx=foe.x-player.x;if(Math.abs(dx)<145&&Math.abs(foe.y-player.y)<90)hurt(foe,30,player);}}}player._special=keys.has("KeyE");
}
function doCombat(now){
  const targets=(matchMode==="bots"||matchMode==="campaign")?bots:Object.values(remotePlayers).filter(x=>x.uid!==user?.uid);
  if(player.attackUntil>now){for(const t of targets){const b={x:t.x,y:t.y,w:t.w||34,h:t.h||48};const reach=player.attackRange||weapon().range;const zone={x:player.face>0?player.x+player.w:player.x-reach,y:player.y+8,w:reach,h:32};if(rectHit(zone,b))hurt(t,player.attackDamage||weapon().damage,player);}}
  if(matchMode==="bots"||matchMode==="campaign")for(const bot of bots){if(bot.hp<=0)continue;const dx=(player.x-bot.x);bot.face=dx<0?-1:1;bot.ai-=.016;if(Math.abs(dx)<300){bot.vx=clamp(bot.vx+Math.sign(dx)*520*.016*(bot.speed||1),-190*(bot.speed||1),190*(bot.speed||1));if(bot.ai<=0){if(Math.abs(dx)<65)attack(bot,now);else if(bot.ground&&Math.random()<.30)jump(bot);bot.blocking=Math.abs(dx)<95&&Math.random()<.24;bot.ai=random(.28,.72);}}else bot.vx*=.92;if(bot.attackUntil>now){const zone={x:bot.face>0?bot.x+bot.w:bot.x-40,y:bot.y+8,w:40,h:32};if(rectHit(zone,player))hurt(player,10,bot);}}
}
function drawFighter(p,color,isLocal=false,now=performance.now()/1000){const x=p.x-camera,y=p.y;ctx.save();if(p.invuln>0&&Math.floor(now*18)%2===0)ctx.globalAlpha=.42;
  ctx.fillStyle="#0b1020";ctx.fillRect(x+5,y+10,p.w-10,p.h-10);ctx.fillStyle=color;ctx.fillRect(x+4,y+13,p.w-8,p.h-13);ctx.fillStyle="#f2c7a5";ctx.beginPath();ctx.arc(x+p.w/2,y+10,11,0,Math.PI*2);ctx.fill();ctx.fillStyle="#111827";ctx.fillRect(x+(p.face>0?19:9),y+8,4,3);
  ctx.fillStyle="#fff";ctx.font="11px Arial";ctx.textAlign="center";ctx.fillText(p.name||"Player",x+p.w/2,y-9);
  ctx.fillStyle="#1f2937";ctx.fillRect(x-2,y-5,p.w+4,4);ctx.fillStyle=p.hp>55?"#22c55e":p.hp>25?"#f59e0b":"#ef4444";ctx.fillRect(x-2,y-5,(p.w+4)*Math.max(0,p.hp)/100,4);
  if(isLocal&&p.shieldBuff>0){ctx.strokeStyle="#67e8f9";ctx.lineWidth=5;ctx.shadowColor="#67e8f9";ctx.shadowBlur=16;ctx.beginPath();ctx.arc(x+p.w/2,y+24,34,0,Math.PI*2);ctx.stroke();ctx.shadowBlur=0;}
  if(p.blocking){ctx.strokeStyle="#67e8f9";ctx.lineWidth=4;ctx.beginPath();ctx.arc(x+p.w/2,y+24,27,0,Math.PI*2);ctx.stroke();}
  if(p.specialUntil>now){ctx.strokeStyle="#22d3ee";ctx.lineWidth=5;ctx.beginPath();ctx.arc(x+p.w/2,y+24,58,0,Math.PI*2);ctx.stroke();}
  // Large, high-contrast held weapon so it is easy to identify during online play.
  const equipped=isLocal?progress.weapon:"pulse",def=weaponDefs[equipped]||weaponDefs.pulse;
  const handX=x+p.w/2+p.face*13,handY=y+31,tipX=handX+p.face*(equipped==="bow"?34:equipped==="hammer"?32:equipped==="boomerang"?28:29);
  ctx.save();ctx.lineCap="round";ctx.lineJoin="round";ctx.shadowBlur=12;
  if(equipped==="bow"){ctx.strokeStyle="#ffe66d";ctx.shadowColor="#ffe66d";ctx.lineWidth=5;ctx.beginPath();ctx.arc(handX+p.face*9,handY,19,p.face>0?-1.25:Math.PI-1.25,p.face>0?1.25:Math.PI+1.25);ctx.stroke();ctx.strokeStyle="#ffffff";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(handX,handY-18);ctx.lineTo(handX,handY+18);ctx.stroke();}
  else if(equipped==="hammer"){ctx.strokeStyle="#ff73d4";ctx.shadowColor="#ff73d4";ctx.lineWidth=7;ctx.beginPath();ctx.moveTo(handX,handY);ctx.lineTo(tipX,handY-3);ctx.stroke();ctx.fillStyle="#ffe4fa";ctx.fillRect(tipX-p.face*8,handY-14,16,22);}
  else if(equipped==="boomerang"){ctx.strokeStyle="#8bffcf";ctx.shadowColor="#8bffcf";ctx.lineWidth=6;ctx.beginPath();ctx.arc(handX+p.face*13,handY,13,p.face>0?-.8:Math.PI-.8,p.face>0?2.3:Math.PI+2.3);ctx.stroke();}
  else{ctx.strokeStyle="#72f7ff";ctx.shadowColor="#72f7ff";ctx.lineWidth=7;ctx.beginPath();ctx.moveTo(handX,handY);ctx.lineTo(tipX,handY-7);ctx.stroke();ctx.strokeStyle="#ffffff";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(handX,handY);ctx.lineTo(tipX,handY-7);ctx.stroke();}
  ctx.restore();
  if(p.attackUntil>now){ctx.strokeStyle=p.attackKind==="RANGED"?"#ffe66d":p.attackKind==="HEAVY"?"#ff73d4":"#a5f3fc";ctx.lineWidth=5;ctx.shadowColor="#22d3ee";ctx.shadowBlur=18;ctx.beginPath();const sx=x+p.w/2+p.face*23;ctx.arc(sx,y+25,24,p.face>0?-.9:Math.PI-.9,p.face>0?.9:Math.PI+.9);ctx.stroke();}
  ctx.restore();}

function spawnCrystal(){const x=clamp(player.x+random(180,620),80,WORLD_W-80);const platform=platforms.filter(q=>q.y<FLOOR&&x>=q.x-20&&x<=q.x+q.w+20).sort((a,b)=>Math.abs(a.x+a.w/2-x)-Math.abs(b.x+b.w/2-x))[0];crystals.push({x,y:platform?platform.y-25:455,phase:random(0,Math.PI*2)});}
function updateCrystals(dt,now){crystalTimer+=dt;if(crystalTimer>5&&crystals.length<5){spawnCrystal();crystalTimer=0;}for(const c of crystals)c.phase+=dt*3;crystals=crystals.filter(c=>{const magnet=progress.magnet*35;const hit=player.x-magnet<c.x+17&&player.x+player.w+magnet>c.x-17&&player.y- magnet<c.y+17&&player.y+player.h+magnet>c.y-17;if(hit){const bonus=1+progress.magnet;progress.wallet+=bonus;shards=progress.wallet;saveProgress();burst(c.x,c.y,"#facc15");updateHud();return false;}return true;});}
const POWERUP_TYPES={speed:{label:"SPEED BOOST",color:"#38bdf8",symbol:"⚡",duration:8},damage:{label:"DAMAGE BOOST",color:"#fb7185",symbol:"✦",duration:8},shield:{label:"SHIELD",color:"#67e8f9",symbol:"⬡",duration:7},health:{label:"HEALTH +35",color:"#4ade80",symbol:"♥",duration:0}};
function spawnPowerup(){const types=Object.keys(POWERUP_TYPES);const type=types[Math.floor(Math.random()*types.length)];const x=clamp(player.x+random(260,650),80,WORLD_W-80);const platform=platforms.filter(q=>q.y<FLOOR&&x>=q.x-20&&x<=q.x+q.w+20).sort((a,b)=>Math.abs(a.x+a.w/2-x)-Math.abs(b.x+b.w/2-x))[0];powerups.push({x,y:platform?platform.y-26:455,type,phase:random(0,Math.PI*2)});}
function updatePowerups(dt){powerupTimer+=dt;if(powerupTimer>12&&powerups.length<3){spawnPowerup();powerupTimer=0;}for(const p of powerups)p.phase+=dt*3;powerups=powerups.filter(p=>{const hit=player.x<p.x+22&&player.x+player.w>p.x-22&&player.y<p.y+22&&player.y+player.h>p.y-22;if(!hit)return true;const def=POWERUP_TYPES[p.type];if(p.type==="health")player.hp=Math.min(player.maxHp,player.hp+35);else player[p.type+"Buff"]=def.duration;burst(p.x,p.y,def.color);setStatus("POWER-UP: "+def.label+(def.duration?" · "+def.duration+" seconds":""));updateHud();return false;});}
function drawPowerups(){for(const p of powerups){const def=POWERUP_TYPES[p.type],y=p.y+Math.sin(p.phase)*6,x=p.x-camera;ctx.save();ctx.shadowColor=def.color;ctx.shadowBlur=20;ctx.fillStyle=def.color;ctx.beginPath();ctx.arc(x,y,15,0,Math.PI*2);ctx.fill();ctx.shadowBlur=0;ctx.fillStyle="#101426";ctx.font="bold 16px Arial";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(def.symbol,x,y+1);ctx.restore();}}
function updateBuffTimers(dt){for(const key of ["speedBuff","damageBuff","shieldBuff"])player[key]=Math.max(0,(player[key]||0)-dt);}
function buffSummary(){const a=[];if(player.speedBuff>0)a.push("⚡ Speed "+Math.ceil(player.speedBuff)+"s");if(player.damageBuff>0)a.push("✦ Damage "+Math.ceil(player.damageBuff)+"s");if(player.shieldBuff>0)a.push("⬡ Shield "+Math.ceil(player.shieldBuff)+"s");return a.length?a.join(" · "):"No active power-ups";}

function drawCrystals(){for(const c of crystals){const y=c.y+Math.sin(c.phase)*5;ctx.save();ctx.translate(c.x-camera,y);ctx.rotate(Math.PI/4);ctx.fillStyle="#facc15";ctx.shadowColor="#facc15";ctx.shadowBlur=16;ctx.fillRect(-8,-8,16,16);ctx.restore();}}

function draw(){const now=performance.now()/1000;ctx.clearRect(0,0,W,H);const bg=ctx.createLinearGradient(0,0,0,H);bg.addColorStop(0,"#111b38");bg.addColorStop(1,"#070b18");ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
  ctx.save();ctx.translate(-camera,0);ctx.strokeStyle="rgba(148,163,184,.09)";for(let x=0;x<WORLD_W;x+=80){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();}
  for(const q of platforms){ctx.fillStyle=q.y===FLOOR?"#24304c":"#364b76";ctx.fillRect(q.x,q.y,q.w,q.h);ctx.fillStyle="#7dd3fc";ctx.fillRect(q.x,q.y,q.w,4);}
  ctx.restore();
  drawCrystals();drawPowerups();
  if(matchMode==="bots"||matchMode==="campaign")bots.forEach(b=>drawFighter(b,b.color,false,now));else Object.values(remotePlayers).filter(x=>x.uid!==user?.uid).forEach((r,i)=>drawFighter(r,COLORS[i%COLORS.length],false,now));
  drawFighter(player,"#818cf8",true,now);
  particles.forEach(a=>{ctx.globalAlpha=clamp(a.life/.35,0,1);ctx.fillStyle=a.color;ctx.fillRect(a.x-camera,a.y,4,4);});ctx.globalAlpha=1;
  ctx.fillStyle="#cbd5e1";ctx.font="13px Arial";ctx.fillText(matchMode==="campaign"?`LEVEL ${progress.campaignLevel}: ${LEVELS[progress.campaignLevel-1].name}`:matchMode==="bots"?"PRACTICE ARENA":"ONLINE ARENA",18,25);ctx.fillStyle="#ffe66d";ctx.fillText(`WEAPON: ${weapon().name.toUpperCase()}`,18,45);ctx.fillStyle="#a7f3d0";ctx.font="12px Arial";ctx.fillText(buffSummary(),18,64);
}
function updatePlayersList(){const el=$("combatPlayerList");if(!el)return;const entries=(matchMode==="bots"||matchMode==="campaign")?bots.map(b=>({name:b.name,hp:b.hp,kind:"BOT"})):Object.values(remotePlayers).map(r=>({name:r.name||"Player",hp:r.hp??100,kind:r.uid===user?.uid?"YOU":"ONLINE"}));if(matchMode==="online"&&!entries.length){el.innerHTML='<div class="game-side-note">Waiting for other players to join…</div>';return;}el.innerHTML=entries.map(p=>`<div class="combat-player"><span>${escapeHtml(p.name)}</span><small>${p.kind} · ${Math.max(0,Math.ceil(p.hp))} HP</small></div>`).join("");}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function publishOwn(){if(!myRef||!user||matchMode!=="online"||publishBusy)return;publishBusy=true;try{await set(myRef,{uid:user.uid,name:(user.displayName||user.email?.split("@")[0]||"Player").slice(0,20),x:Math.round(player.x),y:Math.round(player.y),w:player.w,h:player.h,hp:Math.round(player.hp),face:player.face,attackId:attackCounter,attackUntil:player.attackUntil,attackAt:player.attackAt||0,attackRange:player.attackRange||weapon().range,attackDamage:player.attackDamage||weapon().damage,updatedAt:Date.now()});}catch(e){setConnection("Online sync error · check database rules");console.warn("Arena sync failed",e);}finally{publishBusy=false;}}
function startOnline(){if(playersUnsub)playersUnsub();myRef=ref(db,`game/arena/players/${user.uid}`);onDisconnect(myRef).remove().catch(e=>console.warn("onDisconnect setup:",e));playersUnsub=onValue(arenaRef,snap=>{const data=snap.val()||{};const now=Date.now();remotePlayers={};for(const [uid,v] of Object.entries(data)){if(!v||now-(v.updatedAt||0)>12000)continue;remotePlayers[uid]={...v,uid,attackUntil:(Date.now()-(v.attackAt||0)<220?performance.now()/1000+.12:0)};if(uid!==user.uid&&seenAttacks[uid]!==v.attackId){if(seenAttacks[uid]!==undefined&&Date.now()-(v.attackAt||0)<420){const dx=player.x-v.x;const reach=Math.min(280,Math.max(45,Number(v.attackRange)||82));const inFront=(v.face>0?dx>0&&dx<reach:dx<0&&dx>-reach);if(inFront&&Math.abs(player.y-v.y)<65)hurt(player,Math.min(45,Number(v.attackDamage)||12),{x:v.x});}seenAttacks[uid]=v.attackId;}}updatePlayersList();if(matchMode==="online")setConnection(`${Object.keys(remotePlayers).length} player(s) connected`);},e=>{setConnection("Online unavailable · check Firebase rules");console.error(e);});}
function frame(ts){if(!running)return;const dt=Math.min(.033,(ts-(last||ts))/1000);last=ts;if(!paused&&matchStarted){const now=ts/1000;playerInput(dt,now);physics(player,dt);doCombat(now);for(const b of bots){if((matchMode==="bots"||matchMode==="campaign")&&b.hp>0)physics(b,dt);}for(const a of particles){a.x+=a.vx*dt;a.y+=a.vy*dt;a.vy+=400*dt;a.life-=dt;}particles=particles.filter(a=>a.life>0);updateCrystals(dt,now);updatePowerups(dt);updateBuffTimers(dt);camera=clamp(player.x-W*.42,0,WORLD_W-W);if(matchMode==="online"&&ts-lastPublish>110){lastPublish=ts;publishOwn();}updateHud();}draw();raf=requestAnimationFrame(frame);}
function openGame(){if(!user){setStatus("Sign in before opening the arena");return;}if(running)return;running=true;$("gameModal").style.display="flex";startMatch();if(matchMode==="online")startOnline();last=0;raf=requestAnimationFrame(frame);}
async function exitGame(){running=false;matchStarted=false;cancelAnimationFrame(raf);keys.clear();if(playersUnsub)playersUnsub();playersUnsub=null;if(myRef){try{await remove(myRef);}catch(e){console.warn(e);}myRef=null;}remotePlayers={};$("gameModal").style.display="none";}
function restart(){if(!running){openGame();return;}startMatch();if(matchMode==="online")startOnline();}
function modeChanged(){const mode=$("combatMode").value;const copy={campaign:"Campaign: defeat every rival in each of 8 stages. Later stages add tougher enemies. Your stage progress and upgrades save in this browser.",online:"Online arena: signed-in players share one live arena through Firebase Realtime Database. Both players must use the same game version and database rules.",bots:"Practice: fight three bots that respawn. This mode runs locally."};$("combatExplanation").textContent=copy[mode]||copy.campaign;if(mode==="campaign")setStatus(`Ready for Level ${progress.campaignLevel}: ${LEVELS[progress.campaignLevel-1].name}`); }
window.openGame=openGame;window.exitGame=exitGame;
$("combatMode").addEventListener("change",modeChanged);
$("combatStart").addEventListener("click",restart);
$("combatPause").addEventListener("click",()=>{paused=!paused;$("combatPause").textContent=paused?"▶ RESUME":"Ⅱ PAUSE";setStatus(paused?"Paused · scroll down to the workshop":"Match running");keys.clear();});
window.addEventListener("keydown",e=>{if(!running)return;
  if(paused){if(["ArrowLeft","ArrowRight","ArrowUp","Space"].includes(e.code))return;}
  if(["Digit1","Digit2","Digit3","Digit4"].includes(e.code)){const ids=["pulse","bow","hammer","boomerang"],id=ids[Number(e.code.slice(-1))-1];if(progress.ownedWeapons.includes(id)){progress.weapon=id;saveProgress();renderShop();setStatus(`Equipped ${weapon().name}`);draw();}else setStatus(`Unlock ${weaponDefs[id].name} in the Crystal Workshop first`);return;}
  if(["ArrowLeft","ArrowRight","ArrowUp","Space"].includes(e.code))e.preventDefault();keys.add(e.code);});
window.addEventListener("keyup",e=>keys.delete(e.code));window.addEventListener("blur",()=>keys.clear());
document.querySelectorAll("[data-combat-key]").forEach(btn=>{const key=btn.dataset.combatKey;btn.addEventListener("pointerdown",e=>{e.preventDefault();keys.add(key);});for(const ev of ["pointerup","pointerleave","pointercancel"])btn.addEventListener(ev,()=>keys.delete(key));});
onAuthStateChanged(auth,async u=>{user=u;if(!u){if(running)await exitGame();setConnection("Sign in required");}else if(running&&matchMode==="online"){startOnline();}});
modeChanged();
renderShop();
