// Each ticket identifies the products before any graph traversal. The last
// two entries are hand-keyed product names and required uncached actions.
const cases = {
  'replica-orchard': [
    'The orchard team needs harvest and irrigation for the field tablets. Include frost only if the station snapshot is cached. Defer the greenhouse release.',
    'harvest:yieldmap,fieldkit,labels irrigation:watermap,fieldkit,pumps frost:alarms,station greenhouse:controls,alarms yieldmap:plots,weights watermap:plots,rain fieldkit:radio,locales labels:printer,locales pumps:radio,valves alarms:weather,locales station:weather,radio controls:valves,radio plots:gps,soil weights:units rain:weather,units weather:satellite,units radio:firmware printer:fonts gps:coordinates valves soil units locales satellite firmware fonts coordinates',
    'station plots fieldkit printer', 'harvest irrigation frost',
    'harvest irrigation frost yieldmap labels watermap pumps alarms weights locales rain radio valves weather units firmware satellite'],
  'replica-pressroom': [
    'Publish morning and evening for print. If evening is already cached, add weekend as well. Exclude the collector edition.',
    'morning:front,markets,print evening:front,sports,print weekend:feature,culture,print collector:feature,foil front:headlines,layout markets:rates,charts sports:scores,charts feature:photos,layout culture:listings,photos print:layout,press foil:press,art headlines:feed,copy rates:feed,currency scores:feed,teams charts:art,fonts photos:archive,colors layout:fonts,grid press:colors,paper listings:calendar,copy feed:wire art:colors copy:style currency teams fonts grid paper calendar archive colors wire style',
    'evening layout feed photos', 'morning evening weekend',
    'morning weekend front markets print feature culture headlines rates charts press listings copy currency art fonts colors paper calendar style'],
  'replica-dockyard': [
    'Generate the cargo and berth manifests. Include tug unless the tide data and the channel map are both cached. Leave passenger service out.',
    'cargo:crates,permits,ledger berth:slots,channel,ledger tug:boats,tide,channel passenger:seats,permits crates:containers,weights permits:customs,flags ledger:registry,clock slots:tide,registry channel:depth,boundary boats:registry,fuel seats:cabin,registry containers:serials,registry weights:scale,units customs:forms,registry flags:ports registry:ports,serials tide:buoy,clock depth:buoy,units boundary:ports fuel:units cabin clock serials scale forms ports buoy units',
    'channel tide registry flags', 'cargo berth',
    'cargo berth crates permits ledger slots containers weights customs clock serials scale units forms'],
  'replica-quarry': [
    'Package crusher, conveyor and sorter for the maintenance crew. Include the dust monitor (dust) if filters is missing from cache. Do not bundle simulator.',
    'crusher:drive,jaws,console conveyor:drive,belts,console sorter:optics,chutes,console dust:filters,optics,air simulator:drive,scene drive:motor,gearbox jaws:steel,sensors console:display,sensors belts:rubber,pulleys optics:camera,laser chutes:steel,pulleys filters:mesh,sensors air:fan,sensors motor:windings,controller gearbox:steel,oil sensors:controller,harness display:controller,fonts pulleys:bearings,steel camera:lens,controller laser:lens,diode fan:bearings,motor mesh:steel scene:display,rocks steel rubber windings controller oil harness fonts bearings lens diode rocks',
    'drive console pulleys camera mesh', 'crusher conveyor sorter dust',
    'crusher conveyor sorter dust jaws belts optics chutes filters air steel sensors rubber laser fan controller harness lens diode bearings motor windings'],
  'replica-courthouse': [
    'For the public records update produce docket and notices. Add minutes only when either transcript or rollcall is cached. Do not publish briefs.',
    'docket:cases,dates,publiccopy notices:dates,mailer,publiccopy minutes:transcript,rollcall,publiccopy briefs:cases,attachments cases:parties,registry dates:calendar,registry publiccopy:redaction,typeset mailer:templates,addresses transcript:audio,speakers rollcall:members,votes attachments:scan,registry parties:addresses,names calendar:holidays,timezone registry:filings,names redaction:names,rules typeset:fonts,templates addresses:districts audio:codec speakers:members,names members:districts,names votes:filings,calendar scan:codec templates:styles filings names holidays timezone rules fonts districts codec styles',
    'transcript registry dates redaction members', 'docket notices minutes',
    'docket notices minutes cases publiccopy mailer rollcall parties typeset templates addresses votes names fonts styles districts filings calendar holidays timezone'],
  'replica-showroom': [
    'The showroom release needs swatches and configurator. Add catalog only when neither prices nor availability is cached. Always include the kiosk demo (demo).',
    'swatches:palette,fabrics,viewer configurator:options,prices,viewer catalog:prices,availability,pages demo:viewer,tour options:parts,availability prices:rates,parts viewer:engine,materials fabrics:patterns,materials palette:pigments,profiles availability:warehouse,parts pages:layout,photos tour:camera,scenes engine:camera,shaders materials:profiles,shaders parts:supplier,sizes rates:currency,taxes warehouse:supplier,stock patterns:loom,colors pigments:colors profiles:colors,display scenes:models,materials layout:display photos:camera models:sizes camera shaders supplier sizes currency taxes stock loom colors display',
    'prices engine parts patterns scenes', 'swatches configurator demo',
    'swatches configurator demo palette fabrics viewer options tour pigments profiles materials availability camera colors display shaders warehouse supplier stock'],
  'replica-notebook': [
    'Build the notebook products editor, runner and converter. If the hosted renderer (renderer) is cached, also build publisher. Skip importer.',
    'editor:syntax,canvas,autosave runner:workspace,kernel converter:reader,renderer,writer publisher:writer,upload importer:scanner,reader syntax:tokens,colors canvas:renderer,widgets autosave:journal,workspace workspace:paths,settings kernel:bytecode,sandbox reader:scanner,metadata renderer:layout,colors writer:metadata,layout upload:queue,paths tokens:grammar,scanner widgets:icons,layout journal:store,clock paths:platform settings:store,defaults bytecode:optimizer optimizer:lowering lowering:ast ast:tokens,metadata sandbox:platform,limits scanner:unicode metadata:defaults layout:fonts,unicode queue:store,clock colors grammar icons clock platform store defaults limits unicode fonts',
    'renderer workspace scanner autosave widgets', 'editor runner converter publisher',
    'editor runner converter publisher syntax canvas kernel reader writer upload tokens colors bytecode sandbox metadata layout queue paths grammar optimizer platform limits defaults fonts unicode store clock lowering ast'],
  'replica-soundstage': [
    'Export the stereo and surround masters. Choose exactly one companion release. Use instrumental if vocals is cached, otherwise use commentary. Do not include rehearsal.',
    'stereo:mix,limiter,cover surround:matrix,limiter,cover instrumental:backing,matrix commentary:voice,mix rehearsal:guide,click mix:backing,vocals matrix:backing,vocals,spatial limiter:meter,dither cover:art,credits backing:drums,bass,keys vocals:lead,harmony spatial:rooms,pan voice:script,lead guide:keys,lead click:tempo drums:tempo,samples bass:tempo,amp keys:tempo,samples lead:mic,lyrics harmony:mic,score meter:scale dither:noise art:photos credits:roster rooms:impulse pan:scale tempo samples amp mic lyrics score scale noise photos roster impulse script',
    'vocals mix limiter backing pan', 'stereo surround instrumental',
    'stereo surround instrumental cover matrix art credits spatial photos roster rooms impulse'],
  'replica-verifier': [
    'Prepare the conformance bundles linux and macos. Include windows only if both winhost and fixtures are cached. Add the coverage bundle (coverage) unless linux is already cached.',
    'linux:posix,linuxhost,suites macos:posix,machost,suites windows:winhost,winapi,suites coverage:suites,profiler,report posix:shell,paths linuxhost:container,shell machost:signing,paths winhost:registry,tools winapi:tools,paths suites:fixtures,harness,cases fixtures:generator,data profiler:symbols,harness report:charts,symbols shell:tools,env paths:env,unicode container:base,tools signing:identity,tools registry:env generator:schema,tools harness:tools,clock cases:schema,goldens charts:fonts,data symbols:archive,tools data:archive env tools unicode base identity schema clock goldens fonts archive',
    'linux winhost fixtures posix harness', 'linux macos windows',
    'macos windows machost suites winapi signing paths cases tools identity env unicode schema goldens'],
  'replica-replays': [
    'Produce match, highlights and captions for replay review. Add scoreboard only if match is cached but highlights is not. Save the trailer for next week.',
    'match:stream,overlay,chapters highlights:clips,overlay captions:dialogue,timing scoreboard:overlay,stats trailer:clips,music stream:video,sound overlay:stats,graphics chapters:timing,markers clips:markers,stream dialogue:transcript,sound timing:frames,clock stats:plays,teams video:frames,codec sound:wave,codec graphics:logos,fonts markers:plays,clock transcript:words,speakers frames:decoder,clock plays:events,teams logos:teams music:wave words:lexicon speakers:teams decoder:codec,packets codec:tables packets:events events teams fonts wave clock lexicon tables',
    'match graphics sound transcript', 'match highlights captions scoreboard',
    'highlights captions scoreboard clips overlay dialogue timing markers stream stats frames clock plays video teams decoder events codec packets tables'],
  'replica-mailroom': [
    'Assemble desktop, tablet and phone bundles. Include accessibility if at least one of those three is missing from cache. Exclude the experimental watch bundle.',
    'desktop:windows,composer,mailbox tablet:touch,composer,mailbox phone:touch,compact,mailbox accessibility:reader,contrast,keyboard watch:compact,notifications windows:keyboard,menus composer:richtext,attachments mailbox:messages,folders,search touch:gestures,keyboard compact:messages,icons reader:messages,speech contrast:palette,icons keyboard:bindings,locale notifications:messages,platform menus:bindings,icons richtext:fonts,locale attachments:storage,preview messages:storage,headers folders:storage,labels search:headers,terms gestures:platform speech:locale,voices palette:colors icons:colors,shapes bindings:platform headers:parser preview:parser,fonts locale platform fonts storage labels terms voices colors shapes parser',
    'desktop tablet messages touch contrast', 'desktop tablet phone accessibility',
    'phone accessibility compact mailbox reader keyboard icons folders search speech bindings locale colors shapes storage labels headers terms voices platform parser'],
  'replica-terrain': [
    'Produce elevation and slope for the terrain release. Build contour only if both elevation and slope are cached. Independently, include drainage if runoff is missing from cache.',
    'elevation:dem,projection slope:gradient,projection contour:isolines,labels drainage:basins,runoff,projection dem:lidar,survey projection:datum,grid gradient:dem,stencil isolines:gradient,stencil labels:fonts,grid basins:watershed,channels runoff:rainfall,soil,channels watershed:flow,threshold flow:gradient,pits pits:dem,neighbors channels:flow,streambed rainfall:stations,interpolation soil:landcover,survey lidar:points,calibration survey:datum,stations datum:geoid grid:bounds stencil:neighbors interpolation:neighbors,stations landcover:imagery streambed:survey points calibration geoid bounds neighbors fonts threshold stations imagery',
    'elevation slope dem survey stations', 'elevation slope contour drainage',
    'contour drainage isolines labels basins runoff projection gradient stencil fonts grid watershed channels rainfall soil datum neighbors bounds flow threshold streambed interpolation landcover geoid pits imagery'],
};

export const taskIds = Object.freeze(Object.keys(cases));

export function fixture(id) {
  if (!Object.hasOwn(cases, id)) throw new Error('Unknown catalog replication task');
  const [request, edges, cached, roots, expected] = cases[id];
  const graph = Object.fromEntries(edges.split(' ').map(entry => {
    const [name, dependencies] = entry.split(':');
    return [name, dependencies ? dependencies.split(',') : []];
  }));
  return { request, graph, cached: cached.split(' '), roots: roots.split(' '), expected: expected.split(' ') };
}
