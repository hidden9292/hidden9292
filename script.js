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
const platforms = [
  {x:0,y:500,w:2400,h:40}, {x:190,y:405,w:230,h:18},
  {x:540,y:330,w:230,h:18}, {x:900,y:415,w:240,h:18},
  {x:1260,y:325,w:250,h:18}, {x:1650,y:410,w:250,h:18},
  {x:2020,y:335,w:220,h:18}, {x:760,y:225,w:170,h:16},
  {x:1500,y:215,w:190,h:16}
];
let user=null, running=false, paused=false, raf=0, last=0, camera=0;
let myRef=null, playersUnsub=null, remotePlayers={};
let lastPublish=0, publishBusy=false, attackCounter=0, seenAttacks={};
let bots=[], particles=[], score=0, shards=0, crystals=[], crystalTimer=0, matchMode="bots", matchStarted=false;
let player={x:90,y:420,vx:0,vy:0,w:34,h:48,hp:100,face:1,ground:false,jumps:0,attackUntil:0,cooldown:0,invuln:0,ko:0,name:"You",dashUntil:0,dashCooldown:0,blocking:false,specialUntil:0,specialCooldown:0};
const COLORS=["#60a5fa","#fb7185","#34d399","#fbbf24","#c084fc"];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const random=(a,b)=>a+Math.random()*(b-a);
function setStatus(s){if($("combatStatus"))$("combatStatus").textContent=s;}
function setConnection(s){if($("gameConnection"))$("gameConnection").textContent=s;}
function updateHud(){ $("combatHealth").textContent=`Health: ${Math.max(0,Math.ceil(player.hp))}`; $("combatScore").textContent=`KOs: ${score} · Crystals: ${shards}`; }
function makeBots(){bots=[0,1,2].map((i)=>({id:"bot"+i,name:["Training Bot","Rival Bot","Guard Bot"][i],x:570+i*650,y:420,vx:0,vy:0,w:34,h:48,hp:100,face:-1,ground:false,attackUntil:0,cooldown:random(.3,1),invuln:0,ai:random(0,2),color:COLORS[i+1],ko:0}));}
function startMatch(){
  matchMode=$("combatMode").value; matchStarted=true; paused=false; score=0;shards=0;camera=0;particles=[];crystals=[];crystalTimer=0;
  player={x:90,y:420,vx:0,vy:0,w:34,h:48,hp:100,face:1,ground:false,jumps:0,attackUntil:0,cooldown:0,invuln:0,ko:0,name:user?.displayName||user?.email?.split("@")[0]||"Player",dashUntil:0,dashCooldown:0,blocking:false,specialUntil:0,specialCooldown:0};
  makeBots();
  if(matchMode==="online"){
    if(!user){setStatus("Sign in to play online");return;}
    setConnection("Connecting to online arena…"); setStatus("Online arena");
    publishOwn();
  }else{setConnection("Solo · Training bots");setStatus("Battle the training bots");}
  updateHud(); draw();
}
function jump(p){if(p.ground||p.jumps<2){p.vy=p.jumps===0?-620:-560;p.ground=false;p.jumps=(p.jumps||0)+1;burst(p.x+p.w/2,p.y+p.h,"#93c5fd");}}
function attack(p,now){if(p.cooldown>0)return;p.cooldown=.48;p.attackUntil=now+.18;if(p===player)p.attackAt=Date.now();if(p===player&&matchMode==="online"){
  attackCounter++; publishOwn();
}}
function rectHit(a,b){return a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;}
function hurt(target,amount,from){if(target.invuln>0||target.hp<=0)return;const blocked=!!target.blocking&&((target.face>0&&from.x>target.x)||(target.face<0&&from.x<target.x));if(blocked){amount*=.28;target.vx*=.35;burst(target.x+target.w/2,target.y+target.h/2,"#67e8f9");}target.hp=Math.max(0,target.hp-amount);target.invuln=blocked?.22:.48;if(!blocked){target.vx=(target.x<from.x?-1:1)*260;target.vy=-170;}burst(target.x+target.w/2,target.y+target.h/2,"#fbbf24");if(target.hp<=0){target.ko=(target.ko||0)+1;if(target===player){setStatus("Knocked out · respawning…");setTimeout(()=>{if(running&&matchStarted){player.x=Math.max(70,camera+120);player.y=400;player.hp=100;player.invuln=1.5;updateHud();}},1100);}else{score++;setTimeout(()=>{if(running){target.x=random(400,WORLD_W-100);target.y=420;target.hp=100;target.invuln=1.2;}},900);}}updateHud();}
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
  player.vx=clamp(player.vx,-300,300);
  const jumpDown=keys.has("Space")||keys.has("ArrowUp")||keys.has("KeyW");
  if(jumpDown&&!player._jump)jump(player);player._jump=jumpDown;
  if(keys.has("KeyJ")&&!player._attack)attack(player,now);player._attack=keys.has("KeyJ");
  if(keys.has("KeyK")&&!player._dash&&player.dashCooldown<=0){player.dashUntil=now+.18;player.dashCooldown=1.35;player.vx=player.face*720;player.vy=Math.min(player.vy,25);burst(player.x+player.w/2,player.y+player.h/2,"#a78bfa");}player._dash=keys.has("KeyK");
  player.blocking=keys.has("KeyL");
  if(keys.has("KeyE")&&!player._special&&player.specialCooldown<=0){player.specialUntil=now+.28;player.specialCooldown=4.5;burst(player.x+player.w/2+player.face*30,player.y+player.h/2,"#22d3ee");if(matchMode==="bots"){for(const bot of bots){const dx=bot.x-player.x;if(Math.abs(dx)<145&&Math.abs(bot.y-player.y)<90)hurt(bot,30,player);}}else{for(const foe of Object.values(remotePlayers)){const dx=foe.x-player.x;if(Math.abs(dx)<145&&Math.abs(foe.y-player.y)<90)hurt(foe,30,player);}}}player._special=keys.has("KeyE");
}
function doCombat(now){
  const targets=matchMode==="bots"?bots:Object.values(remotePlayers).filter(x=>x.uid!==user?.uid);
  if(player.attackUntil>now){for(const t of targets){const b={x:t.x,y:t.y,w:t.w||34,h:t.h||48};const zone={x:player.face>0?player.x+player.w:player.x-42,y:player.y+8,w:42,h:32};if(rectHit(zone,b))hurt(t,18,player);}}
  if(matchMode==="bots")for(const bot of bots){if(bot.hp<=0)continue;const dx=(player.x-bot.x);bot.face=dx<0?-1:1;bot.ai-=.016;if(Math.abs(dx)<300){bot.vx=clamp(bot.vx+Math.sign(dx)*520*.016,-190,190);if(bot.ai<=0){if(Math.abs(dx)<65)attack(bot,now);else if(bot.ground&&Math.random()<.30)jump(bot);bot.blocking=Math.abs(dx)<95&&Math.random()<.24;bot.ai=random(.28,.72);}}else bot.vx*=.92;if(bot.attackUntil>now){const zone={x:bot.face>0?bot.x+bot.w:bot.x-40,y:bot.y+8,w:40,h:32};if(rectHit(zone,player))hurt(player,10,bot);}}
}
function drawFighter(p,color,isLocal=false,now=performance.now()/1000){const x=p.x-camera,y=p.y;ctx.save();if(p.invuln>0&&Math.floor(now*18)%2===0)ctx.globalAlpha=.42;
  ctx.fillStyle="#0b1020";ctx.fillRect(x+5,y+10,p.w-10,p.h-10);ctx.fillStyle=color;ctx.fillRect(x+4,y+13,p.w-8,p.h-13);ctx.fillStyle="#f2c7a5";ctx.beginPath();ctx.arc(x+p.w/2,y+10,11,0,Math.PI*2);ctx.fill();ctx.fillStyle="#111827";ctx.fillRect(x+(p.face>0?19:9),y+8,4,3);
  ctx.fillStyle="#fff";ctx.font="11px Arial";ctx.textAlign="center";ctx.fillText(p.name||"Player",x+p.w/2,y-9);
  ctx.fillStyle="#1f2937";ctx.fillRect(x-2,y-5,p.w+4,4);ctx.fillStyle=p.hp>55?"#22c55e":p.hp>25?"#f59e0b":"#ef4444";ctx.fillRect(x-2,y-5,(p.w+4)*Math.max(0,p.hp)/100,4);
  if(p.blocking){ctx.strokeStyle="#67e8f9";ctx.lineWidth=4;ctx.beginPath();ctx.arc(x+p.w/2,y+24,27,0,Math.PI*2);ctx.stroke();}
  if(p.specialUntil>now){ctx.strokeStyle="#22d3ee";ctx.lineWidth=5;ctx.beginPath();ctx.arc(x+p.w/2,y+24,58,0,Math.PI*2);ctx.stroke();}
  if(p.attackUntil>now){ctx.strokeStyle="#a5f3fc";ctx.lineWidth=5;ctx.shadowColor="#22d3ee";ctx.shadowBlur=18;ctx.beginPath();const sx=x+p.w/2+p.face*23;ctx.arc(sx,y+25,24,p.face>0?-.9:Math.PI-.9,p.face>0?.9:Math.PI+.9);ctx.stroke();}
  ctx.restore();}

function spawnCrystal(){const x=clamp(player.x+random(180,620),80,WORLD_W-80);const platform=platforms.filter(q=>q.y<FLOOR&&x>=q.x-20&&x<=q.x+q.w+20).sort((a,b)=>Math.abs(a.x+a.w/2-x)-Math.abs(b.x+b.w/2-x))[0];crystals.push({x,y:platform?platform.y-25:455,phase:random(0,Math.PI*2)});}
function updateCrystals(dt,now){crystalTimer+=dt;if(crystalTimer>5&&crystals.length<5){spawnCrystal();crystalTimer=0;}for(const c of crystals)c.phase+=dt*3;crystals=crystals.filter(c=>{const hit=player.x<c.x+17&&player.x+player.w>c.x-17&&player.y<c.y+17&&player.y+player.h>c.y-17;if(hit){shards++;burst(c.x,c.y,"#facc15");updateHud();return false;}return true;});}
function drawCrystals(){for(const c of crystals){const y=c.y+Math.sin(c.phase)*5;ctx.save();ctx.translate(c.x-camera,y);ctx.rotate(Math.PI/4);ctx.fillStyle="#facc15";ctx.shadowColor="#facc15";ctx.shadowBlur=16;ctx.fillRect(-8,-8,16,16);ctx.restore();}}

function draw(){const now=performance.now()/1000;ctx.clearRect(0,0,W,H);const bg=ctx.createLinearGradient(0,0,0,H);bg.addColorStop(0,"#111b38");bg.addColorStop(1,"#070b18");ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
  ctx.save();ctx.translate(-camera,0);ctx.strokeStyle="rgba(148,163,184,.09)";for(let x=0;x<WORLD_W;x+=80){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();}
  for(const q of platforms){ctx.fillStyle=q.y===FLOOR?"#24304c":"#364b76";ctx.fillRect(q.x,q.y,q.w,q.h);ctx.fillStyle="#7dd3fc";ctx.fillRect(q.x,q.y,q.w,4);}
  ctx.restore();
  drawCrystals();
  if(matchMode==="bots")bots.forEach(b=>drawFighter(b,b.color,false,now));else Object.values(remotePlayers).filter(x=>x.uid!==user?.uid).forEach((r,i)=>drawFighter(r,COLORS[i%COLORS.length],false,now));
  drawFighter(player,"#818cf8",true,now);
  particles.forEach(a=>{ctx.globalAlpha=clamp(a.life/.35,0,1);ctx.fillStyle=a.color;ctx.fillRect(a.x-camera,a.y,4,4);});ctx.globalAlpha=1;
  ctx.fillStyle="#cbd5e1";ctx.font="13px Arial";ctx.fillText(matchMode==="bots"?"TRAINING ARENA":"ONLINE ARENA",18,25);
}
function updatePlayersList(){const el=$("combatPlayerList");if(!el)return;const entries=matchMode==="bots"?bots.map(b=>({name:b.name,hp:b.hp,kind:"BOT"})):Object.values(remotePlayers).map(r=>({name:r.name||"Player",hp:r.hp??100,kind:r.uid===user?.uid?"YOU":"ONLINE"}));if(matchMode==="online"&&!entries.length){el.innerHTML='<div class="game-side-note">Waiting for other players to join…</div>';return;}el.innerHTML=entries.map(p=>`<div class="combat-player"><span>${escapeHtml(p.name)}</span><small>${p.kind} · ${Math.max(0,Math.ceil(p.hp))} HP</small></div>`).join("");}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function publishOwn(){if(!myRef||!user||matchMode!=="online"||publishBusy)return;publishBusy=true;try{await set(myRef,{uid:user.uid,name:(user.displayName||user.email?.split("@")[0]||"Player").slice(0,20),x:Math.round(player.x),y:Math.round(player.y),w:player.w,h:player.h,hp:Math.round(player.hp),face:player.face,attackId:attackCounter,attackUntil:player.attackUntil,attackAt:player.attackAt||0,updatedAt:Date.now()});}catch(e){setConnection("Online sync error · check database rules");console.warn("Arena sync failed",e);}finally{publishBusy=false;}}
function startOnline(){if(playersUnsub)playersUnsub();myRef=ref(db,`game/arena/players/${user.uid}`);onDisconnect(myRef).remove().catch(e=>console.warn("onDisconnect setup:",e));playersUnsub=onValue(arenaRef,snap=>{const data=snap.val()||{};const now=Date.now();remotePlayers={};for(const [uid,v] of Object.entries(data)){if(!v||now-(v.updatedAt||0)>12000)continue;remotePlayers[uid]={...v,uid,attackUntil:(Date.now()-(v.attackAt||0)<220?performance.now()/1000+.12:0)};if(uid!==user.uid&&seenAttacks[uid]!==v.attackId){if(seenAttacks[uid]!==undefined&&Date.now()-(v.attackAt||0)<420){const dx=player.x-v.x;const inFront=(v.face>0?dx>0&&dx<82:dx<0&&dx>-82);if(inFront&&Math.abs(player.y-v.y)<55)hurt(player,12,{x:v.x});}seenAttacks[uid]=v.attackId;}}updatePlayersList();if(matchMode==="online")setConnection(`${Object.keys(remotePlayers).length} player(s) connected`);},e=>{setConnection("Online unavailable · check Firebase rules");console.error(e);});}
function frame(ts){if(!running)return;const dt=Math.min(.033,(ts-(last||ts))/1000);last=ts;if(!paused&&matchStarted){const now=ts/1000;playerInput(dt,now);physics(player,dt);doCombat(now);for(const b of bots){if(matchMode==="bots"&&b.hp>0)physics(b,dt);}for(const a of particles){a.x+=a.vx*dt;a.y+=a.vy*dt;a.vy+=400*dt;a.life-=dt;}particles=particles.filter(a=>a.life>0);updateCrystals(dt,now);camera=clamp(player.x-W*.42,0,WORLD_W-W);if(matchMode==="online"&&ts-lastPublish>110){lastPublish=ts;publishOwn();}updateHud();}draw();raf=requestAnimationFrame(frame);}
function openGame(){if(!user){setStatus("Sign in before opening the arena");return;}if(running)return;running=true;$("gameModal").style.display="flex";startMatch();if(matchMode==="online")startOnline();last=0;raf=requestAnimationFrame(frame);}
async function exitGame(){running=false;matchStarted=false;cancelAnimationFrame(raf);keys.clear();if(playersUnsub)playersUnsub();playersUnsub=null;if(myRef){try{await remove(myRef);}catch(e){console.warn(e);}myRef=null;}remotePlayers={};$("gameModal").style.display="none";}
function restart(){if(!running){openGame();return;}startMatch();if(matchMode==="online")startOnline();}
function modeChanged(){const online=$("combatMode").value==="online";$("combatExplanation").textContent=online?"Online mode shows other signed-in Whisper players. Everyone must use the same updated version and have Realtime Database access.":"Train against three computer-controlled bots. This mode does not need an internet match.";}
window.openGame=openGame;window.exitGame=exitGame;
$("combatMode").addEventListener("change",modeChanged);
$("combatStart").addEventListener("click",restart);
$("combatPause").addEventListener("click",()=>{paused=!paused;$("combatPause").textContent=paused?"Resume":"Pause";setStatus(paused?"Paused":"Match running");});
window.addEventListener("keydown",e=>{if(!running)return;if(["ArrowLeft","ArrowRight","ArrowUp","Space"].includes(e.code))e.preventDefault();keys.add(e.code);});
window.addEventListener("keyup",e=>keys.delete(e.code));window.addEventListener("blur",()=>keys.clear());
document.querySelectorAll("[data-combat-key]").forEach(btn=>{const key=btn.dataset.combatKey;btn.addEventListener("pointerdown",e=>{e.preventDefault();keys.add(key);});for(const ev of ["pointerup","pointerleave","pointercancel"])btn.addEventListener(ev,()=>keys.delete(key));});
onAuthStateChanged(auth,async u=>{user=u;if(!u){if(running)await exitGame();setConnection("Sign in required");}else if(running&&matchMode==="online"){startOnline();}});
modeChanged();
