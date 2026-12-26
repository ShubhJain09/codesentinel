import {parsePhoneNumberFromString,type CountryCode} from 'libphonenumber-js/max';

export function parseValidPhone(input:unknown,country:CountryCode) {
  if(typeof input!=='string'||input.length>40||!/^[+\d().\s-]+$/.test(input))return;
  const phone=parsePhoneNumberFromString(input,{defaultCountry:country,extract:false});
  return phone?.isValid()?phone:undefined;
}
