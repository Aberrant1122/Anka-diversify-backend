import {assignmentAccess,assignmentMcp,scopedView} from '../assignment-reader';
import jwt from 'jsonwebtoken';
import {JWT_SECRET} from '../../config/env';
import express from 'express';
import type {AddressInfo} from 'node:net';

function sample(){
 const user={id:'owner',status:'active',password:'synthetic'};
 const record:any={id:'ticket',authorityCurrent:true,state:'active',session:'privateSession',history:[],
  context:{providerDispatchAuthorized:false,authorizedBy:'privateOwner',authorizationNote:'privateNote',
   packet:{projectId:'project',packetHash:'digest',documents:{main:{id:'one'}},context:{purpose:'Test a workflow'},
    requirements:[{id:'R1',description:'Test selected scope'}],
    repositoryBinding:{status:'BOUND',repositories:[{id:'selected',baseline:'abcd'},{id:'outside',baseline:'second'}]}},
   files:[{repositoryId:'selected',path:'test.md',action:'modify'}]},
  criteria:[{criterionId:'first',status:'MISSING',results:[]}],
  evidence:[{receipt:{criterionId:'first',repositoryId:'selected',status:'FAILED',check:{stdout:'private log'}}}],
  independentVerification:'NOT_PERFORMED',nextDecision:'Inspect receipts'};
 const db:any={user:{findUnique:jest.fn(async()=>user)}};
 const recovery=jest.fn(async(...args:unknown[])=>record);
 return {record,user,access:assignmentAccess(db,{recovery}),recovery};
}
test('the reader strips logs, session, authorization and other repositories and rejects sensitive and stale work',()=>{
 const {record}=sample();
 expect(JSON.stringify(scopedView(record,'project'))).not.toMatch(/private|outside/);
 expect(()=>scopedView(record,'different')).toThrow('REFRESH');
 record.context.packet.context.purpose='api_key=example';
 expect(()=>scopedView(record,'project')).toThrow('SENSITIVE');
 record.authorityCurrent=false;
 expect(()=>scopedView(record,'project')).toThrow('REFRESH');
});
test('a grant cannot sign in, change projects, survive transfer, or outlive ten minutes',async()=>{
 const {record,user,access,recovery}=sample();
 const {binding}=await access.read('project','owner','ticket');
 await expect(access.issue('project','owner','ticket','old')).rejects.toThrow('REFRESH');
 const {token}=await access.issue('project','owner','ticket',binding);
 expect(()=>jwt.verify(token,JWT_SECRET)).toThrow();
 await expect(access.resolve(jwt.sign({userId:'owner'},JWT_SECRET))).rejects.toThrow();
 expect((await access.resolve(token)).project).toBe('project');
 expect(recovery).toHaveBeenLastCalledWith('project','owner','ticket');
 record.session='new';await expect(access.resolve(token)).rejects.toThrow();
 record.session='privateSession';user.status='inactive';await expect(access.resolve(token)).rejects.toThrow();
 user.status='active';user.password='changed';await expect(access.resolve(token)).rejects.toThrow();
 user.password='synthetic';jest.useFakeTimers();
 try{jest.advanceTimersByTime(601000);await expect(access.resolve(token)).rejects.toThrow()}finally{jest.useRealTimers()}
});
test('MCP only exposes a single read with no record selector',async()=>{
 const old=process.env.ANKA_NATIVE_WORKFLOW_ENABLED;process.env.ANKA_NATIVE_WORKFLOW_ENABLED='true';
 const {access}=sample();
 const {binding}=await access.read('project','owner','ticket');
 const {token}=await access.issue('project','owner','ticket',binding);
 const app=express();app.use(express.json());app.post('/mcp',assignmentMcp(access.resolve));
 const server=app.listen(0,'127.0.0.1');
 try{
  await new Promise(resolve=>server.once('listening',()=>resolve(null)));
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/mcp';
  const call=(method:string,params:object={},auth=token)=>fetch(url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+auth},body:JSON.stringify({id:1,jsonrpc:'2.0',method,params})});
  expect((await call('tools/list',{},'invalid')).status).toBe(401);
  expect((await (await call('initialize')).json() as any).result.capabilities).toEqual({tools:{}});
  expect((await (await call('tools/list')).json() as any).result.tools).toHaveLength(1);
  expect((await (await call('tools/call',{name:'read_assignment',arguments:{id:'other'}})).json() as any).error.code).toBe(-32602);
  expect((await (await call('tools/call',{name:'save'})).json() as any).error.code).toBe(-32602);
  expect((await (await call('tools/call',{name:'read_assignment',arguments:{}})).json() as any).result.content[0].text).toContain('Test selected scope');
 }finally{server.close();if(old===undefined)delete process.env.ANKA_NATIVE_WORKFLOW_ENABLED;else process.env.ANKA_NATIVE_WORKFLOW_ENABLED=old}
});
