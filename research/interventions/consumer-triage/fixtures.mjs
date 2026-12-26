import {tasks as original} from '../typecheck-repairs/projects.mjs';
import {tasks as healthy} from './healthy.mjs';
import {tasks as silent} from './silent.mjs';

export const projects = [...original,...healthy,...silent];
export const tasks = projects.map(t=>t.id);
export const project = id => projects.find(t=>t.id===id);
