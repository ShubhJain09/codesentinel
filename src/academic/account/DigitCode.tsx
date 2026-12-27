import {useEffect,useRef,useState} from 'react';
import './verification.css';

export function DigitCode({disabled=false}:{disabled?:boolean}) {
  const [digits,setDigits]=useState(()=>Array<string>(6).fill(''));
  const inputs=useRef<(HTMLInputElement|null)[]>([]);
  function apply(index:number, value:string) {
    const entered=value.replace(/\D/g,'').slice(0,6).split('');
    if(!entered.length) {
      if(!value)setDigits(current=>current.map((digit,i)=>i===index?'':digit));
      return;
    }
    const from=entered.length===6?0:index;
    setDigits(current=>current.map((digit,i)=>entered[i-from]??digit));
    inputs.current[Math.min(from+entered.length,5)]?.focus();
  }
  return <div role="group" aria-label="Six-digit verification code" className="cs-code-digits">
    <input type="hidden" name="code" value={digits.join('')}/>
    {digits.map((digit,index)=><input key={index} ref={node=>{inputs.current[index]=node;}} aria-label={'Code digit '+(index+1)+' of 6'}
      type="text" inputMode="numeric" autoComplete={index===0?'one-time-code':'off'} value={digit} disabled={disabled} required
      onChange={event=>apply(index,event.currentTarget.value)}
      onFocus={event=>event.currentTarget.select()}
      onPaste={event=>{event.preventDefault();apply(index,event.clipboardData.getData('text'));}}
      onKeyDown={event=>{
        if(event.key==='Backspace'&&!digit&&index>0)inputs.current[index-1]?.focus();
        if(event.key==='ArrowLeft'&&index>0){event.preventDefault();inputs.current[index-1]?.focus();}
        if(event.key==='ArrowRight'&&index<5){event.preventDefault();inputs.current[index+1]?.focus();}
      }}/>)}
  </div>;
}

export function useCountdown(deadline:number|null) {
  const [time,setTime]=useState(Date.now);
  useEffect(()=>{
    setTime(Date.now());
    if(!deadline||deadline<=Date.now())return;
    const timer=window.setInterval(()=>{
      const now=Date.now();
      setTime(now);
      if(now>=deadline)window.clearInterval(timer);
    },500);
    return ()=>window.clearInterval(timer);
  },[deadline]);
  return deadline?Math.max(0,Math.ceil((deadline-time)/1000)):0;
}

export const countdownLabel=(seconds:number)=>String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
