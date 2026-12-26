import {readFileSync} from 'node:fs';
import {prompt as review} from '../consumer-triage/screen.mjs';
export {tasks,grade} from '../consumer-triage/screen.mjs';
export const read = (id,name) => JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));
export const prompt = id => review(id,'direct');
