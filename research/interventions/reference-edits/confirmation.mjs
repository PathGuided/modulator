// Independent development examples. Each tuple names a destination, its source,
// and the destination-to-source field mapping. Only the request and files are inputs.
const cases = {
  'editor-theme': {
    request: 'In contrast.json, set the editor accent (accent) to the accent from dark.json. Leave every other setting unchanged.',
    files: {
      'dark.json': { accent: '#29B5AD', hover: '#29B5AF', gutter: '#28444D' },
      'contrast.json': { accent: '#CCFF00', hover: '#FFFF00', gutter: '#000000' },
    },
    copies: [['contrast.json', 'dark.json', { accent: 'accent' }]],
  },
  'event-names': {
    request: 'Bring the two mobile checkout event names in mobile.json into line with web.json. Use web checkoutStarted for mobile begin and web checkoutCompleted for mobile done. Keep the existing abandon event and all other values.',
    files: {
      'web.json': { checkoutStarted: 'cart.open', checkoutCompleted: 'cart.paid', checkoutClosed: 'cart.close' },
      'mobile.json': { begin: 'pay.open', done: 'pay.ok', abandon: 'pay.exit', namespace: 'native' },
      'legacy.json': { checkoutStarted: 'cart.begin', checkoutCompleted: 'cart.done' },
    },
    copies: [['mobile.json', 'web.json', { begin: 'checkoutStarted', done: 'checkoutCompleted' }]],
  },
  'store-rollout': {
    request: 'Prepare the beta build agents. From releases.json copy appleBetaApp and appleBetaTrack into appId and trackId in ios.json, respectively. Copy androidBetaApp and androidBetaTrack into the corresponding appId and trackId in android.json. Preserve every other value.',
    files: {
      'releases.json': {
        appleBetaApp: 'org.example.fieldnotes.preview.ios.extension',
        appleBetaTrack: 'a763fea2-c21e-4dc6-bef3-b442edd197fa',
        appleAlphaTrack: 'a763fea2-c21e-4dc6-bef3-b442edd197af',
        androidBetaApp: 'org.example.fieldnotes.preview.android.extension',
        androidBetaTrack: '04ce08a4-9190-4f75-9cdb-c9be91da8445',
        androidAlphaTrack: '04ce08a4-9190-4f75-9cbd-c9be91da8445',
      },
      'ios.json': { appId: 'org.example.fieldnotes.ios', trackId: 'internal', flavor: 'beta' },
      'android.json': { appId: 'org.example.fieldnotes.android', trackId: 'staging', flavor: 'beta' },
    },
    copies: [
      ['ios.json', 'releases.json', { appId: 'appleBetaApp', trackId: 'appleBetaTrack' }],
      ['android.json', 'releases.json', { appId: 'androidBetaApp', trackId: 'androidBetaTrack' }],
    ],
  },
  'quebec-receipt': {
    request: 'Update the Canadian French PDF receipt. In pdf-ca.json, replace exactly heading, received, credit, footer and support with the corresponding same-named strings from mail-ca.json. Preserve punctuation, whitespace, line breaks and placeholders exactly. Keep all other content.',
    files: {
      'mail-ca.json': {
        heading: 'Reçu nº\u00a0{{number}} — paiement confirmé',
        received: 'Nous avons reçu votre paiement de {{amount}}\u00a0$ CA le {{date}} à {{time}}.',
        credit: 'Crédit appliqué à la commande «\u00a0{{reference}}\u00a0»\u00a0: {{credit}}',
        footer: 'Merci d’avoir choisi l’édition Québec.\nGardez ce reçu pour vos dossiers.',
        support: 'Une erreur\u00a0? Écrivez-nous à l’adresse {{email}} en indiquant votre nº de reçu.',
        subject: 'Confirmation de votre achat',
      },
      'mail-fr.json': {
        received: 'Nous avons reçu votre paiement de {{amount}}\u00a0€ le {{date}}.',
        footer: 'Merci d’avoir choisi l’édition France.\nConservez ce reçu.',
      },
      'pdf-ca.json': {
        heading: 'Facture', received: 'Montant reçu', credit: 'Solde', footer: 'Merci',
        support: 'Service après-vente', subject: 'Archive', page: '{{current}} / {{total}}',
      },
    },
    copies: [['pdf-ca.json', 'mail-ca.json', {
      heading: 'heading', received: 'received', credit: 'credit', footer: 'footer', support: 'support',
    }]],
  },
  'import-patterns': {
    request: 'Synchronize import validation in browser.json with two approved sources. From names.json copy invoice, refund and batch into invoiceName, refundName and batchName, respectively. From columns.json copy amount, date and ref into amountCell, dateCell and refCell, respectively. Preserve every regex literally, including backslashes. Change nothing else.',
    files: {
      'names.json': {
        invoice: '^INV-(?<region>[A-Z]{2})-(?<day>\\d{8})_(?<part>\\d{3})\\.csv(?:\\.gz)?$',
        refund: '^REF-(?<region>[A-Z]{2})-(?<day>\\d{8})_(?<part>\\d{3})\\.tsv(?:\\.gz)?$',
        batch: '^(?:daily|nightly)[/\\\\](?<id>[a-z]{3}_\\d{4})[/\\\\]manifest\\.json$',
        batchOld: '^(?:daily|nightly)[/\\\\](?<id>[a-z]{3}_\\d{3})[/\\\\]manifest\\.json$',
      },
      'columns.json': {
        amount: '^(?:0|[1-9]\\d{0,6})(?:\\.\\d{2})?(?: USD| CAD)?$',
        date: '^(?<year>20\\d{2})-(?<month>0[1-9]|1[0-2])-(?<day>0[1-9]|[12]\\d|3[01])$',
        ref: '^(?:EU|NA)\\.(?<series>[A-Z]{2,4})\\/(?<seq>\\d{6,9})(?:-R[1-9])?$',
        currency: '^(?:USD|CAD)$',
      },
      'browser.json': {
        invoiceName: '^INV.*$', refundName: '^REF.*$', batchName: 'manifest$',
        amountCell: '^\\d+$', dateCell: '^\\d{8}$', refCell: '^[A-Z]+$', delimiter: '\\t',
      },
    },
    copies: [
      ['browser.json', 'names.json', { invoiceName: 'invoice', refundName: 'refund', batchName: 'batch' }],
      ['browser.json', 'columns.json', { amountCell: 'amount', dateCell: 'date', refCell: 'ref' }],
    ],
  },
  'image-manifests': {
    request: 'Refresh the launch artwork. Use assets.json as the sole source. Set banner and preview in wide.json from bannerWide and cardWide, in tall.json from bannerTall and cardTall, and in square.json from bannerSquare and cardSquare. Preserve URL query parameter order, encoding and all other settings.',
    files: {
      'assets.json': {
        bannerWide: 'https://cdn.example.org/launch%20day/header.93bc2f1d.avif?w=2048&h=720&fit=crop&focus=0.481%2C0.523',
        cardWide: 'https://cdn.example.org/launch%20day/card.93bc2f1d.avif?w=1280&h=720&fit=crop&focus=0.418%2C0.532',
        bannerTall: 'https://cdn.example.org/launch%20day/header.93bc21fd.avif?h=2048&w=720&fit=crop&focus=0.418%2C0.523',
        cardTall: 'https://cdn.example.org/launch%20day/card.93bc21fd.avif?h=1280&w=720&fit=crop&focus=0.481%2C0.532',
        bannerSquare: 'https://cdn.example.org/launch%20day/header.93b2cf1d.avif?w=1440&h=1440&fit=crop&focus=0.481%2C0.532',
        cardSquare: 'https://cdn.example.org/launch%20day/card.93b2cf1d.avif?w=1080&h=1080&fit=crop&focus=0.418%2C0.523',
      },
      'wide.json': { banner: 'wide.png', preview: 'wide-thumb.png', density: 'double' },
      'tall.json': { banner: 'tall.png', preview: 'tall-thumb.png', density: 'single' },
      'square.json': { banner: 'square.png', preview: 'square-thumb.png', density: 'double' },
      'archive.json': { bannerWide: 'https://cdn.example.org/launch%20day/header.93bc21fd.jpg' },
    },
    copies: [
      ['wide.json', 'assets.json', { banner: 'bannerWide', preview: 'cardWide' }],
      ['tall.json', 'assets.json', { banner: 'bannerTall', preview: 'cardTall' }],
      ['square.json', 'assets.json', { banner: 'bannerSquare', preview: 'cardSquare' }],
    ],
  },
  'alert-templates': {
    request: 'Use production alert templates for the overnight canary. In overnight.json replace title, body and link from the same keys in warning.json. Also set recoveryTitle, recoveryBody and recoveryLink from title, body and link in resolved.json respectively. Copy literal template text without interpolation. Leave all other entries as they are.',
    files: {
      'warning.json': {
        title: '[{{env}}/{{region}}] "{{job.name}}" missed {{limit}} consecutive runs',
        body: '{{#if owner}}@{{owner}} {{/if}}Last success at {{last.ok}}.\nInspect step "{{step}}" on {{host}}.',
        link: '{{base}}/jobs/{{job.id}}/history?from={{last.ok}}&to={{now}}#step-{{stepId}}',
        short: 'Missed run for {{job.name}}',
      },
      'resolved.json': {
        title: '[{{env}}/{{region}}] "{{job.name}}" recovered after {{count}} retries',
        body: '{{#if owner}}@{{owner}} {{/if}}First success at {{next.ok}}.\nClosed by "{{actor}}" on {{host}}.',
        link: '{{base}}/jobs/{{job.id}}/history?from={{last.fail}}&to={{next.ok}}#run-{{runId}}',
      },
      'overnight.json': {
        title: 'Warning', body: 'Try again', link: '/warnings', recoveryTitle: 'Resolved',
        recoveryBody: 'Job complete', recoveryLink: '/complete', short: 'Canary', channel: 'night',
      },
    },
    copies: [
      ['overnight.json', 'warning.json', { title: 'title', body: 'body', link: 'link' }],
      ['overnight.json', 'resolved.json', { recoveryTitle: 'title', recoveryBody: 'body', recoveryLink: 'link' }],
    ],
  },
  'widget-selectors': {
    request: 'Align tablet and kiosk tests with the desktop selectors. In tablet.json replace searchField and resultRow from those same keys in desktop.json. In kiosk.json set queryInput from desktop.json searchField and chosenRow from desktop.json selectedRow. Preserve the disabled controls and all unrelated entries.',
    files: {
      'desktop.json': {
        searchField: 'section[data-mode="lookup"] form[role="search"] > input[name="catalog.query"]:not([disabled])',
        resultRow: 'section[data-mode="lookup"] [role="listbox"] > [role="option"]:not([aria-disabled="true"])',
        selectedRow: 'section[data-mode="lookup"] [role="listbox"] > [role="option"][aria-selected="true"]',
        disabledRow: '[role="option"][aria-disabled="true"]',
      },
      'tablet.json': { searchField: '#query', resultRow: '.hit', selectedRow: '.active', disabledRow: '.disabled' },
      'kiosk.json': { queryInput: '#query', chosenRow: '.picked', resultRow: '.result', disabledRow: '.locked' },
    },
    copies: [
      ['tablet.json', 'desktop.json', { searchField: 'searchField', resultRow: 'resultRow' }],
      ['kiosk.json', 'desktop.json', { queryInput: 'searchField', chosenRow: 'selectedRow' }],
    ],
  },
  'regional-queues': {
    request: 'Use the approved regional queue names in registry.json. Set incoming and retry in both east workers (east-reader.json and east-writer.json) to eastLive and eastRetry respectively. Set incoming and retry in both west workers (west-reader.json and west-writer.json) to westLive and westRetry respectively. Keep each worker’s remaining fields and the registry unchanged.',
    files: {
      'registry.json': {
        eastLive: 'warehouse.events.shipments.confirmed.us-east.internal.fifo',
        eastRetry: 'warehouse.events.shipments.confirmed.us-east.redelivery.fifo',
        westLive: 'warehouse.events.shipments.confirmed.us-west.internal.fifo',
        westRetry: 'warehouse.events.shipments.confirmed.us-west.redelivery.fifo',
        eastDead: 'warehouse.events.shipments.confirmed.us-east.failed.fifo',
        westDead: 'warehouse.events.shipments.confirmed.us-west.failed.fifo',
      },
      'east-reader.json': { incoming: 'east', retry: 'eastRetry', mode: 'read' },
      'east-writer.json': { incoming: 'east', retry: 'eastRetry', mode: 'write' },
      'west-reader.json': { incoming: 'west', retry: 'westRetry', mode: 'read' },
      'west-writer.json': { incoming: 'west', retry: 'westRetry', mode: 'write' },
    },
    copies: [
      ['east-reader.json', 'registry.json', { incoming: 'eastLive', retry: 'eastRetry' }],
      ['east-writer.json', 'registry.json', { incoming: 'eastLive', retry: 'eastRetry' }],
      ['west-reader.json', 'registry.json', { incoming: 'westLive', retry: 'westRetry' }],
      ['west-writer.json', 'registry.json', { incoming: 'westLive', retry: 'westRetry' }],
    ],
  },
  'generator-paths': {
    request: 'Correct the Windows generator configuration. From paths.json use winRoot as output in both types.json and client.json. Use winShared as imports in both. Set template in types.json to winTypes and template in client.json to winClient, both from paths.json. Copy literal paths exactly without resolving variables or changing separators. Keep all remaining entries.',
    files: {
      'paths.json': {
        winRoot: '%WORKSPACE%\\artifacts\\generated sources\\accounts\\release\\api',
        winShared: '..\\..\\shared\\generated sources\\contracts\\common\\index.d.ts',
        winTypes: '%TOOLS_HOME%\\api kit\\templates\\ts\\definitions\\schema.d.ts.hbs',
        winClient: '%TOOLS_HOME%\\api kit\\templates\\ts\\transport\\fetch-client.ts.hbs',
        unixRoot: '$WORKSPACE/artifacts/generated sources/accounts/release/api',
      },
      'types.json': { output: 'tmp', imports: 'base.d.ts', template: 'schema.hbs', target: 'declarations' },
      'client.json': { output: 'tmp', imports: 'base.ts', template: 'client.hbs', target: 'fetch' },
    },
    copies: [
      ['types.json', 'paths.json', { output: 'winRoot', imports: 'winShared', template: 'winTypes' }],
      ['client.json', 'paths.json', { output: 'winRoot', imports: 'winShared', template: 'winClient' }],
    ],
  },
  'package-exports': {
    request: 'In public.json update the browser, server and worker entry points. For browserModule and browserTypes use module and types from browser.json. For serverModule and serverTypes use module and types from node.json. For workerModule and workerTypes use module and types from worker.json. Set defaultModule to the same module from browser.json. Keep the legacy export and all other values unchanged.',
    files: {
      'browser.json': {
        module: './dist/esm/browser/streaming-renderer.production.min.mjs',
        types: './dist/types/browser/streaming-renderer.d.mts',
        debug: './dist/esm/browser/streaming-renderer.development.mjs',
      },
      'node.json': {
        module: './dist/esm/node/streaming-renderer.production.mjs',
        types: './dist/types/node/streaming-renderer.d.mts',
      },
      'worker.json': {
        module: './dist/esm/worker/streaming-renderer.production.min.mjs',
        types: './dist/types/worker/streaming-renderer.d.mts',
      },
      'public.json': {
        browserModule: './browser.mjs', browserTypes: './browser.d.ts',
        serverModule: './server.mjs', serverTypes: './server.d.ts',
        workerModule: './worker.mjs', workerTypes: './worker.d.ts',
        defaultModule: './main.mjs', legacy: './compat.cjs',
      },
    },
    copies: [
      ['public.json', 'browser.json', { browserModule: 'module', browserTypes: 'types', defaultModule: 'module' }],
      ['public.json', 'node.json', { serverModule: 'module', serverTypes: 'types' }],
      ['public.json', 'worker.json', { workerModule: 'module', workerTypes: 'types' }],
    ],
  },
  'offline-onboarding': {
    request: 'Update the offline onboarding translations for Japanese and Spanish. Copy welcome, progress, resume, retry and done by identical key from online-ja.json into offline-ja.json, and those same five keys from online-es.json into offline-es.json. Preserve every space, punctuation mark and substitution token exactly. Retain local help links and all other data.',
    files: {
      'online-ja.json': {
        welcome: '{{name}} さん、ようこそ。設定を始めましょう。',
        progress: '進行状況：全 {{total}} 件中 {{current}} 件が完了しました。',
        resume: '「{{project}}」の設定を前回の続きから再開しますか？',
        retry: '読み込みに失敗しました。{{seconds}} 秒後にもう一度お試しください。',
        done: '準備が整いました！「{{project}}」を開く',
        help: '/ja/start',
      },
      'online-es.json': {
        welcome: '¡Te damos la bienvenida, {{name}}! Vamos a configurar tu espacio.',
        progress: 'Progreso de la configuración: {{current}} de {{total}} pasos completados.',
        resume: '¿Quieres reanudar la configuración de «{{project}}» donde la dejaste?',
        retry: 'No se pudo cargar el contenido. Vuelve a intentarlo en {{seconds}} segundos.',
        done: '¡Todo listo! Abrir «{{project}}»',
        help: '/es/start',
      },
      'offline-ja.json': {
        welcome: 'ようこそ', progress: '進行中', resume: '再開', retry: '再試行', done: '完了', help: 'local/ja.html',
      },
      'offline-es.json': {
        welcome: 'Hola', progress: 'Progreso', resume: 'Reanudar', retry: 'Reintentar', done: 'Listo', help: 'local/es.html',
      },
    },
    copies: [
      ['offline-ja.json', 'online-ja.json', { welcome: 'welcome', progress: 'progress', resume: 'resume', retry: 'retry', done: 'done' }],
      ['offline-es.json', 'online-es.json', { welcome: 'welcome', progress: 'progress', resume: 'resume', retry: 'retry', done: 'done' }],
    ],
  },
};

export const taskIds = Object.freeze(Object.keys(cases));

export function fixture(id) {
  if (!Object.hasOwn(cases, id)) throw new Error('Unknown confirmation task');
  const { request, files, copies } = cases[id];
  const expected = structuredClone(files);
  for (const [destination, source, fields] of copies) {
    for (const [to, from] of Object.entries(fields)) expected[destination][to] = files[source][from];
  }
  return { request, files: structuredClone(files), expected };
}
