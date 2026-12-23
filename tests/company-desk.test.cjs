const test=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {stripTypeScriptTypes}=require('node:module')
// Exercise the actual handler with in-memory data. No Railway or customer calls.
const source=stripTypeScriptTypes(readFileSync(__dirname+'/../src/services/companyDesk.ts','utf8'))
 .replace(/^import .*$/gm,'').replace('export async function','async function')
function setup(owner=true){
 let count=0,fail=true
 const prisma={user:{findFirst:async()=>({id:'me'})},project:{findFirst:async()=>({userId:owner?'me':'other',status:'active'})},
  projectTask:{findMany:async()=>[],upsert:async q=>{assert.equal(q.where.id,'anka-won');count=1;return q.create}},
  $transaction:async callback=>callback(prisma)}
 const env={RAILWAY_ENVIRONMENT_NAME:'production',ANKA_PUBLISHABLE_KEY:'demo',ANKA_PEOPLE_KEY:'e'.repeat(64)}
 const send=async url=>{
  if(url.endsWith('receipt')&&fail){fail=false;return {ok:false}}
  return {ok:true,json:async()=>({remote:'me',deal:'won',receipt:'issued',brief:'example'})}
 }
 class Assignments{async decide(p,u,id,data){if(data.expectedStateVersion!==7)throw Error();return data}}
 const handler=Function('prisma','NativeAssignmentService','fetch','process','createHash',source+';return companyDesk')(prisma,Assignments,send,{env},require('node:crypto').createHash)
 return async input=>{
  const res={code:200,setHeader(){},status(n){this.code=n;return this},sendStatus(n){this.code=n},json(data){this.data=data}}
  await handler({is:()=>true,body:{ticket:'a'.repeat(36),payload:JSON.stringify({project:'demo',...input})}},res)
  return {code:res.code,data:res.data,count}
 }
}
test('unauthorized project actions, stale review and publish denied',async()=>{
 const member=setup(false),owner=setup()
 assert.equal((await member({op:'accept',deal:'won'})).code,403)
 assert.equal((await owner({op:'accept',deal:'other'})).code,400)
 assert.equal((await owner({op:'decide',assignment:'a',state:'deployed'})).code,400)
 assert.equal((await owner({op:'decide',assignment:'a',state:'approved',version:6})).code,409)
 assert.equal((await owner({op:'decide',assignment:'a',state:'changes',version:7})).code,200)
})
test('lost receipt retries with the same task ID',async()=>{
 const owner=setup(),input={op:'accept',deal:'won'}
 assert.equal((await owner(input)).code,409)
 const r=await owner(input);assert.equal(r.data.task,'anka-won');assert.equal(r.count,1)
})