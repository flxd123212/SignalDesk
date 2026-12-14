// Optional cross-check of Arduino CLI output against the browser reference in hmi.spec.ts.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { captureReader } from '../shared/hmi-capture.mjs';
import { panelFor } from '../shared/display-scene.mjs';

const requireSim=createRequire(new URL('../artifacts/hmi/sim/package.json',import.meta.url));
const {CPU,avrInstruction,AVRTimer,timer0Config,AVRUSART,usart0Config,AVRTWI,twiConfig,AVRSPI,spiConfig}=requireSim('avr8js');
const name=process.argv[2]||'oled96', panel=panelFor(name), mega=name==='tft154';
const changed=process.argv.includes('--change');
const expected=readFileSync('artifacts/hmi/'+name+(changed?'-87':'')+'.pixels');
const flash=new Uint8Array(mega?262144:32768);
let base=0;
for(const line of readFileSync('artifacts/hmi/build-'+name+'/'+name+'.ino.hex','utf8').trim().split(/\r?\n/)){
  const bytes=Buffer.from(line.slice(1),'hex');
  if(bytes[3]===0) flash.set(bytes.subarray(4,4+bytes[0]),base+bytes.readUInt16BE(1));
  if(bytes[3]===4) base=bytes.readUInt16BE(4)*65536;
}
const cpu=new CPU(new Uint16Array(flash.buffer),mega?8192+256:2048);
new AVRTimer(cpu,mega?{...timer0Config,compAInterrupt:42,compBInterrupt:44,ovfInterrupt:46}:timer0Config);
const uart=new AVRUSART(cpu,mega?{...usart0Config,rxCompleteInterrupt:50,dataRegisterEmptyInterrupt:52,txCompleteInterrupt:54}:usart0Config,16000000);
if(mega) new AVRSPI(cpu,spiConfig,16000000);
else {
  const twi=new AVRTWI(cpu,twiConfig,16000000);
  twi.eventHandler={start:()=>twi.completeStart(),stop:()=>twi.completeStop(),connectToSlave:()=>twi.completeConnect(true),
    writeByte:()=>twi.completeWrite(true),readByte:()=>twi.completeRead(0)};
}
let response=[],lowest=cpu.SP;
uart.onByteTransmit=b=>response.push(b);
let pos=0,sendAt=mega?55000000:12000000;
const cmd=Buffer.from((changed?'@1=87\n':'')+'@SHOT\n');
for(let i=0;cpu.cycles<(mega?350000000:45000000);i++){
  avrInstruction(cpu);cpu.tick();
  if(cpu.SP<lowest) lowest=cpu.SP;
  if(pos<cmd.length && cpu.cycles>=sendAt) {
    if(uart.writeByte(cmd[pos])) pos++;
    sendAt=cpu.cycles+4000;
  }
  if(response.length>expected.length && response.at(-1)===10 && response.length>=expected.length+25) break;
}
const got=Buffer.from(response);
console.log({name,pc:cpu.pc*2,cycles:cpu.cycles,lowestSP:lowest,bytes:got.length,header:got.subarray(0,22).toString('ascii')});
const result=captureReader(panel)(got);
assert.ok(result?.rgba,'missing verified frame');
const start=got.indexOf(10)+1;
let mismatches=0;
for(let i=0;i<expected.length;i++) if(expected[i]!==got[start+i]) mismatches++;
assert.equal(mismatches,0);
console.log('Verified '+expected.length+' framebuffer bytes');
