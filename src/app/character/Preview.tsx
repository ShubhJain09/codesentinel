import { useState } from 'react';
import { Character } from './Character';
import { activityLabels, availableActivities, cueFor, type Activity, type Surface } from './activity';

const contexts: Surface[]=['auth','onboarding','overview','detective','studio'];
const views=[[-4,'Left three-quarter'],[0,'Application framing'],[5,'Right three-quarter']] as const;

export default function CharacterPreview() {
  const [surface,setSurface]=useState<Surface>('auth');
  const [activity,setActivity]=useState<Activity>('welcome');
  const [angle,setAngle]=useState(0);
  return <div className="cs-app"><main className="cs-character-preview">
    <h1>Workspace character preview</h1>
    <div className="cs-character-preview-controls">
      <label>Context<select value={surface} onChange={event=>{setSurface(event.currentTarget.value as Surface);setActivity('idle');}}>
        {contexts.map(value=><option key={value}>{value}</option>)}
      </select></label>
      <label>Activity<select value={activity} onChange={event=>setActivity(event.currentTarget.value as Activity)}>
        {availableActivities(surface).map(value=><option value={value} key={value}>{activityLabels[value]}</option>)}
      </select></label>
      <label>Angle<select value={angle} onChange={event=>setAngle(Number(event.currentTarget.value))}>
        {views.map(([value,label])=><option value={value} key={value}>{label}</option>)}
      </select></label>
    </div>
    <div className="cs-character-preview-frame"><Character surface={surface} activity={activity} angle={angle}/></div>
    <p>Selected action <code>{cueFor(surface,activity).clip}</code></p>
  </main></div>;
}
