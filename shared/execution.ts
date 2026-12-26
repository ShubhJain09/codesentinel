export const runnerProtocol = 'codesentinel-studio/1';
export const executionActions = ['run','check','test'] as const;
export const executionLanguages = ['python','javascript','typescript'] as const;
export type ExecutionAction = typeof executionActions[number];
export type ExecutionLanguage = typeof executionLanguages[number];
export type ExecutionRequest = {language:ExecutionLanguage;action:ExecutionAction;source:string};
export type ExecutionStatus = 'running'|'completed'|'failed'|'timed_out'|'cancelled'|'unavailable'|'output_limit';
export type ExecutionResult = {
  status:Exclude<ExecutionStatus,'running'>;exitCode:number|null;stdout:string;stderr:string;durationMs:number;truncated:boolean;
};
export type Execution = Omit<ExecutionResult,'status'|'durationMs'> & {
  id:string;language:ExecutionLanguage;action:ExecutionAction;status:ExecutionStatus;durationMs:number|null;
  version:number;sourceHash:string;startedAt:string;finishedAt:string|null;
  rescan?:{id:string;state:string;outcome:string|null;findingsCount:number};
};
export type StudioRunHistory={ready:boolean;busy:boolean;canDebug:boolean;runs:Execution[]};
export type StudioDebug = {answer:string;provider:string;model:string;proposal?:{id:string;source:string}};
