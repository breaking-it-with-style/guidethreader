// In the browser: that window.
import { api, by, line, run } from '/companion.js';

const dialog=by('calibration-dialog');
let epoch=0;

function button(parent,label,operation,primary=false){
  const control=line(parent,label,'button');
  control.type='button';
  if(primary)control.className='primary-action';
  control.addEventListener('click',run(operation));
  return control;
}

export async function openCalibration(campaign,{restart=false,research=true,onReady=async()=>{}}={}){
  const request=++epoch;
  const body=by('calibration-body');
  body.replaceChildren();
  line(body,'Checking what applies to this adventure…');
  if(!dialog.open)dialog.showModal();

  const render=session=>{
    if(request!==epoch||!dialog.open)return;
    body.replaceChildren();
    if(session.status==='ready'){
      line(body,'Your guide settings are saved.','h3');
      const summary=line(body,'','ul');
      for(const item of [session.summary.goal,session.summary.routing,session.summary.style,
        ...(session.summary.useDefaults?['Using your personal defaults']:[])])line(summary,item,'li');
      for(const note of session.summary.notes)line(body,note);
      line(body,'You can edit these decisions any time under Guide customizations.');
      button(body,'Open guide',async()=>{dialog.close();await onReady();},true);
      return;
    }
    const question=session.question;
    line(body,question.prompt,'h3');
    line(body,question.detail);
    const feedback=line(body,'');
    feedback.setAttribute('role','alert');
    const respond=async(action,choice,message)=>{
      if(body.dataset.saving==='true')return;
      body.dataset.saving='true';
      try{
        const latest=await api('guide.calibration.answer',{campaign,expected:session.revision,
          question:question.id,action,choice,message});
        render(latest);
      }catch(error){feedback.textContent=error.message;}
      finally{body.dataset.saving='false';}
    };
    const options=line(body,'','div');
    options.className='calibration-options';
    for(const option of question.options){
      const selected=button(options,option.label,()=>respond('answer',option.id));
      line(selected,option.detail,'small');
    }
    const custom=line(body,'','form');
    const label=line(custom,'Describe your own approach','label');
    const textarea=line(label,'','textarea');textarea.name='message';textarea.required=true;textarea.rows=2;
    const submit=line(custom,'Use my answer','button');submit.type='submit';
    custom.addEventListener('submit',run(()=>respond('answer','custom',textarea.value)));
    const actions=line(body,'','div');
    actions.className='calibration-actions';
    if(session.canReuse)button(actions,'Reuse saved setup',()=>respond('reuse'));
    button(actions,'Skip remaining setup',()=>respond('skip'));
  };
  try{render(await api('guide.calibration.begin',{campaign,restart,research}));}
  catch(error){
    if(request!==epoch)return;
    body.replaceChildren();
    line(body,error.message);
    button(body,'Open guide',async()=>{dialog.close();await onReady();});
  }
}
