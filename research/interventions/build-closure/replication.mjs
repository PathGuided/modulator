// Explicit dependency lists and independently keyed final action sets.
// A dash denotes an empty cache. A target without prerequisites has no suffix.
const cases = {
  'replica-static': [
    'Ship the public site and docs. Leave the admin application out.',
    'site:client,assets docs:pages,styles admin:client,editor client:bundle,styles pages:api,markdown api:schema bundle:parser,shim styles:theme assets:icons,theme editor:parser theme icons shim schema parser markdown',
    'styles api', 'site docs', 'site docs client assets pages bundle markdown parser shim icons theme'],
  'replica-agent': [
    'For Linux we need the agent and console but no bundled examples.',
    'agent:wire,probe,log console:client,log examples:probe,client client:wire,ui ui:theme wire:types,codec types:schema codec:tables probe:kernel,types log:clock kernel:headers theme headers schema clock tables',
    'wire log', 'agent console', 'agent console probe kernel types schema headers client ui theme'],
  'replica-gallery': [
    'Release both desktop variants (mac and win). Defer the mobile app.',
    'mac:core,cocoa,preview win:core,winui,preview mobile:core,touch preview:images,core core:filters,db filters:simd,codec images:codec,reader db:driver winui:resources cocoa:resources resources reader driver touch simd codec',
    'core winui', 'mac win', 'mac win cocoa preview resources images codec reader'],
  'replica-warehouse': [
    'Generate the daily and weekly dashboards. The monthly dashboard and raw dump are out of scope.',
    'daily:rollup,charts weekly:rollup,cohorts monthly:cohorts,history dump:store rollup:store,sql store:drivers,schemas sql:parser,schemas cohorts:store,calendar charts:layout,calendar history:calendar drivers schemas parser calendar layout',
    'store calendar', 'daily weekly', 'daily weekly rollup charts cohorts sql parser schemas layout'],
  'replica-sdk': [
    'Publish the two native SDKs, ios and android, together with the sample. Skip the web variant.',
    'ios:swift,base android:kotlin,base web:typescript,base sample:kotlin,assets base:auth,transport swift:generator kotlin:generator generator:spec,formatter transport:http,types auth:types assets:icons,styles types:spec icons styles http spec formatter typescript',
    'ios generator http', 'ios android sample', 'android sample kotlin assets icons styles base auth transport types spec'],
  'replica-worker': [
    'Build the queue worker and the scheduler. Include the audit report only if the scheduler is cached.',
    'worker:queue,runtime scheduler:calendar,queue report:metrics,export queue:events,storage events:codec,runtime storage:driver,pool runtime:config,clock calendar:clock metrics:events export:codec driver pool config clock codec',
    'scheduler runtime pool', 'worker scheduler report', 'worker report queue events storage driver metrics export codec'],
  'replica-media': [
    'For this job build video and audio. Do not package any standalone player or fonts.',
    'video:frames,encoder audio:samples,encoder player:frames,fonts frames:decoder,color samples:decoder,resample encoder:tables,simd decoder:tables,reader color:profiles resample:filters tables:spec simd:cpu filters profiles cpu fonts reader spec',
    'frames tables', 'video audio', 'video audio encoder simd cpu samples decoder resample reader filters'],
  'replica-commerce': [
    'Ship storefront and checkout. Also ship receipts unless checkout is cached.',
    'storefront:catalog,web checkout:cart,payments,web receipts:payments,mailer cart:catalog,totals totals:tax catalog:data,search web:assets,theme payments:gateway,tax mailer:templates gateway:wire assets:icons data search tax theme templates wire icons',
    'catalog web payments', 'storefront checkout receipts', 'storefront checkout receipts cart totals tax mailer templates'],
  'replica-transit': [
    'Build trip planning (plan) and the live map (map), excluding the simulator.',
    'plan:routes,fares map:tiles,routes,location simulator:routes,scenarios routes:graph,times fares:zones,currency graph:zones,stops tiles:styles,geometry geometry:zones location:geo,times times:clock zones:boundaries scenarios styles stops currency clock geo boundaries',
    'routes geometry currency', 'plan map', 'plan map fares zones boundaries tiles styles location geo times clock'],
  'replica-compiler': [
    'Prepare cli and server for release. Include lint only when parser is not cached.',
    'cli:frontend,emit server:frontend,rpc lint:frontend,rules frontend:parser,types parser:lexer,grammar lexer:tables types:names,arena emit:ir,format ir:arena,names rpc:format,wire wire:grammar format:tables rules names tables grammar arena',
    'parser ir', 'cli server', 'cli server frontend emit rpc types names arena format wire grammar tables'],
  'replica-audit': [
    'Publish activity and incident summaries. Include the archive unless both summaries are cached.',
    'activity:index,timeline incident:index,alerts archive:export,index alerts:rules,mail timeline:events,clock index:events,search events:parser,wire export:wire,sign mail:templates search:terms rules:parser templates terms parser wire clock sign',
    'activity index mail', 'activity incident archive', 'incident archive alerts rules parser export wire sign'],
  'replica-training': [
    'Produce the exercises and solutions for print. Keep the interactive sandbox disabled.',
    'exercises:layout,questions solutions:layout,answers sandbox:runtime,questions layout:styles,fonts questions:figures,quiz answers:quiz,proof figures:renderer,fonts proof:renderer,math renderer:styles,shapes quiz:bank styles:palette fonts palette bank shapes math runtime',
    'layout quiz figures', 'exercises solutions', 'exercises solutions questions answers proof renderer math styles shapes palette'],
};

export const taskIds = Object.keys(cases);
export function fixture(id) {
  const [request, edges, cached, roots, expected] = cases[id];
  const graph = Object.fromEntries(edges.split(' ').map(s => {
    const [name, deps] = s.split(':');
    return [name, deps ? deps.split(',') : []];
  }));
  return { request, graph, cached: cached.split(' '), roots: roots.split(' '), expected: expected.split(' ') };
}
