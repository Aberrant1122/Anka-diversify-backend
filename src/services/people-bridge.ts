import type {Request, Response} from 'express'
import {prisma} from './database'

type Binding = {id:string, work:string, project:string, status:string}
type Receipt = {ids:string[],tasks:string[],rows:Binding[]}
const endpoint='https://fhoxaogfjszftoqtnbav.supabase.co/rest/v1/rpc/anka_people_exchange'
let bindings:Binding[]=[]
let asOf=0
let busy=false

function configured(){
  return process.env.RAILWAY_ENVIRONMENT_NAME==='production'&&process.env.ANKA_PEOPLE_KEY?.length===64&&!!process.env.ANKA_PUBLISHABLE_KEY
}
async function request(p_data:object,observed=new Date()){
  if(!configured())throw Error()
  const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{apikey:process.env.ANKA_PUBLISHABLE_KEY!,'content-type':'application/json','x-anka-people':process.env.ANKA_PEOPLE_KEY!},
    body:JSON.stringify({p_source:'diversify',p_observed:observed.toISOString(),p_data})})
  if(!response.ok)throw Error()
  return await response.json() as Receipt
}
// A one-use code from the OS owner plus a separate local admin action is required.
export async function linkReference(req:Request,res:Response){
  if(req.user?.role!=='admin')return res.sendStatus(403)
  if(!configured())return res.sendStatus(503)
  const {kind,id,code}=req.body??{}
  if(!['account','task'].includes(kind)||typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(id)||
     typeof code!=='string'||!(/^[a-f0-9-]{36}$/).test(code))return res.sendStatus(400)
  try{
    const found=kind==='account'?await prisma.user.findFirst({where:{id,status:'active'},select:{id:true}}):
      await prisma.projectTask.findUnique({where:{id},select:{id:true}})
    if(!found)return res.sendStatus(409)
    await request({code,kind,id})
    void pushPeople()
    return res.json({linked:true})
  }catch{return res.sendStatus(409)}
}
export async function pushPeople() {
  if(busy||!configured())return
  busy=true
  try {
    const scope=await request({})
    if(!Array.isArray(scope.ids)||!Array.isArray(scope.tasks))throw Error()
    const observed=new Date()
    const [people,tasks]=await prisma.$transaction([
      prisma.user.findMany({where:{id:{in:scope.ids}},select:{id:true,status:true}}),
      prisma.projectTask.findMany({where:{id:{in:scope.tasks}},select:{id:true,projectId:true,status:true}})
    ],{isolationLevel:'RepeatableRead'})
    const data=await request({people,tasks:tasks.map(t=>({id:t.id,project:t.projectId,status:t.status.slice(0,60)}))},observed)
    if(!Array.isArray(data.rows))throw Error()
    bindings=data.rows
    asOf=observed.getTime()
  }catch{console.warn('Anka People sync unavailable. Will retry.')}
  finally{busy=false}
}
export function startPeople(){
  if(!configured())return
  void pushPeople()
  setInterval(pushPeople,300000).unref()
}
export async function workReferences(req:Request,res:Response){
  res.setHeader('Cache-Control','private, no-store')
  const userId=req.user?.userId
  if(!userId)return res.sendStatus(401)
  if(!asOf||Date.now()-asOf>1200000)return res.status(503).json({available:false})
  try {
    const current=bindings
    const visible=await prisma.projectTask.findMany({where:{
      id:{in:current.map(t=>t.id)},project:{OR:[{userId},{members:{some:{userId}}}]}
    },select:{id:true,projectId:true,title:true,status:true}})
    const rows=visible.flatMap(t=>{
      const link=current.find(b=>b.id===t.id&&b.project===t.projectId)
      return link?[{...t,work:link.work,delivery:link.status}]:[]
    })
    return res.json({asOf,rows})
  }catch{return res.sendStatus(503)}
}
