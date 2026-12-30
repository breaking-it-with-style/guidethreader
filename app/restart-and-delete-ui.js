// In the browser: rename, start over, another run, delete.
import { api, by, loadLibrary, run, selected } from '/companion.js';

function setupRuns(){
  const dialog=by('run-dialog'), form=by('run-form'), status=by('run-status'), apply=by('run-apply');
  let campaign, fresh;
  async function open(another){
    campaign=selected();
    fresh=another;
    if(!campaign)return;
    const offer=await api('guide.run.suggest',{campaign});
    if(campaign!==selected())return;
    by('run-title').textContent=fresh?'Start another run':'Rename this run';
    by('run-note').textContent=fresh?'It gets its own guide, chat and progress. “'+offer.current+'” stays as it is, and your saves go to whichever run you have open.':
      'Only the name changes.';
    form.elements.name.value=fresh?offer.name:offer.current;
    form.elements.difficulty.value=/^unknown$/iu.test(offer.difficulty??'')?'':offer.difficulty??'';
    form.elements.region.value='';
    for(const name of ['difficulty','region'])form.elements[name].parentElement.hidden=!fresh;
    apply.textContent=fresh?'Start run':'Save name';
    status.textContent='';
    dialog.showModal();
    form.elements.name.select();
  }
  by('adventure-run-new').addEventListener('click',run(()=>open(true)));
  by('adventure-run-rename').addEventListener('click',run(()=>open(false)));
  by('run-cancel').addEventListener('click',()=>dialog.close());
  form.addEventListener('submit',run(async event=>{
    event.preventDefault();
    if(apply.disabled)return;
    apply.disabled=true;
    try{
      const {name,difficulty,region}=form.elements;
      const result=await api(fresh?'guide.run.new':'guide.run.rename',{campaign,name:name.value,
        ...(fresh?{difficulty:difficulty.value.trim(),region:region.value.trim()}:{})});
      by('adventure-manage').open=false;
      dialog.close();
      await loadLibrary(result.id);
      document.dispatchEvent(new Event('adventure-selected'));
      by('feedback').textContent=fresh?'“'+result.name+'” is ready.':'Renamed to “'+result.name+'”.';
    }catch(error){status.textContent=error.message;}
    finally{apply.disabled=false;}
  }));
}

export function setupAdventureLifecycle(){
  setupRuns();
  const dialog=by('adventure-confirm'), form=by('adventure-confirm-form');
  const region=form.elements.startingArea, status=by('adventure-confirm-status');
  const submit=by('adventure-confirm-apply'), cancel=by('adventure-confirm-cancel');
  let pending, operation=0, busy=false;
  function setBusy(value){
    busy=value;
    submit.disabled=value;
    cancel.disabled=value;
  }
  function dismiss(){
    operation++;
    pending=null;
    if(dialog.open)dialog.close();
  }
  dialog.addEventListener('cancel',event=>{
    event.preventDefault();
    if(!busy)dismiss();
  });
  cancel.addEventListener('click',dismiss);
  document.addEventListener('guide-campaign',({detail})=>{
    if(pending&&pending.campaign!==detail&&!busy)dismiss();
  });
  async function prepare(action){
    const campaign=selected();
    if(!campaign||busy)return;
    const attempt=++operation;
    const answer=await api('guide.lifecycle.prepare',{campaign,action});
    if(attempt!==operation||campaign!==selected())return;
    pending={campaign,action,confirmation:answer.id};
    const restart=action==='restart';
    by('adventure-confirm-title').textContent=(restart?'Start over in ':'Delete ')+answer.name+'?';
    by('adventure-confirm-loss').textContent=restart?
      'This clears this adventure’s checklist, current position, inventory observations, deferrals, chat history and tracker binding. Pending work stops.':
      'This removes this adventure, its progress, guide settings, conversation, app attachments and tracker copies from your library. Pending work stops.';
    by('adventure-confirm-kept').textContent=restart?
      'Your reviewed game guide, preferences, saved instructions and original uploaded files stay available. Your game save, other guides and ChatGPT connection stay as they are.':
      'Your original files and game save outside the app, other guides, shared game knowledge and ChatGPT connection stay as they are.';
    region.parentElement.hidden=!restart;
    region.value=restart?(answer.knownStartingArea?answer.startingArea:''):'';
    region.required=restart;
    submit.textContent=restart?'Confirm start over':'Confirm delete';
    status.textContent=restart&&!answer.knownStartingArea?'Enter the area where you want the fresh guide to begin.':'';
    setBusy(false);
    dialog.showModal();
    cancel.focus();
  }
  by('adventure-manage-restart').addEventListener('click',run(()=>prepare('restart')));
  by('adventure-manage-delete').addEventListener('click',run(()=>prepare('delete')));
  form.addEventListener('submit',run(async event=>{
    event.preventDefault();
    if(!pending||busy||pending.campaign!==selected())return;
    const request=pending;
    setBusy(true);
    try{
      const result=await api('guide.lifecycle.commit',{...request,confirmed:true,
        ...(request.action==='restart'?{startingArea:region.value}:{})});
      const menu=by('adventure-manage');
      menu.open=false;
      setBusy(false);
      dismiss();
      await loadLibrary(result.campaign);
      by('screen-library').click();
      by('feedback').textContent=result.action==='restart'?'Your guide is ready with fresh progress.':'Guide deleted.';
    }catch(error){
      status.textContent=error.message;
    }finally{setBusy(false);}
  }));
}
