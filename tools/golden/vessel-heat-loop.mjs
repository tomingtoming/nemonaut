// The documented case of the vessel heat loop, at the level of its step function: a command pod in the
// sun whose reaction wheels stay saturated on all three axes (12.1 EC/s, 10.3 kW), bare, with one
// radiator panel and with the large radiator, for 72 h in one-minute steps from 290 K. A flight cannot
// hold this load (SAS damping cancels the command within a second, and without SAS the pod's battery
// would last 83 s), so the golden v3 flights do not reach it; this record pins the electrical term and
// where the loop settles. tests/golden-replay.test.mjs compares it with tests/golden/vessel-heat-loop.json.
//   node tools/golden/vessel-heat-loop.mjs --record   (after `npm run build`; refuses to overwrite)
import {readFile,writeFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {pathToFileURL} from 'node:url';
import {PARTS} from '../../dist/catalog.js';
import {VESSEL_HEAT,vesselHeatStep} from '../../dist/vessel-heat.js';
import {loadPhysics} from '../../dist/physics.js';
import {tolerances} from './compare.mjs';
await loadPhysics();
export const HEAT_LOOP_HOURS=[1,2,3,6,12,24,36,48,60,72];
export function heatLoopCases(){
 const consumption=PARTS.capsule.reactionTorque/1000*Math.sqrt(3);
 const input={thrust:new Map(),consumption,eclipse:false,density:0,airTemperature:3};
 return [['capsule',[]],['capsule-radiator',['radiator']],['capsule-radiator-large',['radiatorLarge']]].map(([name,extra])=>{
  const parts=['capsule',...extra].map((type,i)=>({id:'p'+i,type})),samples=[];
  let reading={temperature:VESSEL_HEAT.initial};
  for(let minute=1;minute<=72*60;minute++){
   reading=vesselHeatStep(parts,reading.temperature,60,input);
   if(HEAT_LOOP_HOURS.includes(minute/60))samples.push({hours:minute/60,heat:{temperature:reading.temperature,engines:reading.engines,sunlight:reading.sunlight,electrical:reading.electrical,hull:reading.hull,radiators:reading.radiators,state:reading.state}});
  }
  return {name,parts:parts.map(p=>p.type),consumption,stepSeconds:60,samples};
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(!process.argv.includes('--record'))throw Error('Usage: node tools/golden/vessel-heat-loop.mjs --record');
 const root=new URL('../../',import.meta.url),git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
 if(git('status','--porcelain','--','src','engine','tools/golden'))throw Error('Commit src/, engine/ and tools/golden/ before recording a baseline');
 const engineWasmSHA256=createHash('sha256').update(await readFile(new URL('src/engine/orbital_engine.wasm',root))).digest('hex');
 const record={provenance:{revision:git('rev-parse','HEAD'),node:process.version,platform:process.platform,arch:process.arch,physics:'rust-wasm',engineWasmSHA256,recordedAt:new Date().toISOString()},tolerances,cases:heatLoopCases()};
 await writeFile(new URL('tests/golden/vessel-heat-loop.json',root),JSON.stringify(record,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({recorded:record.cases.length}));
}
