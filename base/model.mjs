// The older way to ask ChatGPT, used by the bottom layer.
import { performance } from 'node:perf_hooks';
import { createChatGPT } from './chatgpt-sign-in.mjs';
import { openBrowser, credentialEncryption } from './windows.mjs';
import { join } from 'node:path';
import { Fault, SUBSTANTIVE_MODEL, demand } from './contracts.mjs';

export const RESPONSE_SCHEMA={type:'json_schema',name:'guide_action_ids',strict:true,schema:{
  type:'object',required:['actions'],additionalProperties:false,properties:{
    actions:{type:'array',items:{type:'object',required:['id'],additionalProperties:false,properties:{id:{type:'string'}}}},
  },
}};
export function officialBackend(credentials=join(process.env.LOCALAPPDATA,'Game Guide Creator','chatgpt')) {
  const client=createChatGPT({appName:'GuideThreader',appId:'game-guide-creator',redirectPort:0,sendHostId:true,
    storageDir:credentials,credentialEncryption,openBrowser});
  return {
    kind:'official',
    session:()=>client.getSession(),
    signin:()=>client.signIn(),
    models:()=>client.listModels({includeMetadata:true}),
    includedProof:async()=>null,
    async infer({input,instructions,signal}){
      let request=null, response=null, model=null, effort=null, measured=null;
      const result=await client.streamResponse({model:SUBSTANTIVE_MODEL,reasoningEffort:'high',input,instructions,jsonSchema:RESPONSE_SCHEMA,signal,
        onRequest:async body=>{request=body;},onCompleted:({response:done})=>{
          response=done;model=done?.model;effort=done?.reasoning?.effort;measured=done?.usage;
        }});
      return {request,response,model,effort,usage:measured,text:result.text};
    },
  };
}
export class ModelGate {
  constructor(db,adapter) {this.db=db; this.adapter=adapter;}
  async verify(profile) {
    demand(!this.db.setting('subscription.stop'),'quota_stop','Subscription calls are stopped after quota.',429);
    const session=await this.adapter.session();
    demand(session?.status==='connected'&&session.sharing&&session.profileId,'sign_in_required','Authorize the official connection first.',409);
    const proof=await this.adapter.includedProof(session);
    demand(proof?.provider===session.profileId&&proof.includedOnly===true&&proof.expires>Date.now(),
      'included_only_unverified','The official connection does not expose verifiable included-only eligibility. Deterministic guidance remains available.',409);
    this.db.run('INSERT INTO allowances VALUES(?,?,?,1) ON CONFLICT(profile) DO UPDATE SET provider=excluded.provider,expires=excluded.expires,active=1',profile,proof.provider,proof.expires);
    const models=await this.adapter.models();
    demand(models.some(m=>m.slug===SUBSTANTIVE_MODEL),'model_unavailable','GPT-6.2 Sol is not listed for the authorized account.',409);
  }
  async send(profile,payload,activate,signal) {
    const start=performance.now();
    try{
      await this.verify(profile);
      signal?.throwIfAborted();
      activate();
      const result=await this.adapter.infer({...payload,signal});
      demand(result?.model===SUBSTANTIVE_MODEL&&result?.effort==='high','model_mismatch','Returned model or effort differs from the GPT-6.2 Sol High selection.',502);
      demand(typeof result.text==='string'&&result.text.trim(),'empty_response','The model did not complete its structured result.',502);
      return {...result,ms:performance.now()-start,transport:this.adapter.kind};
    }catch(error){
      if(error.status===429||error.code==='subscription_sharing_usage_limit_exceeded'){
        this.db.set('subscription.stop',{at:Date.now(),reason:'quota'}); throw new Fault('quota_stop','ChatGPT allowance exhausted. Model work has stopped.',429);
      }
      if(error instanceof Fault||error.name==='AbortError')throw error;
      throw new Fault('model_failed','The official response was incomplete or unavailable.',502);
    }
  }
}
