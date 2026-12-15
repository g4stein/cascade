import {test} from 'node:test'
import assert from 'node:assert/strict'
import {run,check} from './engine.mjs'
test('reply wins tie; dispatched retries cannot be recalled',()=>{
 for(const d of [999,1000,1001]) assert.equal(check(run(d)).charges,d<=1000?1:2)
})
test('lost reply triggers one retry',()=>{
 for(const p of ['fresh','wait','stable']) assert.equal(check(run(1500,p,true)).pass,p==='stable')
})
test('longer timeout only moves the boundary',()=>{
 assert.ok(check(run(2000,'wait')).pass);assert.ok(!check(run(2001,'wait')).pass)
})
test('entire slider domain under stable keys',()=>{
 for(let i=100;i<=3000;i++) assert.ok(check(run(i,'stable')).pass)
})
test('repeatable ledger',()=>{for(let i=0;i<10;i++)assert.deepEqual(run(),run())})
test('missing or forged receipt fails',()=>{
 assert.equal(check([]).pass,false)
 const e=run(500);e.at(-1).charge='other';assert.equal(check(e).pass,false)
})
test('reject invalid inputs',()=>{assert.throws(()=>run(-1));assert.throws(()=>run(500,'unknown'))})
