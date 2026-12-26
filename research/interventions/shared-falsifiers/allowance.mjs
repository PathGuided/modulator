import {readFileSync} from 'node:fs';
export {routes,blocks,prompt,grade,tasks} from './screen.mjs';
export const read=name=>JSON.parse(readFileSync(new URL('./trials/allowance/'+name+'.json',import.meta.url)));
