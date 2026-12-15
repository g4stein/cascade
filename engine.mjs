// Virtual milliseconds. Replies win ties against timeouts.
export function run(delay=1500,policy='fresh',drop=false){
 if(!Number.isInteger(delay)||delay<100||delay>3000||!['fresh','stable','wait'].includes(policy)||typeof drop!=='boolean') throw Error('Invalid scenario')
 const queue=[],events=[],ledger=new Map()
 let seq=0,done=false
 function at(t,p,f){queue.push({t,p,f,n:seq++})}
 function emit(t,type,attempt,charge=null){
  events.push({t,type,attempt,charge,order:'O42',seat:'B12'})
 }
 function request(t,i){
  emit(t,'Request sent',i)
  const key=policy==='stable'?'O42':'O42-'+i
  at(t+100,0,()=>{
   const exists=ledger.has(key)
   if(!exists) ledger.set(key,'C'+(ledger.size+1))
   const id=ledger.get(key)
   emit(t+100,exists?'Charge reused':'Charge committed',i,id)
   if(drop&&i===1){emit(t+100,'Reply lost',i,id);return}
   const reply=i===1?delay:t+200
   at(reply,1,()=>{
    emit(reply,done?'Late reply':'Receipt received',i,id)
    done=true
   })
  })
 }
 request(0,1)
 const deadline=policy==='wait'?2000:1000
 at(deadline,2,()=>{if(!done){emit(deadline,'Timeout',1);request(deadline,2)}})
 while(queue.length){queue.sort((a,b)=>a.t-b.t||a.p-b.p||a.n-b.n);queue.shift().f()}
 return events
}
export function check(events){
 const charges=events.filter(e=>e.type==='Charge committed')
 const receipt=events.find(e=>e.type==='Receipt received')
 const violations=[]
 if(charges.length!==1) violations.push('Expected one charge, observed '+charges.length)
 if(!receipt||receipt.t>2500||!charges.some(e=>e.charge===receipt.charge&&e.order===receipt.order&&e.seat===receipt.seat&&e.t<=receipt.t)) violations.push('No matching receipt by 2500 ms')
 return {charges:charges.length,confirmedAt:receipt?.t??null,violations,pass:!violations.length}
}
