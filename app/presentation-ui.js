// In the browser: movement, sounds and colors.
import { api, by, run } from '/companion.js';

export const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const defaults={sound:false,volume:35,reduced:false};
let preferences=defaults, context, pending=Promise.resolve();

export function canAnimate(){
  return !reducedMotion.matches&&!preferences.reduced;
}

function tone(notes){
  if(!preferences.sound||!preferences.volume)return;
  const Audio=window.AudioContext;
  if(!Audio)return;
  context??=new Audio();
  if(context.state==='suspended')void context.resume().catch(()=>{});
  for(const [frequency,delay,duration] of notes){
    const oscillator=context.createOscillator(), gain=context.createGain();
    const start=context.currentTime+delay, am=preferences.volume/100*.075;
    oscillator.type='sine';oscillator.frequency.setValueAtTime(frequency,start);
    gain.gain.setValueAtTime(.0001,start);
    gain.gain.exponentialRampToValueAtTime(am,start+.009);
    gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);oscillator.stop(start+duration);
  }
}

export function setupPresentation(){
  const sound=by('ui-sound'), volume=by('ui-volume'), reduce=by('ui-reduced-motion');
  const sync=value=>{
    preferences=value;
    sound.checked=value.sound;volume.value=value.volume;reduce.checked=value.reduced;
    by('ui-volume-readout').value=value.volume+'%';
    document.body.classList.toggle('reduce-motion',!canAnimate());
    document.dispatchEvent(new Event('guide-presentation'));
  };
  let loaded=false;
  document.addEventListener('guide-plan-status',()=>{
    if(loaded)return;
    loaded=true;
    api('guide.presentation').then(({presentation})=>{
      sync(presentation);
      for(const control of [sound,volume,reduce])control.disabled=false;
    },()=>{loaded=false;});
  });
  reducedMotion.addEventListener('change',()=>sync(preferences));
  const save=run(async event=>{
    const next={sound:sound.checked,volume:Number(volume.value),reduced:reduce.checked};
    sync(next);
    if(event.target===sound&&next.sound)tone([[510,0,.09],[675,.075,.13]]);
    pending=pending.catch(()=>{}).then(()=>api('guide.presentation',{presentation:next}));
    await pending;
  });
  for(const control of [sound,volume,reduce])control.addEventListener('change',save);
  volume.addEventListener('input',()=>{by('ui-volume-readout').value=volume.value+'%';});
  document.addEventListener('click',event=>{
    if(event.isTrusted&&event.target.closest('#adventure-guide button:not(:disabled), #game-options button:not(:disabled)'))
      tone([[380,0,.055]]);
  });
  sync(defaults);
}
