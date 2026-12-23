import type {Request,Response} from 'express'
import {createHash} from 'node:crypto'
import {prisma} from './database'
import {NativeAssignmentService} from '../workspace/native-assignment'

const root='https://fhoxaogfjszftoqtnbav.supabase.co/rest/v1/rpc/'
const actions=['review','approved','changes']
const field=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(value)
export async function companyDesk(req:Request,res:Response){
 res.setHeader('Cache-Control','private, no-store')
 const {ticket,payload}=req.body||{}
 const key=process.env.ANKA_PEOPLE_KEY,apikey=process.env.ANKA_PUBLISHABLE_KEY
 if(process.env.RAILWAY_ENVIRONMENT_NAME!=='production'||!apikey||!key||!/^[a-f0-9]{64}$/.test(key)||
  !req.is('application/json')||typeof ticket!=='string'||!/^[-a-f0-9]{36}$/.test(ticket)||
  typeof payload!=='string'||Buffer.byteLength(payload)>16000)return res.sendStatus(403)
 const exchange=async (name:string,body:object)=>{
   const response=await fetch(root+name,{method:'POST',redirect:'error',signal:AbortSignal.timeout(9000),
    headers:{apikey,'x-anka-people':key,'content-type':'application/json'},body:JSON.stringify(body)})
   if(!response.ok)throw Error('Authorization or receipt unavailable')
   return await response.json() as {remote:string,deal?:string,brief?:string,receipt?:string}
 }
 try{
   const input=JSON.parse(payload)
   const grant=await exchange('company_exchange',{p_source:'diversify',p_ticket:ticket,p_hash:createHash('sha256').update(payload).digest('hex')})
   const userId=grant.remote
   if(!field(userId))return res.sendStatus(403)
   const user=await prisma.user.findFirst({where:{id:userId,status:'active'},select:{id:true}})
   if(!user)return res.sendStatus(403)
   if(input.op==='overview'){
    const projects=await prisma.project.findMany({where:{OR:[{userId},{members:{some:{userId}}}]},
      select:{id:true,name:true,status:true,userId:true},orderBy:{name:'asc'}})
    return res.json({projects:projects.map(({userId:owner,...project})=>({...project,owned:owner===userId}))})
   }
   const projectId=input.project
   if(!field(projectId))return res.sendStatus(400)
   const found=await prisma.project.findFirst({where:{id:projectId,OR:[{userId},{members:{some:{userId}}}]},select:{userId:true,status:true}})
   if(!found)return res.sendStatus(403)
   const owner=found.userId===userId
   const service=new NativeAssignmentService(prisma)
   if(input.op==='project'){
     const tasks=await prisma.projectTask.findMany({where:{projectId},select:{id:true,title:true,status:true,dueDate:true},orderBy:{updatedAt:'desc'},take:100})
     if(!owner)return res.json({tasks,assignments:[]})
     const head=await prisma.workspaceHead.findUnique({where:{projectId},select:{stateVersion:true}})
     const rows=head?await service.list(projectId,userId):[]
     return res.json({tasks,version:head?.stateVersion,assignments:rows.map(row=>({
       id:row.id,state:row.state,current:row.authorityCurrent,next:row.nextDecision,
       main:row.context.packet.documents.main.id,architecture:row.context.packet.documents.architecture.id,
       criteria:row.criteria.map(c=>({id:c.criterionId,status:c.status})),
       actions:row.actions.filter(a=>actions.includes(a))
     }))})
   }
   if(!owner)return res.sendStatus(403)
   if(input.op==='decide'&&field(input.assignment)&&actions.includes(input.state)){
     const row=await service.decide(projectId,userId,input.assignment,{
      state:input.state,note:input.note,idempotencyKey:input.commandKey,expectedStateVersion:input.version,release:[]})
     return res.json({state:row.state})
   }
   if(input.op==='accept'&&grant.deal===input.deal&&field(grant.deal)&&grant.brief&&grant.receipt){
     const id='anka-'+grant.deal
     const task=await prisma.$transaction(async tx=>{
       if(!await tx.project.findFirst({where:{id:projectId,userId,status:'active',user:{status:'active'}},select:{id:true}}))throw Error()
       const task=await tx.projectTask.upsert({where:{id},create:{id,projectId,title:'Sales kickoff · confirm engineering scope and milestones',
        description:grant.brief,phase:'development',priority:'high'},update:{},select:{id:true,projectId:true}})
       if(task.projectId!==projectId)throw Error()
       return task
     },{isolationLevel:'Serializable'})
     await exchange('company_receipt',{p_receipt:grant.receipt,p_task:task.id,p_project:task.projectId})
     return res.json({task:task.id})
   }
   return res.sendStatus(400)
 }catch{return res.status(409).json({message:'Refresh and verify the current revision or receipt before retrying.'})}
}
