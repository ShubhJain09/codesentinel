import { describe, expect, it } from 'vitest';
import { ambientBeats, createChoreography } from './choreography';
import { authActivity, availableActivities, cueFor, studioActivity } from './activity';

describe('workspace character behavior',()=>{
  it('picks a one-time welcome for an inactive auth entry and preserves an existing form cue',()=>{
    expect(createChoreography('auth','idle').current.cue.clip).toBe('Auth Welcome');
    expect(createChoreography('onboarding','idle').current.cue.clip).toBe('Auth Welcome');
    expect(createChoreography('auth','privacy').current.cue.clip).toBe('Auth Privacy');
    expect(createChoreography('studio','idle').current.ambient).toBe(true);
    expect(cueFor('auth','welcome').playback).toBe('once');
    expect(cueFor('auth','privacy').playback).toBe('hold');
  });

  it('distinguishes form controls without accepting values',()=>{
    expect(authActivity('password',false,false,false)).toBe('privacy');
    expect(authActivity('ordinary',true,false,false)).toBe('waiting');
    expect(authActivity('ordinary',false,true,false)).toBe('concern');
    expect(authActivity('ordinary',false,false,true)).toBe('confirmed');
    expect(authActivity('ordinary',false,false,false)).toBe('attention');
  });

  it('prioritizes provisioning, verification and approval over reading and completion gestures',()=>{
    const context={starting:false,ready:true,checking:false,approval:false,reaction:'reading'} as const;
    expect(studioActivity({...context,starting:true,checking:'testing'})).toBe('attention');
    expect(studioActivity({...context,ready:false})).toBe('interrupted');
    expect(studioActivity({...context,checking:'verifying',approval:true})).toBe('verifying');
    expect(studioActivity({...context,approval:true})).toBe('approval');
    expect(studioActivity({...context,approval:true,reaction:'interrupted'})).toBe('interrupted');
    expect(studioActivity({...context,approval:true,reaction:'verified'})).toBe('verified');
    expect(studioActivity({...context,approval:true,checking:'testing',reaction:'verified'})).toBe('testing');
    expect(studioActivity(context)).toBe('reading');
  });

  it('uses different poses for the four roles and separates response, approval, and verification',()=>{
    const rest=['auth','overview','detective','studio'] as const;
    expect(new Set(rest.map(surface=>cueFor(surface,'idle').clip)).size).toBe(4);
    const detective=['explaining','preparing','approval','verified','concern','interrupted'] as const;
    expect(new Set(detective.map(state=>cueFor('detective',state).clip)).size).toBe(detective.length);
    expect(availableActivities('overview')).not.toContain('verified');
  });
});


describe('ambient playback',()=>{
  it('runs each surface sequence twice with varied timing and no operation outcomes',()=>{
    for (const [surface,beats] of Object.entries(ambientBeats)) {
      const player=createChoreography(surface as keyof typeof ambientBeats,'idle');
      const rates=[];
      const names=[];
      for (let step=0;step<beats.length*2;step++) {
        rates.push(player.current.rate);
        names.push(player.current.cue.clip);
        expect(player.current.ambient).toBe(true);
        player.complete();
      }
      expect(player.cycle).toBe(2);
      expect(names).toEqual([...beats,...beats].map(beat=>beat.clip));
      expect(rates[0]).not.toBe(rates[beats.length]);
      expect(new Set(names).size).toBeGreaterThan(1);
      expect(names).not.toContain('Studio Result Pass');
      expect(names).not.toContain('Detective Inspect');
    }
  });

  it('holds password focus, looks back on blur and resumes the saved ambient phase',()=>{
    const player=createChoreography('auth','idle');
    player.complete();
    expect(player.interrupt('privacy',.41)?.cue.clip).toBe('Auth Privacy');
    expect(player.interrupt('privacy',.95)).toBeUndefined();
    expect(player.complete()).toBeUndefined();
    expect(player.interrupt('idle',1)?.cue.clip).toBe('Auth Listen');
    expect(player.complete()).toMatchObject({cue:{clip:'Auth Rest'},progress:.41,ambient:true});
  });

  it('keeps active proposal approval held until the workflow changes',()=>{
    const player=createChoreography('studio','idle');
    player.interrupt('preparing',.6);
    expect(player.interrupt('approval',.9)?.cue.clip).toBe('Studio Wait');
    expect(player.complete()).toBeUndefined();
    expect(player.interrupt('verifying',1)?.cue.clip).toBe('Studio Verify');
    expect(player.interrupt('interrupted',.7)?.cue.clip).toBe('Studio Result Fail');
    expect(player.complete()).toBeUndefined();
    expect(player.interrupt('approval',1)?.cue.clip).toBe('Studio Wait');
    expect(player.interrupt('idle',1)).toMatchObject({cue:{clip:'Studio Attentive'},progress:.6,ambient:true});
  });
});
