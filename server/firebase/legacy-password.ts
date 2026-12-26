import { passwordScrypt } from '../security.ts';

export const standardScryptImport = {
  algorithm:'STANDARD_SCRYPT',
  memoryCost:passwordScrypt.N,
  blockSize:passwordScrypt.r,
  parallelization:passwordScrypt.p,
  derivedKeyLength:passwordScrypt.keyLength,
} as const;

export function legacyPasswordImport(record:string) {
  if(!record)return {};
  const fields=/^([a-f\d]{32}):([a-f\d]{128})$/.exec(record);
  if(!fields)throw new Error('Unsupported legacy password hash format.');
  // The legacy verifier uses the stored hex text itself as the UTF-8 salt.
  return {passwordSalt:Buffer.from(fields[1]!,'utf8'),passwordHash:Buffer.from(fields[2]!,'hex')};
}
