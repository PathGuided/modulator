import assert from 'node:assert/strict';
import { arms,present } from './encode.mjs';
import { deliver } from '../compiler-source/adapter.mjs';

function unpack(packet) {
  const [status,info,...lines] = packet.split('\n');
  const count = Number(/^\[options (\d+)\]$/.exec(info)?.[1]);
  if (!(count>0 && count<120)) return {};
  const defs = new Map();
  for (let j=1;j<=count;j++) {
    const line = lines.shift();
    if (!line?.startsWith('[opt'+j+'] = ')) return {};
    defs.set('[opt'+j+']',line.slice(line.indexOf(' = ')+3));
  }
  return {status,lines,raw:lines.join('\n').replace(/\[opt\d+\]/g,tag => defs.get(tag) ?? tag)};
}

export function complete(packet,raw,{visible,route}) {
  if (packet === visible) return packet === raw;
  if (route !== 'compact' || Buffer.byteLength(packet)>8192 ||
      Buffer.byteLength(packet)>=Buffer.byteLength(visible) || packet.split('\n').length>120) return false;
  const expanded = unpack(packet);
  if (expanded.raw !== raw || expanded.status !== visible.split('\n')[0]) return false;
  // Each diagnostic, divider, filename and other non-command row must remain literal.
  return raw.split('\n').every((line,i) => expanded.lines[i] === line ||
    (/^(cc|clang|gcc) /.test(line) && / (?:-c|-fsyntax-only) /.test(line) &&
      expanded.lines[i].endsWith(line.slice(line.search(/ (?:-c|-fsyntax-only) /)))));
}

export async function compare(reports) {
  const deliveries = [];
  for (const {raw,status} of reports) {
    deliveries.push(await deliver(raw,!!status,status?'make -k':'cat build.log'));
  }
  return reports.map(({raw,cause,headline},i) => {
    const delivery = deliveries[i];
    const result = {size:Buffer.byteLength(raw),route:delivery.route,arms:{}};
    for (const arm of arms) {
      const packet = present(raw,delivery,arm);
      const pass = complete(packet,raw,delivery);
      assert.ok(packet === delivery.visible || pass,'Lossy rewrite or budget breach');
      const readable = packet === delivery.visible ? packet : unpack(packet).raw;
      const pair = cause ? Number(readable.includes(cause) && readable.includes(headline)) : null;
      const header = headline ? Number(readable.includes(headline)) : null;
      const bytes = delivery.route === 'stored' ? null : Buffer.byteLength(packet);
      const first = packet.search(/\berror: /);
      const beforeError = first < 0 ? null : Buffer.byteLength(packet.slice(0,first));
      result.arms[arm] = {beforeError,mark:pass?'P':'F',bytes,pair,header};
    }
    return result;
  });
}
