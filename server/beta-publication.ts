import { check } from './security.ts';

export const publicationOperations = ['commit', 'pull', 'issue', 'review'] as const;
export type PublicationOperation = typeof publicationOperations[number];
export type PublicationTarget = {user:string; workspace:string; repository:number; installation:number};
export type PublicationGrant = PublicationTarget & {operations:PublicationOperation[]};
export type PublicationCommand =
  | {action:'enable'|'disable'}
  | {action:'inspect'|'revoke'; target:PublicationTarget}
  | {action:'grant'; target:PublicationGrant};

export type SyntheticPublication = {
  // The configuration loader never constructs this adapter. Live hosted egress requires a separate review.
  mode:'synthetic';
  revision:(target:PublicationTarget, operation:PublicationOperation)=>Promise<string|null>;
};

const localId = /^live_[a-f0-9-]{1,76}$/;
const positiveId = (value:unknown):value is number => typeof value==='number'&&Number.isSafeInteger(value)&&value>0;

export function parsePublicationCommand(input:Record<string,unknown>):PublicationCommand {
  const {action,user,workspace,repository,installation,operations}=input;
  if(action==='enable'||action==='disable')return {action};
  check(action==='inspect'||action==='grant'||action==='revoke',400,'Choose a publication administration action.');
  check(typeof user==='string'&&localId.test(user)&&typeof workspace==='string'&&localId.test(workspace)
    &&positiveId(repository)&&positiveId(installation),400,'Choose an account, workspace, imported repository and installation.');
  const target={user,workspace,repository,installation};
  if(action==='inspect'||action==='revoke')return {action,target};
  check(Array.isArray(operations)&&operations.length>0&&operations.length<=publicationOperations.length
    &&operations.every(value=>publicationOperations.includes(value as PublicationOperation))
    &&new Set(operations).size===operations.length,400,'Choose supported publication operations.');
  return {action,target:{...target,operations:publicationOperations.filter(operation=>operations.includes(operation))}};
}
