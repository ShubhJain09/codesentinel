import { AnimationClip, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three';

// Retain the authored body and tool tracks. These variants only bias existing
// rotations toward the original neutral pose, with no changes to the GLBs.
export function addPoseVariants(clips:Map<string,AnimationClip>) {
  const neutral=new Map(clips.get('Auth Rest')?.tracks.map(track=>[track.name,track]));
  const from=new Quaternion();
  const toward=new Quaternion();

  function add(name:string, original:string, weight:(joint:string,phase:number)=>number) {
    const source=clips.get(original);
    if (!source) return;
    const clip=source.clone();
    clip.name=name;
    for (const track of clip.tracks) {
      const home=neutral.get(track.name);
      if (!home||track.getValueSize()!==4||!track.name.endsWith('.quaternion')) continue;
      const joint=track.name.slice(0,-'.quaternion'.length);
      toward.fromArray(home.values);
      for (let index=0;index<track.times.length;index++) {
        const amount=weight(joint,track.times[index]!/clip.duration);
        if (!amount) continue;
        const offset=index*4;
        from.fromArray(track.values,offset).slerp(toward,amount).toArray(track.values,offset);
      }
    }
    clips.set(name,clip);
  }

  const rest=clips.get('Auth Rest');
  if(rest) {
    const length=3.4;
    const axes=new Vector3(0,0,1);
    const delta=new Quaternion();
    const tracks=rest.tracks.filter(track=>!['Spine.quaternion','Head.quaternion'].includes(track.name)).map(track=>{
      const adjusted=track.clone();
      adjusted.scale(length/rest.duration);
      return adjusted;
    });
    for (const [joint,degrees] of [['Spine',2.5],['Head',-1.6]] as const) {
      const track=neutral.get(joint+'.quaternion');
      if(!track) continue;
      const values=[0,.17,1,.88,.23,0].flatMap(amount=>{
        delta.setFromAxisAngle(axes,amount*degrees*Math.PI/180);
        return from.fromArray(track.values).multiply(delta).toArray();
      });
      tracks.push(new QuaternionKeyframeTrack(track.name,[0,.6,1.33,2.1,2.85,length],values));
    }
    clips.set('Auth Shift',new AnimationClip('Auth Shift',length,tracks));
  }

  const head=(joint:string)=>joint==='Head'||joint==='Neck';
  add('Auth Open Hand','Auth Welcome',(joint)=>head(joint)?.52:.69);
  add('Overview Forward','Overview Rest',(joint)=>head(joint)?.92:0);
  add('Overview Address','Overview Present',(joint)=>head(joint)?.68:0);
  add('Detective At Ease','Detective Listen',(joint)=>head(joint)?.52:0);
  add('Studio Attentive','Studio Rest',(joint,phase)=>head(joint)?.64+.27*Math.sin(Math.PI*phase):0);
}
