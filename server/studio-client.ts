import { lstatSync } from 'node:fs';
import { request } from 'node:http';
import { dirname,isAbsolute } from 'node:path';
import { runnerProtocol,type ExecutionRequest,type ExecutionResult } from '../shared/execution.ts';

const outcome=['completed','failed','timed_out','cancelled','unavailable','output_limit'];
export function runnerResult(value:unknown):ExecutionResult {
  if(!value||typeof value!=='object')throw new Error('Execution response missing.');
  const row=value as ExecutionResult;
  if(!outcome.includes(row.status)||!(row.exitCode===null||Number.isInteger(row.exitCode)&&row.exitCode>=0&&row.exitCode<=255)
    ||!Number.isFinite(row.durationMs)||row.durationMs<0||typeof row.stdout!=='string'||typeof row.stderr!=='string'
    ||Buffer.byteLength(row.stdout+row.stderr)>16_384||typeof row.truncated!=='boolean')throw new Error('Invalid execution response.');
  return {status:row.status,exitCode:row.exitCode,stdout:row.stdout,stderr:row.stderr,durationMs:row.durationMs,truncated:row.truncated};
}
// Connect to the private Studio runner through its local socket when execution is enabled.
export function studioRunner(socket:string|undefined,host:string,origin:string){
  const url=new URL(origin);
  if(!socket||!isAbsolute(socket)||url.protocol!=='http:'||!['127.0.0.1','::1'].includes(host)
    ||!['127.0.0.1','localhost','[::1]'].includes(url.hostname))return;
  async function call(path:string,method:string,data?:unknown){
    const directory=lstatSync(dirname(socket!));
    const endpoint=lstatSync(socket!);
    const uid=process.getuid?.();
    if(!directory.isDirectory()||!endpoint.isSocket()||directory.uid!==uid||endpoint.uid!==uid||
      (directory.mode&0o077)!==0||(endpoint.mode&0o077)!==0)throw new Error('Private runner socket unavailable.');
    return new Promise<unknown>((resolve,reject)=>{
      const timer=AbortSignal.timeout(method==='GET'?1300:33_000);
      const req=request({socketPath:socket,path,method,signal:timer,agent:false,
        ...(data===undefined?{}:{headers:{'Content-Type':'application/json'}})},res=>{
        const parts:Buffer[]=[];
        let size=0;
        res.on('data',(chunk:Buffer)=>{
          size+=chunk.length;
          if(size>100_000)res.destroy(new Error('Runner response exceeded bounds.'));
          else parts.push(chunk);
        });
        res.once('error',reject);
        res.once('end',()=>{
          try {
            if(res.statusCode!==200)throw new Error('Runner request unavailable.');
            resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));
          } catch(error){reject(error);}
        });
      });
      req.once('error',reject);
      req.end(data===undefined?undefined:JSON.stringify(data));
    });
  }
  return {
    async capability(){
      try {
        const state=await call('/capability','GET') as {protocol?:string;ready?:boolean;busy?:boolean};
        return {ready:state.protocol===runnerProtocol&&state.ready===true,busy:state.busy===true};
      } catch {return {ready:false,busy:false};}
    },
    async execute(job:string,input:ExecutionRequest){return runnerResult(await call('/execute/'+job,'POST',input));},
    async cancel(job:string){return runnerResult(await call('/cancel/'+job,'POST',{}));},
  };
}
export type StudioRunner=NonNullable<ReturnType<typeof studioRunner>>;
