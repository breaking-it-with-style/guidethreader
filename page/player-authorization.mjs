// The same for each player: their own sign-in, their own limit, their own yes.
import { randomUUID } from 'node:crypto';
import { demand, Fault, hash } from '../base/contracts.mjs';
import { APP_ID, classifyProvider, OwnerAuthorization } from './authorization.mjs';

const settings={cap:90,creditsDisabled:true};
export const viewSettings=saved=>saved?{cap:saved.cap,creditsDisabled:saved.creditsDisabled,
  approvedAt:saved.approvedAt,basis:'player_attested'}:null;
const reconnectCodes=new Set(['sign_in_required','reauth_required','invalid_grant','invalid_refresh_token',
  'refresh_token_expired','refresh_token_invalidated','refresh_token_reused','token_expired']);
const ineligibleCodes=new Set(['subscription_sharing_user_not_eligible','subscription_sharing_v2_user_not_eligible',
  'subscription_sharing_invalid_user','subscription_sharing_v2_invalid_user']);
const permissionCodes=new Set(['sharing_not_enabled','chatpass_v2_scope_not_authorized','chatpass_v2_invalid_authorization_context']);
export const AUTH_STRIKES=3;

export class PlayerAuthorization extends OwnerAuthorization {
  constructor(db,adapter,actor,now,legacy) {
    super(db,adapter,now,{legacy:false});
    this.actor=actor;
    this.legacy=legacy;
    this.key='phase4b.player.'+actor.id;
  }

  state(){return this.db.setting(this.key,{});}
  save(state){this.db.set(this.key,state);}
  binding(session){return hash([APP_ID,this.actor.id,session.profileId]);}
  quotaStopped(){return Boolean(this.state().quotaStop||this.actor.admin&&this.db.setting('subscription.stop'));}

  approvedSettings(session,binding,state=this.state()){
    if(state.settings?.binding===binding)return state.settings;
    const old=this.actor.admin&&this.db.setting('phase4b.authorization');
    if(old?.basis==='owner_verified_official_ui'&&old.profile===this.actor.id&&old.binding===this.legacy.binding(session)&&old.cap===90){
      const saved={...settings,binding,approvedAt:old.at,source:'saved_owner_configuration'};
      this.save({...state,settings:saved});
      return saved;
    }
    return null;
  }

  async inspect(){
    if(this.changing)return {state:'connection_busy'};
    if(this.quotaStopped())return {state:'quota_stop'};
    let session;
    try{session=await this.adapter.session();}
    catch{return {state:'connection_uncertain'};}
    if(session?.status==='connecting')return {state:'connection_busy'};
    if(/^storage_/.test(session?.error?.code??''))return {state:'connection_uncertain',issue:'storage'};
    const local=this.state();
    if(local.blocker==='provider_ineligible')return {state:'provider_ineligible'};
    if(local.blocker==='permission_required')return {state:'permission_required'};
    if(local.blocker==='reconnect'||['disconnected','reauth_required'].includes(session?.status)||reconnectCodes.has(session?.error?.code))
      return {state:'connect_required',issue:local.blocker==='reconnect'||session?.status==='reauth_required'?'expired':null};
    if(session?.status!=='connected'||!session.profileId)return {state:'connection_uncertain'};
    if(!session.sharing)return {state:'permission_required'};
    const binding=this.binding(session);
    const saved=this.approvedSettings(session,binding,local);
    const accountLabel=session.identity?.email??session.profileLabel??null;
    return {state:local.grant?.binding===binding&&saved?'ready':'approval_required',binding,saved,accountLabel,grant:local.grant};
  }

  async status(){
    const checked=await this.inspect();
    return {state:checked.state,issue:checked.issue??null,accountLabel:checked.accountLabel??null,
      settings:viewSettings(checked.saved)};
  }

  async verify(profile){
    demand(profile===this.actor.id,'profile_required','Open the authorized player profile.',403);
    const checked=await this.inspect();
    const messages={
      connect_required:'Connect ChatGPT to continue this request.',
      approval_required:'Approve ChatGPT plan use for this player to continue.',
      permission_required:'ChatGPT needs permission to use this account’s plan. Reconnect to review the permission.',
      provider_ineligible:'ChatGPT reported that this account is ineligible for plan use.',
      connection_uncertain:'The ChatGPT connection could not be verified. Try the request again shortly.',
      connection_busy:'A ChatGPT connection change is in progress.',
      quota_stop:'ChatGPT reported a usage limit. Plan requests are paused.',
    };
    demand(checked.state==='ready',checked.state,messages[checked.state],checked.state==='quota_stop'?429:409);
    return {...checked.grant,settings:checked.saved};
  }

  reserve(verified,activate){
    this.db.tx(()=>{
      const {grant}=this.state();
      demand(grant?.id===verified.id&&grant.binding===verified.binding&&!this.quotaStopped(),
        'authorization_changed','ChatGPT authorization changed before the request was sent.',409);
      activate();
    });
  }

  revoke(){
    this.save({...this.state(),grant:null});
    for(const call of this.active)call.abort();
  }

  async disconnect(){
    this.revoke();
    try{await this.adapter.disconnect();}
    finally{this.save({...this.state(),blocker:null,authStrikes:0});}
  }

  async approvalDetails(){
    const info=await this.inspect();
    if(!['approval_required','connect_required','permission_required'].includes(info.state))return null;
    return {state:info.state,binding:info.binding??null,accountLabel:info.accountLabel??null,
      confirmSettings:info.state==='approval_required'&&!info.saved,settings:viewSettings(info.saved)};
  }

  async approve(offer,signal){
    const before=await this.inspect();
    if(before.state==='ready'&&before.binding===offer.binding)return true;
    demand(before.state===offer.state&&(before.binding??null)===offer.binding,'approval_changed',
      'The connection changed. Open the approval again.',409);
    let current=before;
    if(['connect_required','permission_required'].includes(before.state)){
      this.changing=true;
      try{await this.adapter.signin({signal,reconsent:before.state==='permission_required'});}
      finally{this.changing=false;}
      signal.throwIfAborted();
      this.save({...this.state(),blocker:null,authStrikes:0});
      current=await this.inspect();
    }
    signal.throwIfAborted();
    demand(['approval_required','ready'].includes(current.state),'sign_in_required','Complete the ChatGPT connection to continue.',409);
    demand(!offer.binding||offer.binding===current.binding,'approval_changed','The selected ChatGPT account changed.',409);
    if(!current.saved&&!offer.confirmSettings)return false;
    this.db.tx(()=>{
      demand(!this.quotaStopped(),'quota_stop','ChatGPT reported a usage limit. Plan requests are paused.',429);
      signal.throwIfAborted();
      const approved=current.saved??{...settings,binding:current.binding,approvedAt:this.now(),source:'player_approved_configuration'};
      this.save({...this.state(),settings:approved,grant:{id:randomUUID(),binding:current.binding,at:this.now()}});
    });
    return true;
  }

  stopQuota(disposition){
    const stop={at:this.now(),reason:disposition==='quota'?'provider_usage_limit':'unclassified_429'};
    this.db.tx(()=>{
      this.save({...this.state(),quotaStop:stop});
      if(this.actor.admin)this.db.set('subscription.stop',stop);
    });
  }

  providerFailure(disposition,error){
    if(reconnectCodes.has(error?.code))this.save({...this.state(),blocker:'reconnect'});
    else if(ineligibleCodes.has(error?.code))this.save({...this.state(),blocker:'provider_ineligible'});
    else if(permissionCodes.has(error?.code))this.save({...this.state(),blocker:'permission_required'});
    else if(disposition==='eligibility'){
      const strikes=(this.state().authStrikes??0)+1;
      this.save({...this.state(),authStrikes:strikes,...(strikes>=AUTH_STRIKES?{blocker:'permission_required'}:{})});
    }
  }

  providerSuccess(){
    if(this.state().authStrikes)this.save({...this.state(),authStrikes:0});
  }

  clearQuota(){
    demand(this.quotaStopped(),'quota_confirmation','No usage stop is active for this account.',409);
    this.db.tx(()=>{
      this.save({...this.state(),quotaStop:null});
      if(this.actor.admin)this.db.set('subscription.stop',null);
    });
  }
}
