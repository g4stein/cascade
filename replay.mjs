import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {run,check} from './engine.mjs'
const {input,all,version}=JSON.parse(readFileSync(process.argv[2],'utf8'))
assert.equal(version,1)
assert.deepEqual(all.map(a=>a.policy),['fresh','wait','stable'])
for(const candidate of all){
 const events=run(input.delay,candidate.policy,input.drop)
 assert.deepEqual(candidate.events,events)
 assert.deepEqual(candidate.result,check(events))
 console.log(candidate.policy,'reproduced',check(events))
}
