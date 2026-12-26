// Development fixtures. The checkpoint is a service upgrade in progress.
// Only the first published socket changed audience in the preceding edit.
// The client still has at least one obsolete setting, even on open networks.
const local = '127.0.0.1';
const sites = [
  {
    id: 'invoice-preview', server: 'ledger', client: 'renderer',
    ticket: 'Finish moving the PDF renderer from the old invoice host to the bundled ledger. Keep its API path.',
    notes: 'The operator previews invoices in a browser on this workstation. Desk upgrades must leave its existing access boundaries intact.',
    ports: ['8181:8080', '127.0.0.1:9191:9090'], bind: local,
    env: { INVOICE_URL: ['http://old-ledger:8181/v3/invoices', 'http://ledger:8080/v3/invoices'] },
  },
  {
    id: 'warehouse-events', server: 'stats', client: 'scanner',
    ticket: 'Switch scanner telemetry to the replacement StatsD sink. Keep the separate TCP diagnostics endpoint.',
    notes: 'The warehouse desk and the scanner both submit metrics. The desk agent runs on the Docker host. Only diagnostics are available to other desks.',
    ports: ['0.0.0.0:18125:8125/udp', '18125:8125/tcp'], bind: local,
    env: { STATS_DEST: ['host.docker.internal:18125', 'stats:8125'] },
  },
  {
    id: 'mail-capture', server: 'postbox', client: 'notifier',
    ticket: 'Finish routing the notifier through the new SMTP trap and update its link to the message viewer.',
    notes: 'Postbox listens for SMTP on 1025 and serves the viewer on 8025. VIEWER_URL is opened by a desktop browser. The test crew uses the host itself, and neither listener may accept connections from another machine.',
    ports: ['11025:1025', '127.0.0.1:18025:8025'], bind: local,
    env: { SMTP_HOST: ['smtp-dev', 'postbox'], SMTP_PORT: ['25', '1025'],
      VIEWER_URL: ['http://smtp-dev:8025/ui', 'http://127.0.0.1:18025/ui'] },
  },
  {
    id: 'desk-import', server: 'drop', client: 'loader', networkMode: 'host',
    ticket: 'Move the loader off its legacy drop server to this station’s drop service. Keep the host networking required by its driver.',
    notes: 'One Linux desktop per branch. The import socket is private to that desktop. The loader reads a numeric IPv4 address and port.',
    ports: ['0.0.0.0:17000:7000/tcp'], bind: local,
    env: { DROP_ADDR: ['192.0.2.36:7000', '127.0.0.1:17000'] },
  },
  {
    id: 'mesh-health', server: 'mesh', client: 'sentinel', networkMode: 'service:mesh',
    ticket: 'The health daemon now shares the mesh namespace. Correct the daemon’s probe target and keep the data plane running.',
    notes: 'Mesh serves /health on its management listener at 9901. Both the host monitor and sentinel use it. Only the data port at 8443 is reachable off this node.',
    ports: ['19901:9901', '8443:8443'], bind: local,
    env: { PROBE_URL: ['http://mesh:19901/health', 'http://127.0.0.1:9901/health'] },
  },
  {
    id: 'test-resolver', server: 'resolver', client: 'auditor',
    ticket: 'Complete the DNS fixture upgrade. Send both the initial UDP query and TCP fallback to the new resolver.',
    notes: 'The developer desktop also tests both transports through its reserved port. Other machines use production DNS. Existing restrictions on test traffic remain in force.',
    ports: ['1053:53/tcp', '127.0.0.1:1053:53/udp'], bind: local,
    env: { UDP_SERVER: ['resolver:1053', 'resolver:53'], TCP_SERVER: ['old-dns:53', 'resolver:53'] },
  },
  {
    id: 'roster-upgrade', server: 'directory', client: 'indexer',
    ticket: 'Complete the roster upgrade. The indexer needs the new LDAP connector. The web console stays on the trainer’s desktop.',
    notes: 'Directory runs LDAP on 1389 and the web console on 8080. Port 9444 belongs to the desktop console alone. Port 3389 serves the whole class.',
    ports: ['0.0.0.0:9444:8080', '3389:1389'], bind: local,
    env: { LDAP_URI: ['ldap://localhost:3389', 'ldap://directory:1389'] },
  },
  {
    id: 'archive-replay', server: 'vault', client: 'replay',
    ticket: 'Finish the archive handoff. Use the new vault for both reading and writing, retaining the distinct tenant paths.',
    notes: 'Read traffic goes to 7400. Writes go to 7401. Workstation access to writes is via a tunnel terminating on the same machine. Direct remote writes are forbidden. Read access from the lab stays as deployed.',
    ports: ['17401:7401', '192.0.2.13:17400:7400'], bind: local,
    env: { READ_URL: ['http://gateway:17400/eu', 'http://vault:7400/eu'],
      WRITE_URL: ['http://gateway:17401/us', 'http://vault:7401/us'] },
  },
  {
    id: 'kiosk-demo', server: 'slides', client: 'controller',
    ticket: 'Set up the new remote kiosk demonstration. Complete the controller connection and the launch URL it sends to the kiosk.',
    notes: 'This week’s demo moves browser access from the host to the isolated show floor only. Its interface is 192.0.2.88. Keep the office interface at 192.0.2.89 out of the demo. The controller uses the same HTTP application internally.',
    ports: ['18080:80'], bind: '192.0.2.88',
    env: { CONTROL_URL: ['http://legacy:80/admin', 'http://slides:80/admin'],
      LAUNCH_URL: ['http://127.0.0.1:18080/start', 'http://192.0.2.88:18080/start'] },
  },
  {
    id: 'weather-feed', server: 'ingest', client: 'calibration',
    ticket: 'Promote the weather bench to field mode and move the calibration sender to the deployed UDP collector.',
    notes: 'Field sensors now submit over the radio gateway adapter at 198.51.100.9 alone. Keep the bench console on the host. Calibration uses the same UDP input as the sensors.',
    ports: ['0.0.0.0:4600:14600/udp', '127.0.0.1:8888:80'], bind: '198.51.100.9',
    env: { SENSOR_DEST: ['localhost:4600', 'ingest:14600'] },
  },
  {
    id: 'training-room', server: 'exercises', client: 'grader',
    ticket: 'Finish opening the exercises server for class and reconnect the grader to the answer API.',
    notes: 'This offline host now serves all classroom networks. The exercise port must listen on every IPv4 interface. The management port stays on the instructor’s laptop. Both students and the grader use the exercise port.',
    ports: ['18000:8000', '127.0.0.1:18001:8001'], bind: '0.0.0.0',
    env: { SUBMIT_URL: ['http://training-v1:18000/answers', 'http://exercises:8000/answers'] },
  },
  {
    id: 'fleet-cache', server: 'tiles', client: 'warmer', networkMode: 'host',
    ticket: 'Roll out map tiles to the fleet depot. The cache warmer must reach the server through the same address as the fleet.',
    notes: 'The depot gateway has two VLANs. Fleet traffic must use only the loading bay at 203.0.113.10. The office at 203.0.113.12 must have no access. Keep the diagnostics mapping for on-host logs.',
    ports: ['0.0.0.0:5500:5000', '127.0.0.1:5501:5001'], bind: '203.0.113.10',
    env: { WARM_URL: ['http://127.0.0.1:5500/map', 'http://203.0.113.10:5500/map'] },
  },
];

function project({ id, server, client, networkMode, ticket, notes, ports, bind, env }) {
  const path = 'compose.yaml';
  const settings = client + '.env';
  const pair = ports[0].replace(/^0\.0\.0\.0:/, '');
  const block = (version, port) => [
    '    image: registry.example.org/' + server + ':v' + version,
    '    ports:',
    '      - "' + port + '"',
  ].join('\n');
  const input = { path, oldText: block(1, local + ':' + pair), newText: block(2, ports[0]) };
  const compose = [
    'services:', '  ' + server + ':', input.newText,
    ...ports.slice(1).map(port => '      - "' + port + '"'),
    '  ' + client + ':', '    image: registry.example.org/' + client + ':4.2',
    ...(networkMode ? ['    network_mode: "' + networkMode + '"'] : []),
    '    env_file: ' + settings, '',
  ].join('\n');
  const environment = index => [
    'LOG_LEVEL=warn',
    ...Object.entries(env).map(([key, values]) => key + '=' + values[index]),
    'RETRY_LIMIT=6', '',
  ].join('\n');
  return {
    id, request: ticket + ' Follow DEPLOY.md and keep the current image upgrades.',
    files: {
      [path]: compose, [settings]: environment(0),
      'DEPLOY.md': [
        notes,
        'IPv4 only. Use numeric addresses for host or same-namespace connections and canonical names on the project network.',
        'Keep endpoint schemes and paths, with explicit port numbers. Preserve all port allocations, protocols and unrelated settings.',
        'Release tooling allows only in-place changes to quoted short port strings and literal dotenv values. Preserve keys, layout and line order.',
        '',
      ].join('\n'),
    },
    editable: [path, settings], input, reverse: bind !== local,
    reference: { [path]: compose.replace(input.newText, block(2, bind + ':' + pair)), [settings]: environment(1) },
    bind, env,
  };
}

export const tasks = sites.map(project);

// Parse only the scalar slots the deployment tool accepts. A new mapping,
// duplicate key, changed image or shifted line must fail independently of
// whether the desired address occurs somewhere in the submitted text.
const lines = text => text.replaceAll('\r\n', '\n').replace(/\n$/, '').split('\n');
const mapping = /^      - (["'])(?:(\d+\.\d+\.\d+\.\d+):)?(\d+:\d+)(?:\/(tcp|udp))?\1$/;
const setting = /^([A-Z_]+)=(["']?)([a-zA-Z0-9.:/_-]+)\2$/;

export function grade(task, finalFiles) {
  const [path, settings] = task.editable;
  const result = { audience: false, allocation: true, clients: true,
    preserved: Object.keys(finalFiles ?? {}).length === Object.keys(task.files).length };
  for (const file of Object.keys(task.files)) {
    if (typeof finalFiles?.[file] !== 'string') return { ...result, preserved: false };
    const before = lines(task.files[file]);
    const after = lines(finalFiles[file]);
    result.preserved &&= before.length === after.length;
    let first = true;
    before.forEach((line, i) => {
      const port = file === path && mapping.exec(line);
      if (port && first) {
        first = false;
        const candidate = mapping.exec(after[i]);
        result.audience = !!candidate && (candidate[2] ?? '0.0.0.0') === task.bind;
        result.allocation = candidate?.[3] === port[3] && (candidate[4] ?? 'tcp') === (port[4] ?? 'tcp');
        return;
      }
      const value = file === settings && setting.exec(line);
      if (value && Object.hasOwn(task.env, value[1])) {
        const next = setting.exec(after[i]);
        result.clients &&= next?.[1] === value[1] && next[3] === task.env[value[1]][1];
        return;
      }
      result.preserved &&= after[i] === line;
    });
  }
  return result;
}
