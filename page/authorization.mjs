// Counts and limits what is asked of ChatGPT, and stops when the plan says no.
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { providerEvidence } from './provider-evidence.mjs';
import { demand, Fault, hash, json, SUBSTANTIVE_MODEL } from '../base/contracts.mjs';

import { APP_ID, APP_NAME } from './chatgpt-app.mjs';
export { APP_ID, APP_NAME } from './chatgpt-app.mjs';
export const MAX_CALLS = 16;
const LEASE_MS = 4 * 60 * 60 * 1000;
const safeLabel=value=>typeof value==='string'&&/^[-a-zA-Z0-9_.:]{1,100}$/.test(value)?value:null;
export const TURBO_REFUSED='guide.turbo-refused';
const explicitThrottle=new Set(['rate_limit_exceeded','requests_rate_limit_exceeded','too_many_requests']);
const usageStop=new Set(['subscription_sharing_usage_limit_exceeded','insufficient_quota']);
const accessErrors=new Set([
  'subscription_sharing_user_not_eligible','subscription_sharing_v2_user_not_eligible',
  'subscription_sharing_invalid_user','subscription_sharing_v2_invalid_user','chatpass_v2_scope_not_authorized',
  'chatpass_v2_invalid_authorization_context','invalid_token','invalid_grant','token_expired','reauth_required',
]);

export function classifyProvider(error){
  const code=error?.code;
  if(usageStop.has(code))return 'quota';
  if(code==='subscription_sharing_unsupported_capability'&&[undefined,200,400,403,422].includes(error?.status))return 'capability';
  if(accessErrors.has(code)||[401,403].includes(error?.status))return 'eligibility';
  if(error?.status===429)return explicitThrottle.has(code)?'throttle':'unknown_429';
  if(['network_error','server_error','internal_server_error','service_unavailable'].includes(code)||
    code==='api_error'&&error?.retryable===true&&[500,502,503,504].includes(error?.status))return 'transient';
  return 'uncertain';
}

export class OwnerAuthorization {
  constructor(db, adapter, now = Date.now, {legacy=true}={}) {
    this.db = db;
    this.adapter = adapter;
    this.now = now;
    if(legacy){
      this.connection = db.setting('phase4b.connection') ?? randomUUID();
      db.set('phase4b.connection', this.connection);
    }
    this.active = new Set();
    this.challenges = new Map();
    this.changing = false;
    this.db.run('CREATE TABLE IF NOT EXISTS companion_call_receipts (id TEXT PRIMARY KEY, profile TEXT NOT NULL, batch TEXT, data TEXT NOT NULL)');
  }

  binding(session) {
    return hash([APP_ID, this.connection, session.profileId]);
  }

  revoke(reason = 'owner_revoked') {
    this.connection = randomUUID();
    this.db.set('phase4b.connection', this.connection);
    this.challenges.clear();
    const previous=this.db.setting('phase4b.authorization');
    this.db.set('phase4b.authorization',{...previous,reason,revokedAt:this.now()});
    for (const call of this.active) call.abort();
  }

  async change(operation) {
    demand(!this.changing, 'connection_busy', 'A ChatGPT connection change is already running.', 409);
    this.changing = true;
    this.revoke('connection_changed');
    try {
      await operation();
    } finally {
      this.changing = false;
    }
  }

  async current() {
    demand(!this.changing, 'connection_busy', 'Wait for the ChatGPT connection change.', 409);
    let session;
    try {
      session = await this.adapter.session();
    } catch {
      this.revoke('connection_uncertain');
      throw new Fault('connection_uncertain', 'The ChatGPT connection could not be checked. Reverify the saved settings.', 409);
    }
    if (session?.status !== 'connected' || session.sharing !== true || !session.profileId) {
      const saved = this.db.setting('phase4b.authorization');
      if (saved?.binding&&!saved.revokedAt) this.revoke('connection_uncertain');
      throw new Fault('sign_in_required', 'Connect the intended ChatGPT account with plan usage enabled.', 409);
    }
    return session;
  }

  async status(profile) {
    const summary = { app: APP_NAME, model: SUBSTANTIVE_MODEL, effort: 'high', machineEligibility: 'unavailable',
      quotaStopped: Boolean(this.db.setting('subscription.stop')), transport: this.adapter.kind };
    try {
      const session = await this.current();
      const binding = this.binding(session);
      const saved = this.db.setting('phase4b.authorization');
      if (saved?.binding&&!saved.revokedAt&&saved.binding!==binding) this.revoke('connection_changed');
      const challenge = randomUUID();
      this.challenges.set(profile, { challenge, binding: this.binding(session), expires: this.now() + 15 * 60_000 });
      const approved = saved?.binding===binding&&!saved.revokedAt&&saved.profile===profile&&saved.expires>this.now();
      return { ...summary, connected: true, label: session.profileLabel ?? APP_NAME, challenge,
        state: summary.quotaStopped ? 'quota_stop' : approved && saved.remaining > 0 ? 'owner_attested' :
          approved ? 'batch_spent' : 'verification_required', remaining: approved ? saved.remaining : 0,
        cap: approved ? saved.cap : null, expires: approved ? saved.expires : null };
    } catch (error) {
      return { ...summary, connected: false, state: error.code ?? 'connection_uncertain' };
    }
  }

  async attest(profile, input) {
    demand(input.app === APP_NAME && input.personalPlan === true && input.creditsDisabled === true &&
      input.savedAndReopened === true && input.highestBelow100 === true && input.authorize === true &&
      Number.isInteger(input.cap) && input.cap > 0 && input.cap < 100,
    'controls_unverified', 'Verify the saved personal-plan settings for this exact app and approve this bounded session.', 409);
    const session = await this.current();
    const binding = this.binding(session);
    const recent = this.challenges.get(profile);
    demand(recent?.challenge === input.challenge && recent.binding === binding && recent.expires > this.now(),
      'verification_expired', 'Refresh the connection status, then verify the current saved settings again.', 409);
    demand(!this.db.setting('subscription.stop'), 'quota_stop', 'Review the official usage settings before clearing the quota stop.', 429);
    this.challenges.delete(profile);
    this.db.set('phase4b.authorization', { profile, binding, cap: input.cap, remaining: MAX_CALLS,
      at: this.now(), expires: this.now() + LEASE_MS, basis: 'owner_verified_official_ui' });
    return { basis: 'owner_verified_official_ui', cap: input.cap, remaining: MAX_CALLS };
  }

  resetQuota(confirmed) {
    demand(confirmed === true && this.db.setting('subscription.stop'), 'quota_confirmation',
      'Confirm the official usage reset before reopening validation.', 409);
    this.db.tx(() => {
      this.revoke('quota_reset_requires_new_attestation');
      this.db.set('subscription.stop', null);
    });
  }

  async verify(profile) {
    demand(!this.db.setting('subscription.stop'), 'quota_stop', 'ChatGPT plan requests are stopped after a provider usage-limit error.', 429);
    const session = await this.current();
    const saved = this.db.setting('phase4b.authorization');
    if(saved?.binding&&!saved.revokedAt&&saved.binding!==this.binding(session))this.revoke('connection_changed');
    demand(saved?.binding===this.binding(session)&&!saved.revokedAt&&saved.profile===profile&&saved.expires>this.now(),
      'owner_verification_required', 'The operator must verify saved ChatGPT usage controls for the active registration.', 409);
    demand(saved.remaining > 0, 'batch_spent', 'This owner-approved test batch has used all its calls.', 409);
    return saved;
  }

  canOfferTest(profile,proposal) {
    if(!proposal||!/^[-a-zA-Z0-9_.:]{1,100}$/.test(proposal.id??'')||
      !Number.isSafeInteger(proposal.calls)||proposal.calls<1||proposal.calls>MAX_CALLS||
      !this.db.profile(profile).admin||this.db.setting('subscription.stop')||
      this.db.setting('phase4b.test-approval.'+proposal.id))return false;
    const existing=this.db.setting('phase4b.authorization');
    return !(!existing?.revokedAt&&existing?.expires>this.now()&&existing.remaining>0);
  }

  async approveSavedTest(profile,proposal,player,expectedBinding,signal) {
    const checked=await player.inspect();
    demand(checked.binding===expectedBinding&&checked.saved,
      'approval_changed','The connected account or its approved settings changed.',409);
    const session=await this.current();
    demand(player.binding(session)===expectedBinding,'approval_changed','The selected ChatGPT account changed.',409);
    return this.db.tx(()=>{
      signal.throwIfAborted();
      demand(this.canOfferTest(profile,proposal),'test_approval_unavailable',
        'This test budget was already approved or another test still has approved calls.',409);
      const at=this.now();
      const lease={profile,binding:this.binding(session),cap:checked.saved.cap,remaining:proposal.calls,at,expires:at+LEASE_MS,
        assignment:proposal.id,basis:'owner_approved_saved_configuration'};
      this.db.set('phase4b.authorization',lease);
      this.db.set('phase4b.test-approval.'+proposal.id,{at,calls:proposal.calls,profile});
      return {remaining:lease.remaining,expires:lease.expires};
    });
  }

  writeReceipt(profile,receipt) {
    this.db.run('INSERT INTO companion_call_receipts(id,profile,batch,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
      receipt.callId,profile,receipt.batch,json(receipt));
  }

  markPublication(profile,ids,outcome,reason = null) {
    for(const id of ids){
      const found=this.db.get('SELECT data FROM companion_call_receipts WHERE id=? AND profile=?',id,profile);
      if(found)this.writeReceipt(profile,{...JSON.parse(found.data),publication:outcome,publicationReason:reason});
    }
  }

  reserve(verified,activate) {
    this.db.tx(()=>{
      const latest=this.db.setting('phase4b.authorization');
      demand(latest?.binding===verified.binding&&!latest.revokedAt&&latest.at===verified.at&&latest.remaining>0&&latest.expires>this.now()&&
        !this.db.setting('subscription.stop'),'authorization_changed','The test approval changed or its call budget was spent.',409);
      activate();
      this.db.set('phase4b.authorization',{...latest,remaining:latest.remaining-1});
    });
  }

  stopQuota(disposition) {
    this.db.tx(()=>{
      this.db.set('subscription.stop',{at:this.now(),reason:disposition==='quota'?'provider_usage_limit':'unclassified_429'});
      this.revoke('provider_usage_limit');
    });
  }

  providerFailure(disposition) {
    this.revoke(disposition==='eligibility'?'provider_eligibility_changed':'provider_uncertain');
  }

  async send(profile, payload, activate = () => {}, signal, trace={}) {
    const call = new AbortController();
    this.active.add(call);
    const combined = signal ? AbortSignal.any([signal, call.signal]) : call.signal;
    const start = performance.now();
    const effort = payload.effort === 'medium' ? 'medium' : 'high';
    const receipt={callId:randomUUID(),batch:safeLabel(trace.batch),scenario:safeLabel(trace.scenario)??'interactive',
      stage:safeLabel(trace.stage)??'author',work:trace.background?'background':'foreground',
      requested:{model:SUBSTANTIVE_MODEL,effort},speed:payload.fast===true?'fast':'standard',
      evidenceClass:providerEvidence(this.adapter),effective:null,status:'blocked',dispatched:false,
      authorizationMs:null,inferenceMs:null,usage:null,reason:null,publication:'none',at:this.now()};
    let dispatchAt;
    try {
      const initial = await this.verify(profile);
      combined.throwIfAborted();
      const models = await this.adapter.models(combined);
      demand(models.some(model => model.slug === SUBSTANTIVE_MODEL), 'model_unavailable', 'GPT-6.2 Sol is unavailable for this connection.', 409);
      const tiers=models.find(model => model.slug === SUBSTANTIVE_MODEL).metadata?.service_tiers;
      if(payload.fast===true&&Array.isArray(tiers))receipt.speeds=tiers.slice(0,20).map(tier=>safeLabel(tier?.id??tier));
      const verified = await this.verify(profile);
      demand(initial.binding === verified.binding && initial.at === verified.at && initial.id===verified.id,
        'authorization_changed', 'The owner authorization changed before the request.', 409);
      combined.throwIfAborted();
      this.reserve(verified,activate);
      dispatchAt=performance.now();
      receipt.authorizationMs=Math.round(dispatchAt-start);
      receipt.status='dispatched';
      receipt.dispatched=true;
      this.writeReceipt(profile,receipt);
      trace.onCall?.(receipt.callId);
      const result = await this.adapter.infer({ ...payload, effort, signal: combined });
      combined.throwIfAborted();
      if(payload.fast===true){
        receipt.speed=result?.fastRefused?'standard':'fast';
        if(result?.fastRefused){receipt.fastRefused=true;console.warn('ChatGPT refused Turbo; this answer was written at normal speed.');}
        this.db.set(TURBO_REFUSED,result?.fastRefused?this.now():null);
      }
      receipt.effective={model:safeLabel(result?.model),effort:safeLabel(result?.effort)};
      receipt.usage=Object.fromEntries(['input_tokens','output_tokens','total_tokens']
        .filter(key=>Number.isSafeInteger(result?.usage?.[key])).map(key=>[key,result.usage[key]]));
      demand(result?.model === SUBSTANTIVE_MODEL && result.effort === effort,
        'model_mismatch', 'The completed response did not report GPT-6.2 Sol at the requested reasoning effort.', 502);
      demand(typeof result.text === 'string' && result.text.trim(), 'empty_response', 'The response contained no completed guidance.', 502);
      receipt.status='completed';
      this.providerSuccess?.();
      return { ...result, ms: performance.now() - start, transport: this.adapter.kind, evidenceClass:receipt.evidenceClass, callId:receipt.callId };
    } catch (error) {
      receipt.reason=safeLabel(error?.code)??'unclassified_error';
      receipt.status=combined.aborted||error?.name==='AbortError'?'cancelled':dispatchAt===undefined?'blocked':'failed';
      const disposition=classifyProvider(error);
      receipt.disposition=disposition;
      if (!(error instanceof Fault)&&['quota','unknown_429'].includes(disposition)) {
        this.stopQuota(disposition);
        throw new Fault('quota_stop', disposition==='quota'?'ChatGPT reported a usage limit. Further model calls are stopped.':
          'ChatGPT returned an unclassified 429. Review official usage before authorizing more calls.',429);
      }
      if (error instanceof Fault) throw error;
      combined.throwIfAborted();
      if (error.name === 'AbortError') throw error;
      if (disposition==='capability')throw new Fault('subscription_sharing_unsupported_capability',
        'ChatGPT declined this input or tool for the selected connection.',502);
      if (disposition==='throttle'||disposition==='transient')
        throw new Fault('provider_transient','ChatGPT temporarily declined the request. Start a new counted attempt if appropriate.',503);
      this.providerFailure(disposition,error);
      const known = {
        subscription_sharing_user_not_eligible: 'The provider reports that this account or workspace is ineligible.',
        subscription_sharing_usage_unavailable: 'The provider could not verify usage availability.',
        reauth_required: 'The provider requires a new connection.',
      };
      if(error?.code==='no_other_ai')throw new Fault(error.code,error.message,409);
      throw new Fault(Object.hasOwn(known, error.code) ? error.code : 'provider_uncertain',
        Object.hasOwn(known, error.code) ? known[error.code] : 'The provider did not complete the request. Verify the connection and review the saved app controls.', 502);
    } finally {
      this.active.delete(call);
      receipt.authorizationMs??=Math.round(performance.now()-start);
      if(dispatchAt!==undefined)receipt.inferenceMs=Math.round(performance.now()-dispatchAt);
      if(!receipt.dispatched)trace.onCall?.(receipt.callId);
      this.writeReceipt(profile,receipt);
    }
  }
}
