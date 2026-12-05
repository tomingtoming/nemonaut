import {readFileSync} from 'node:fs';
import * as T from 'three';
import {Flight} from '../../dist/core.js';
import {PARTS,part,preset} from '../../dist/catalog.js';
import {saveFlight} from '../../dist/flight-save.js';
import {bodyUp} from '../../dist/celestial.js';
import {separationDue} from '../../dist/stage-fuel.js';
import {WorldRuntime} from '../../dist/world-runtime.js';
// Golden v3: recorded on the Rust engine, the game's only physics. The collision cases built here
// enable vessel-vessel collision; a case taken over from a frozen baseline keeps its definition as
// recorded; the heat loop and solid motor cases are built without it.
export function scenarios(){
 const result=[];
 const add=(name,f,ticks,mode,actions=[])=>{result.push({name,dt:1/120,ticks,mode,vesselCollision:true,initial:saveFlight(f),actions,checkpoints:[0,Math.floor(ticks/4),Math.floor(ticks/2),ticks]});f.dispose();};
 // Two orbiters side by side along A's local X; B approaches at `speed` m/s.
 const orbiters=speed=>{const a=new Flight(preset('orbiter'),'orbit'),b=new Flight(preset('orbiter'),'orbit');a.sas=b.sas=false;const axis=new T.Vector3(1,0,0).applyQuaternion(a.q);b.pos.copy(a.pos).addScaledVector(axis,6);b.q.copy(a.q);b.vel.copy(a.vel).addScaledVector(axis,-speed);a.detached.push(b);return a;};
 add('orbit-bump-2ms',orbiters(2),600,'trajectory',[{tick:300,kind:'restore'}]);
 add('orbit-crash-30ms',orbiters(30),240,'impact',[{tick:120,kind:'restore'}]);
 // v1 fuel-tank-impact again, now with fragments colliding with each other.
 const root=part('probe',[0,2,0]),tank=part('tank',[0,0,0],[0,0,0],root.id);tank.fuelLoad=1;
 const f=new Flight([root,tank],'land');f.pos.y+=3;f.vel.addScaledVector(bodyUp(f.pos,0),-20);
 add('fuel-tank-impact-fragments-collide',f,360,'impact',[{tick:240,kind:'restore'}]);
 // v2 capsule-tank-impulse-ranking again, with the same initial state and actions: from about one
 // second in the capsule rests on the ground with SAS on. v2 no longer compares its charge at the
 // last checkpoint (tools/golden/retired.mjs); this case pins the whole run on the current engine.
 const v2=JSON.parse(readFileSync(new URL('../../tests/golden/js-v2.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
 const capsule=v2.cases.find(c=>c.definition.name==='capsule-tank-impulse-ranking');
 if(!capsule)throw Error('js-v2.json has no capsule-tank-impulse-ranking case');
 result.push({...capsule.definition,name:'capsule-tank-rest-after-impact'});
 // v1 wing-overload again, with the same initial state and actions: v1 no longer compares its charge
 // after the start (tools/golden/retired.mjs), since the wing drag polar was corrected.
 const v1=JSON.parse(readFileSync(new URL('../../tests/golden/js-v1.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
 const overload=v1.cases.find(c=>c.definition.name==='wing-overload');
 if(!overload)throw Error('js-v1.json has no wing-overload case');
 result.push({...overload.definition,name:'wing-overload-corrected-polar'});
 // v1 rover-drive-turn-brake-save and fuel-tank-impact again: v1 no longer compares some of their
 // values (tools/golden/retired.mjs), since bodies gained skin friction and base drag.
 for(const name of ['rover-drive-turn-brake-save','fuel-tank-impact']){
  const again=v1.cases.find(c=>c.definition.name===name);
  if(!again)throw Error(`js-v1.json has no ${name} case`);
  // The debris of fuel-tank-impact counts as landed from step 149 to 180 and from 311, the probe
  // from 231. v1's checkpoint at 180 sits on the debris's edge, so this run takes its third sample
  // at 270 instead: 39 steps after the probe lands and 41 before the debris does (and 30 steps after
  // the save/restore at 240).
  const checkpoints=name==='fuel-tank-impact'?[0,90,270,360]:again.definition.checkpoints;
  result.push({...again.definition,name:`${name}-body-friction`,checkpoints});
 }
 // The cases below have one vessel, or vessels that only part: they are built without vessel-vessel
 // collision, and `heat` adds each vessel's heat loop to the samples.
 const define=(name,f,ticks,mode,actions,checkpoints,heat=false)=>{result.push({name,dt:1/120,ticks,mode,...(heat?{heat:true}:{}),initial:saveFlight(f),actions,checkpoints});f.dispose();};
 // Heat loop of a command pod in low orbit: bare, with one radiator panel, with the large radiator.
 // One second with all three reaction wheel axes commanded (the first step draws the full 12.1 EC/s),
 // one second released, then on rails: the first orbit every 120 s, through the planet's shadow, and
 // on to 72 h. In flight the full draw does not last: SAS damping cancels the command once the pod
 // turns at 0.67 rad/s per axis, and the battery would last 83 s anyway. So these runs pin sunlight,
 // eclipse and the hull and radiator terms; the sustained electrical load of the documented case is
 // pinned by tests/golden/vessel-heat-loop.json.
 const HOUR=3600,firstOrbit=16,hours=[1,2,3,6,12,24,36,48,60,72];
 const heatActions=[{tick:0,kind:'input',value:{pitch:1,yaw:1,roll:1}},{tick:120,kind:'input',value:{}},
  ...Array.from({length:firstOrbit},(_,i)=>({tick:240+i,kind:'coast',duration:120})),
  {tick:240+firstOrbit,kind:'coast',duration:HOUR-120*firstOrbit},
  ...Array.from({length:71},(_,i)=>({tick:241+firstOrbit+i,kind:'coast',duration:HOUR}))];
 // Tick 240 + firstOrbit + h is the sample h hours of coasting in.
 const heatCheckpoints=[0,1,120,240,...Array.from({length:firstOrbit},(_,i)=>241+i),...hours.map(h=>240+firstOrbit+h)];
 for(const [name,radiator] of [['heat-loop-capsule',null],['heat-loop-capsule-radiator','radiator'],['heat-loop-capsule-radiator-large','radiatorLarge']]){
  const pod=part('capsule',[0,0,0]),parts=[pod];
  // The panel stands on the pod's side, its mounting edge (-Y) on the skin.
  if(radiator)parts.push(part(radiator,[PARTS.capsule.size[0]/2+PARTS[radiator].size[1]/2-.02,0,0],[0,0,-Math.PI/2],pod.id,0));
  define(name,new Flight(parts,'orbit'),240+firstOrbit+72,'trajectory',heatActions,heatCheckpoints,true);
 }
 // A radiator on a bare tank through an unshielded entry: its skin passes 600 K, the panel breaks off
 // and the loop's radiator term goes with it. (The orbital tug carried it until the drag became
 // Mach-dependent; its larger drag now slows it high enough that the panel peaks at 592 K.)
 {
  const tank=part('tank');
  const f=new Flight([tank,part('radiator',[1.2,0,0],[0,0,0],tank.id,0)],'entry');
  define('radiator-lost-in-entry',f,ENTRY.ticks,'impact',[],ENTRY.checkpoints,true);
 }
 // Two srbMedium on radial decouplers beside a liquid core (the craft of the shot harness), straight up
 // from the pad at full throttle. The boosters are dropped at the first tick the staging rule calls
 // them spent (separationDue), found by flying the same steps here; the samples bracket their burn-out
 // and follow the core for 20 s after the separation.
 {
  const craft=()=>new Flight(JSON.parse(readFileSync(new URL('../shots-craft/srb-pair.json',import.meta.url),'utf8')),'land');
  const start=[{tick:0,kind:'set',value:{throttle:1}},{tick:0,kind:'stage'}];
  const dry=craft(),world=new WorldRuntime(dry),boosters=dry.parts.filter(p=>PARTS[p.type].solidMotor);
  let burnOut=-1,separation=-1;
  try{
   dry.throttle=1;dry.stageNext();world.replace(dry);
   for(let tick=1;tick<=12000&&separation<0;tick++){
    world.step(1/120,{});
    if(burnOut<0&&boosters.every(p=>!(dry.fuel.get(p.id)>0)))burnOut=tick;
    if(separationDue(dry.parts,dry.fuel,dry.stage))separation=tick;
   }
  }finally{dry.dispose();}
  if(burnOut<0||separation<burnOut)throw Error('The boosters of srb-pair did not burn out and come due for separation');
  // With the heat loop in the samples: the engines' waste heat is its largest source here.
  define('srb-pair-ascent',craft(),separation+2400,'trajectory',[...start,{tick:separation,kind:'stage'}],
   [...new Set([0,120,1200,2400,burnOut-1,burnOut,separation,separation+1,separation+120,separation+600,separation+1200,separation+2400])],true);
 }
 // srbLarge under a probe core: lift-off, full pitch command from 2 s to 4 s, then SAS holds. The
 // probe's wheels give 1.2 kN·m; the turn is the nozzle's 6° gimbal.
 {
  const probe=part('probe',[0,0,0]),booster=part('srbLarge',[0,-(PARTS.probe.size[1]+PARTS.srbLarge.size[1])/2,0],[0,0,0],probe.id,0);
  define('srb-large-gimbal-turn',new Flight([probe,booster],'land'),960,'trajectory',
   [{tick:0,kind:'stage'},{tick:240,kind:'input',value:{pitch:1}},{tick:480,kind:'input',value:{}}],[0,120,240,300,360,480,600,960]);
 }
 return result;
}
// Ticks of radiator-lost-in-entry: the panel fails at about 75.3 s, between the checkpoints at 75 s
// and 75.5 s.
const ENTRY={ticks:12000,checkpoints:[0,6000,9000,9060,12000]};
