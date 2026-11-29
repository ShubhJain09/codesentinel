import { cueFor, type Activity, type Cue, type Surface } from './activity';

type AmbientBeat = {clip:string; rate?:number};
const welcome: readonly AmbientBeat[] = [
  {clip:'Auth Welcome'}, {clip:'Auth Rest'}, {clip:'Auth Listen',rate:.74},
  {clip:'Auth Open Hand'}, {clip:'Auth Shift'}, {clip:'Auth Rest',rate:1.17},
];

export const ambientBeats: Record<Surface,readonly AmbientBeat[]> = {
  auth:welcome,
  onboarding:welcome,
  overview:[
    {clip:'Overview Forward'}, {clip:'Overview Check'}, {clip:'Overview Forward',rate:1.3},
    {clip:'Overview Address'}, {clip:'Overview Select',rate:.92},
  ],
  detective:[
    {clip:'Detective Rest'}, {clip:'Detective At Ease'}, {clip:'Detective Rest',rate:.9},
  ],
  studio:[
    {clip:'Studio Attentive'}, {clip:'Studio Rest'}, {clip:'Studio Read'},
    {clip:'Studio Attentive',rate:1.1}, {clip:'Studio Rest',rate:1.24},
  ],
};

export type Playback = {cue:Cue; progress:number; rate:number; ambient:boolean};

export function createChoreography(surface:Surface,initial:Activity) {
  let requested=initial;
  let step=0;
  let cycle=0;
  let position=0;
  const beats=ambientBeats[surface];
  function ambient():Playback {
    const beat=beats[step]!;
    const variation=cycle%2===1?.94:1;
    return {cue:{clip:beat.clip,playback:'once'},progress:position,rate:(beat.rate??1)*variation,ambient:true};
  }
  function interaction(activity:Activity):Playback {
    const cue=cueFor(surface,activity);
    return {cue,progress:0,rate:cue.rate??1,ambient:false};
  }
  let current=initial==='idle'?ambient():interaction(initial);
  return {
    get current() {return current;},
    get cycle() {return cycle;},
    interrupt(next:Activity,progress:number) {
      if(next===requested) return;
      const leavingPrivacy=requested==='privacy'&&next==='idle';
      requested=next;
      if(next==='idle'&&current.ambient) return;
      if(current.ambient) position=progress;
      const playback=leavingPrivacy?interaction('attention'):next==='idle'?ambient():interaction(next);
      if (current.cue.clip===playback.cue.clip&&current.cue.playback===playback.cue.playback&&current.ambient===playback.ambient) return;
      current=playback;
      return current;
    },
    complete() {
      if (current.cue.playback!=='once') return;
      if(current.ambient) {
        step=(step+1)%beats.length;
        if(step===0) cycle++;
        position=0;
      }
      current=ambient();
      return current;
    },
  };
}
