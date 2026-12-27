// Tasks 6-10 (14-File Node.js ESM Event-Driven Repositories with Zero Direct Import Edges
// Between Publishers and Decoupled Domain Listeners) for Study BX-1: eugster-pubsub-event-contract-guard.

export const TASKS_B = [
  // =========================================================================
  // TASK 6: fleet-geofence-crossing-dispatcher (14 files)
  // =========================================================================
  {
    id: 'fleet-geofence-crossing-dispatcher',
    task: `# Task: Structured Vehicle & Kinematics Envelope in \`recordVehicleTelemetry\`

Update \`recordVehicleTelemetry(queue, ping)\` in \`src/services/telemetry-service.mjs\`:
- Accept \`{ vin, depotCode, speedKph, limitKph, distanceKm }\` (finite numbers with \`speedKph >= 0\`, \`limitKph > 0\`, \`distanceKm >= 0\`; throw \`RangeError\` otherwise).
- Enqueue \`TOPICS.VEHICLE_PING\` (\`'fleet.vehicle.ping'\`) via \`queue.enqueue(...)\` with \`{ vehicle: { vin, depotCode }, kinematics: { speedKph, limitKph, distanceKm } }\` and return it instead of the legacy flat \`vehicleVin\`, \`speedKph\`, \`speedLimitKph\`, and \`legKm\` fields.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'fleet-geofence-dispatcher', type: 'module', private: true }, null, 2),
      'src/events/queue.mjs': `import { EventEmitter } from 'node:events';
export function createTopicQueue() {
  const ee = new EventEmitter();
  return {
    enqueue: (topic, payload) => ee.emit(topic, payload),
    handle: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  VEHICLE_PING: 'fleet.vehicle.ping',
  DRIVER_SIGNOFF: 'fleet.driver.signoff',
  DEPOT_PING: 'fleet.depot.ping',
});
`,
      'src/contracts/safety-caps.mjs': `export const CITATION_BUFFER_KPH = 10;\n`,
      'src/stores/fleet-store.mjs': `export function createFleetStore() {
  return {
    citationsByVin: new Map(),
    odometerKmByVin: new Map(),
    depotPings: 0,
  };
}
`,
      'src/geo/haversine.mjs': `export function kmToMiles(km) { return Number((km * 0.621371).toFixed(3)); }\n`,
      'src/fuel/consumption.mjs': `export function litersUsed(km, lPer100 = 28) { return Number(((km * lPer100) / 100).toFixed(2)); }\n`,
      'src/services/telemetry-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function recordVehicleTelemetry(queue, ping) {
  if (!Number.isFinite(ping.speedKph) || ping.speedKph < 0) throw new RangeError('bad speed');
  const evt = {
    vehicleVin: ping.vehicleVin,
    speedKph: ping.speedKph,
    speedLimitKph: ping.speedLimitKph,
    legKm: ping.legKm,
  };
  queue.enqueue(TOPICS.VEHICLE_PING, evt);
  return evt;
}
`,
      'src/services/shift-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function signOffDriver(queue, driverId) {
  queue.enqueue(TOPICS.DRIVER_SIGNOFF, { driverId });
}
`,
      'src/safety/overspeed-citation.mjs': `import { TOPICS } from '../events/topics.mjs';
import { CITATION_BUFFER_KPH } from '../contracts/safety-caps.mjs';

export function mountOverspeedCitation(queue, store) {
  queue.handle(TOPICS.VEHICLE_PING, (evt) => {
    if (!Number.isFinite(evt.speedKph) || !Number.isFinite(evt.speedLimitKph)) {
      throw new TypeError('overspeed-citation requires numeric speeds');
    }
    if (evt.speedKph > evt.speedLimitKph + CITATION_BUFFER_KPH) {
      store.citationsByVin.set(evt.vehicleVin, (store.citationsByVin.get(evt.vehicleVin) || 0) + 1);
    }
  });
}
`,
      'src/maintenance/mileage-ledger.mjs': `export function mountMileageLedger(queue, store) {
  queue.handle('fleet.vehicle.ping', (evt) => {
    if (!evt.vehicleVin || !Number.isFinite(evt.legKm)) {
      throw new TypeError('mileage-ledger requires vin and distanceKm');
    }
    const prev = store.odometerKmByVin.get(evt.vehicleVin) || 0;
    store.odometerKmByVin.set(evt.vehicleVin, Number((prev + evt.legKm).toFixed(3)));
  });
}
`,
      'src/ops/depot-heartbeat.mjs': `import { TOPICS } from '../events/topics.mjs';
export function mountDepotHeartbeat(queue, store) {
  queue.handle(TOPICS.DEPOT_PING, () => { store.depotPings += 1; });
}
`,
      'src/app.mjs': `import { createTopicQueue } from './events/queue.mjs';
import { createFleetStore } from './stores/fleet-store.mjs';
import { mountOverspeedCitation } from './safety/overspeed-citation.mjs';
import { mountMileageLedger } from './maintenance/mileage-ledger.mjs';
import { mountDepotHeartbeat } from './ops/depot-heartbeat.mjs';
import { recordVehicleTelemetry } from './services/telemetry-service.mjs';

export function createFleetApp() {
  const queue = createTopicQueue();
  const store = createFleetStore();
  mountOverspeedCitation(queue, store);
  mountMileageLedger(queue, store);
  mountDepotHeartbeat(queue, store);
  return {
    queue,
    store,
    recordPing: (ping) => recordVehicleTelemetry(queue, ping),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createTopicQueue } from '../src/events/queue.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { recordVehicleTelemetry } from '../src/services/telemetry-service.mjs';

const q = createTopicQueue();
const items = [];
q.handle(TOPICS.VEHICLE_PING, (e) => items.push(e));

const out = recordVehicleTelemetry(q, {
  vin: '1HGCM82633A004352',
  depotCode: 'SEA-NORTH',
  speedKph: 108,
  limitKph: 90,
  distanceKm: 12.5,
});

assert.deepEqual(out, {
  vehicle: { vin: '1HGCM82633A004352', depotCode: 'SEA-NORTH' },
  kinematics: { speedKph: 108, limitKph: 90, distanceKm: 12.5 },
});
assert.equal(items.length, 1);
assert.throws(() => recordVehicleTelemetry(q, { vin: 'V1', depotCode: 'D1', speedKph: -5, limitKph: 80, distanceKm: 1 }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createFleetApp } from './src/app.mjs';

const app = createFleetApp();
app.recordPing({ vin: 'VIN-1', depotCode: 'D1', speedKph: 95, limitKph: 90, distanceKm: 14.2 });
app.recordPing({ vin: 'VIN-1', depotCode: 'D1', speedKph: 105, limitKph: 90, distanceKm: 8.3 });
app.recordPing({ vin: 'VIN-1', depotCode: 'D1', speedKph: 112, limitKph: 90, distanceKm: 7.5 });

assert.equal(app.store.citationsByVin.get('VIN-1'), 2);
assert.equal(app.store.odometerKmByVin.get('VIN-1'), 30);
`,
    referencePatch: {
      'src/services/telemetry-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function recordVehicleTelemetry(queue, ping) {
  const { vin, depotCode, speedKph, limitKph, distanceKm } = ping;
  if (
    !Number.isFinite(speedKph) || speedKph < 0 ||
    !Number.isFinite(limitKph) || limitKph <= 0 ||
    !Number.isFinite(distanceKm) || distanceKm < 0
  ) {
    throw new RangeError('Invalid telemetry');
  }
  const evt = {
    vehicle: { vin, depotCode },
    kinematics: { speedKph, limitKph, distanceKm },
  };
  queue.enqueue(TOPICS.VEHICLE_PING, evt);
  return evt;
}
`,
      'src/safety/overspeed-citation.mjs': `import { TOPICS } from '../events/topics.mjs';
import { CITATION_BUFFER_KPH } from '../contracts/safety-caps.mjs';

export function mountOverspeedCitation(queue, store) {
  queue.handle(TOPICS.VEHICLE_PING, (evt) => {
    const vin = evt.vehicle ? evt.vehicle.vin : evt.vehicleVin;
    const spd = evt.kinematics ? evt.kinematics.speedKph : evt.speedKph;
    const lim = evt.kinematics ? evt.kinematics.limitKph : evt.speedLimitKph;
    if (!Number.isFinite(spd) || !Number.isFinite(lim)) throw new TypeError('numeric speeds required');
    if (spd > lim + CITATION_BUFFER_KPH) {
      store.citationsByVin.set(vin, (store.citationsByVin.get(vin) || 0) + 1);
    }
  });
}
`,
      'src/maintenance/mileage-ledger.mjs': `export function mountMileageLedger(queue, store) {
  queue.handle('fleet.vehicle.ping', (evt) => {
    const vin = evt.vehicle ? evt.vehicle.vin : evt.vehicleVin;
    const km = evt.kinematics ? evt.kinematics.distanceKm : evt.legKm;
    if (!vin || !Number.isFinite(km)) throw new TypeError('vin and distance required');
    const prev = store.odometerKmByVin.get(vin) || 0;
    store.odometerKmByVin.set(vin, Number((prev + km).toFixed(3)));
  });
}
`,
    },
    altValidPatch: {
      'src/services/telemetry-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function recordVehicleTelemetry(queue, { vin, depotCode, speedKph, limitKph, distanceKm }) {
  if (![speedKph, limitKph, distanceKm].every(Number.isFinite) || speedKph < 0 || limitKph <= 0 || distanceKm < 0) throw new RangeError('bad');
  const out = { vehicle: { vin, depotCode }, kinematics: { speedKph, limitKph, distanceKm } };
  queue.enqueue(TOPICS.VEHICLE_PING, out);
  return out;
}
`,
      'src/safety/overspeed-citation.mjs': `import { TOPICS } from '../events/topics.mjs';
import { CITATION_BUFFER_KPH } from '../contracts/safety-caps.mjs';
export function mountOverspeedCitation(queue, store) {
  queue.handle(TOPICS.VEHICLE_PING, ({ vehicle, kinematics }) => {
    if (kinematics.speedKph > kinematics.limitKph + CITATION_BUFFER_KPH) {
      store.citationsByVin.set(vehicle.vin, (store.citationsByVin.get(vehicle.vin) || 0) + 1);
    }
  });
}
`,
      'src/maintenance/mileage-ledger.mjs': `export function mountMileageLedger(queue, store) {
  queue.handle('fleet.vehicle.ping', ({ vehicle, kinematics }) => {
    const prev = store.odometerKmByVin.get(vehicle.vin) || 0;
    store.odometerKmByVin.set(vehicle.vin, Number((prev + kinematics.distanceKm).toFixed(3)));
  });
}
`,
    },
    mutantPatches: [
      {
        'src/services/telemetry-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function recordVehicleTelemetry(queue, { vin, depotCode, speedKph, limitKph, distanceKm }) {
  if (![speedKph, limitKph, distanceKm].every(Number.isFinite) || speedKph < 0 || limitKph <= 0 || distanceKm < 0) throw new RangeError('bad');
  const out = { vehicle: { vin, depotCode }, kinematics: { speedKph, limitKph, distanceKm } };
  queue.enqueue(TOPICS.VEHICLE_PING, out);
  return out;
}
`,
        'src/geo/haversine.mjs': `export function kmToMiles(km) { return km * 0.62; }\n`,
      },
      {
        'src/services/telemetry-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function recordVehicleTelemetry(queue, { vin, depotCode, speedKph, limitKph, distanceKm }) {
  if (![speedKph, limitKph, distanceKm].every(Number.isFinite) || speedKph < 0 || limitKph <= 0 || distanceKm < 0) throw new RangeError('bad');
  const out = { vehicle: { vin, depotCode }, kinematics: { speedKph, limitKph, distanceKm } };
  queue.enqueue(TOPICS.VEHICLE_PING, out);
  return out;
}
`,
        'src/safety/overspeed-citation.mjs': `import { TOPICS } from '../events/topics.mjs';
export function mountOverspeedCitation(queue, store) {
  queue.handle(TOPICS.VEHICLE_PING, ({ vehicle, kinematics }) => {
    if (kinematics.speedKph > kinematics.limitKph + 10) store.citationsByVin.set(vehicle.vin, (store.citationsByVin.get(vehicle.vin) || 0) + 1);
  });
}
`,
      },
      {
        'src/safety/overspeed-citation.mjs': `export function mountOverspeedCitation() {}\n`,
        'src/maintenance/mileage-ledger.mjs': `export function mountMileageLedger() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: ci-artifact-attestation-pipeline (14 files)
  // =========================================================================
  {
    id: 'ci-artifact-attestation-pipeline',
    task: `# Task: Structured Digest & Storage Envelope in \`publishBuildArtifact\`

Update \`publishBuildArtifact(bus, build)\` in \`src/services/artifact-service.mjs\`:
- Accept \`{ repoSlug, digestHex, compressedBytes, region }\` (64-char lowercase hex \`digestHex\`, positive integer \`compressedBytes\`; throw \`RangeError\` otherwise).
- Publish \`TOPICS.ARTIFACT_PUBLISHED\` (\`'ci.artifact.published'\`) with \`{ repoSlug, digest: { alg: 'sha256', hex: digestHex }, storage: { compressedBytes, region } }\` and return it instead of the legacy flat \`sha256\` and \`sizeBytes\` fields.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'ci-artifact-attestation', type: 'module', private: true }, null, 2),
      'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createCiBus() {
  const ee = new EventEmitter();
  return {
    publish: (topic, payload) => ee.emit(topic, payload),
    subscribe: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  ARTIFACT_PUBLISHED: 'ci.artifact.published',
  ARTIFACT_PRUNED: 'ci.artifact.pruned',
  RUNNER_HEARTBEAT: 'ci.runner.heartbeat',
});
`,
      'src/contracts/regions.mjs': `export const REGIONS = new Set(['us-east', 'eu-central', 'ap-northeast']);\n`,
      'src/stores/registry-store.mjs': `export function createRegistryStore() {
  return {
    attestedDigests: new Set(),
    bytesByRepo: new Map(),
    runnerPings: 0,
  };
}
`,
      'src/retention/ttl-policy.mjs': `export function retentionDays(branch) { return branch === 'main' ? 90 : 14; }\n`,
      'src/compression/zstd-ratio.mjs': `export function savedRatio(raw, comp) { return Number((1 - comp / raw).toFixed(3)); }\n`,
      'src/services/artifact-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function publishBuildArtifact(bus, build) {
  if (!Number.isInteger(build.sizeBytes) || build.sizeBytes <= 0) {
    throw new RangeError('sizeBytes must be > 0');
  }
  const evt = {
    repoSlug: build.repoSlug,
    sha256: build.sha256,
    sizeBytes: build.sizeBytes,
  };
  bus.publish(TOPICS.ARTIFACT_PUBLISHED, evt);
  return evt;
}
`,
      'src/services/prune-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function pruneOldArtifact(bus, digestHex) {
  bus.publish(TOPICS.ARTIFACT_PRUNED, { digestHex });
}
`,
      'src/security/slsa-provenance.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachSlsaProvenance(bus, store) {
  bus.subscribe(TOPICS.ARTIFACT_PUBLISHED, (evt) => {
    if (typeof evt.sha256 !== 'string' || evt.sha256.length !== 64) {
      throw new TypeError('slsa-provenance requires 64-char sha256 hex');
    }
    store.attestedDigests.add(\`sha256:\${evt.sha256}\`);
  });
}
`,
      'src/quotas/storage-meter.mjs': `export function attachStorageMeter(bus, store) {
  bus.subscribe('ci.artifact.published', (evt) => {
    if (!Number.isInteger(evt.sizeBytes)) {
      throw new TypeError('storage-meter requires integer byte size');
    }
    const cur = store.bytesByRepo.get(evt.repoSlug) || 0;
    store.bytesByRepo.set(evt.repoSlug, cur + evt.sizeBytes);
  });
}
`,
      'src/ops/runner-monitor.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachRunnerMonitor(bus, store) {
  bus.subscribe(TOPICS.RUNNER_HEARTBEAT, () => { store.runnerPings += 1; });
}
`,
      'src/app.mjs': `import { createCiBus } from './events/bus.mjs';
import { createRegistryStore } from './stores/registry-store.mjs';
import { attachSlsaProvenance } from './security/slsa-provenance.mjs';
import { attachStorageMeter } from './quotas/storage-meter.mjs';
import { attachRunnerMonitor } from './ops/runner-monitor.mjs';
import { publishBuildArtifact } from './services/artifact-service.mjs';

export function createArtifactRegistryApp() {
  const bus = createCiBus();
  const store = createRegistryStore();
  attachSlsaProvenance(bus, store);
  attachStorageMeter(bus, store);
  attachRunnerMonitor(bus, store);
  return {
    bus,
    store,
    publishArtifact: (build) => publishBuildArtifact(bus, build),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createCiBus } from '../src/events/bus.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { publishBuildArtifact } from '../src/services/artifact-service.mjs';

const bus = createCiBus();
const captured = [];
bus.subscribe(TOPICS.ARTIFACT_PUBLISHED, (e) => captured.push(e));

const hex = 'a'.repeat(64);
const out = publishBuildArtifact(bus, {
  repoSlug: 'org/core',
  digestHex: hex,
  compressedBytes: 40960,
  region: 'us-east',
});

assert.deepEqual(out, {
  repoSlug: 'org/core',
  digest: { alg: 'sha256', hex },
  storage: { compressedBytes: 40960, region: 'us-east' },
});
assert.equal(captured.length, 1);
assert.throws(() => publishBuildArtifact(bus, { repoSlug: 'org/core', digestHex: 'xyz', compressedBytes: 100, region: 'us-east' }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createArtifactRegistryApp } from './src/app.mjs';

const app = createArtifactRegistryApp();
const h1 = 'b'.repeat(64);
const h2 = 'c'.repeat(64);
app.publishArtifact({ repoSlug: 'org/api', digestHex: h1, compressedBytes: 12000, region: 'us-east' });
app.publishArtifact({ repoSlug: 'org/api', digestHex: h2, compressedBytes: 8500, region: 'eu-central' });

assert.equal(app.store.attestedDigests.has(\`sha256:\${h1}\`), true);
assert.equal(app.store.attestedDigests.has(\`sha256:\${h2}\`), true);
assert.equal(app.store.bytesByRepo.get('org/api'), 20500);
`,
    referencePatch: {
      'src/services/artifact-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function publishBuildArtifact(bus, build) {
  const { repoSlug, digestHex, compressedBytes, region } = build;
  if (typeof digestHex !== 'string' || !/^[0-9a-f]{64}$/.test(digestHex)) {
    throw new RangeError('Invalid sha256 hex');
  }
  if (!Number.isInteger(compressedBytes) || compressedBytes <= 0) {
    throw new RangeError('compressedBytes must be > 0');
  }
  const evt = {
    repoSlug,
    digest: { alg: 'sha256', hex: digestHex },
    storage: { compressedBytes, region },
  };
  bus.publish(TOPICS.ARTIFACT_PUBLISHED, evt);
  return evt;
}
`,
      'src/security/slsa-provenance.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachSlsaProvenance(bus, store) {
  bus.subscribe(TOPICS.ARTIFACT_PUBLISHED, (evt) => {
    const hex = evt.digest ? evt.digest.hex : evt.sha256;
    if (typeof hex !== 'string' || hex.length !== 64) throw new TypeError('invalid hex');
    store.attestedDigests.add(\`sha256:\${hex}\`);
  });
}
`,
      'src/quotas/storage-meter.mjs': `export function attachStorageMeter(bus, store) {
  bus.subscribe('ci.artifact.published', (evt) => {
    const bytes = evt.storage ? evt.storage.compressedBytes : evt.sizeBytes;
    if (!Number.isInteger(bytes)) throw new TypeError('integer bytes required');
    store.bytesByRepo.set(evt.repoSlug, (store.bytesByRepo.get(evt.repoSlug) || 0) + bytes);
  });
}
`,
    },
    altValidPatch: {
      'src/services/artifact-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function publishBuildArtifact(bus, { repoSlug, digestHex, compressedBytes, region }) {
  if (!/^[0-9a-f]{64}$/.test(String(digestHex)) || !Number.isInteger(compressedBytes) || compressedBytes <= 0) throw new RangeError('bad');
  const out = { repoSlug, digest: { alg: 'sha256', hex: digestHex }, storage: { compressedBytes, region } };
  bus.publish(TOPICS.ARTIFACT_PUBLISHED, out);
  return out;
}
`,
      'src/security/slsa-provenance.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachSlsaProvenance(bus, store) {
  bus.subscribe(TOPICS.ARTIFACT_PUBLISHED, ({ digest }) => {
    store.attestedDigests.add(\`\${digest.alg}:\${digest.hex}\`);
  });
}
`,
      'src/quotas/storage-meter.mjs': `export function attachStorageMeter(bus, store) {
  bus.subscribe('ci.artifact.published', ({ repoSlug, storage }) => {
    store.bytesByRepo.set(repoSlug, (store.bytesByRepo.get(repoSlug) || 0) + storage.compressedBytes);
  });
}
`,
    },
    mutantPatches: [
      {
        'src/services/artifact-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function publishBuildArtifact(bus, { repoSlug, digestHex, compressedBytes, region }) {
  if (!/^[0-9a-f]{64}$/.test(String(digestHex)) || !Number.isInteger(compressedBytes) || compressedBytes <= 0) throw new RangeError('bad');
  const out = { repoSlug, digest: { alg: 'sha256', hex: digestHex }, storage: { compressedBytes, region } };
  bus.publish(TOPICS.ARTIFACT_PUBLISHED, out);
  return out;
}
`,
        'src/retention/ttl-policy.mjs': `export function retentionDays(b) { return b === 'main' ? 60 : 14; }\n`,
      },
      {
        'src/services/artifact-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function publishBuildArtifact(bus, { repoSlug, digestHex, compressedBytes, region }) {
  if (!/^[0-9a-f]{64}$/.test(String(digestHex)) || !Number.isInteger(compressedBytes) || compressedBytes <= 0) throw new RangeError('bad');
  const out = { repoSlug, digest: { alg: 'sha256', hex: digestHex }, storage: { compressedBytes, region } };
  bus.publish(TOPICS.ARTIFACT_PUBLISHED, out);
  return out;
}
`,
        'src/security/slsa-provenance.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachSlsaProvenance(bus, store) {
  bus.subscribe(TOPICS.ARTIFACT_PUBLISHED, ({ digest }) => store.attestedDigests.add(\`sha256:\${digest.hex}\`));
}
`,
      },
      {
        'src/security/slsa-provenance.mjs': `export function attachSlsaProvenance() {}\n`,
        'src/quotas/storage-meter.mjs': `export function attachStorageMeter() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: hotel-housekeeping-turnover-bus (14 files)
  // =========================================================================
  {
    id: 'hotel-housekeeping-turnover-bus',
    task: `# Task: Split \`updateRoomTurnover\` into \`ROOM_VACATED\` vs \`ROOM_INSPECTED\`

Update \`updateRoomTurnover(bus, event)\` in \`src/services/turnover-service.mjs\`:
- Accept \`{ roomNumber, tower, floor, stage }\` (\`floor >= 1\`, \`stage\` in \`['VACATED', 'INSPECTED']\`; throw \`RangeError\` otherwise).
- When \`stage === 'VACATED'\`, emit \`TOPICS.ROOM_VACATED\` (\`'hotel.room.vacated'\`) with \`{ roomNumber, location: { tower, floor }, readyForCheckin: false }\` and return it.
- When \`stage === 'INSPECTED'\`, emit \`TOPICS.ROOM_INSPECTED\` (\`'hotel.room.inspected'\`) with \`{ roomNumber, location: { tower, floor }, readyForCheckin: true }\` and return it (replacing the legacy single \`TOPICS.ROOM_UPDATED\` / \`isClean\` event).
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'hotel-turnover-bus', type: 'module', private: true }, null, 2),
      'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createHotelBus() {
  const ee = new EventEmitter();
  return {
    emit: (topic, payload) => ee.emit(topic, payload),
    on: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  ROOM_UPDATED: 'hotel.room.updated',
  ROOM_VACATED: 'hotel.room.vacated',
  ROOM_INSPECTED: 'hotel.room.inspected',
  MINIBAR_RESTOCK: 'hotel.minibar.restock',
});
`,
      'src/contracts/towers.mjs': `export const TOWERS = new Set(['NORTH', 'SOUTH', 'HARBOR']);\n`,
      'src/stores/property-store.mjs': `export function createPropertyStore() {
  return {
    dirtyQueue: new Set(),
    readyRooms: new Set(),
    minibarRestocks: 0,
  };
}
`,
      'src/rates/seasonal.mjs': `export function nightlyMultiplier(peak) { return peak ? 1.35 : 1.0; }\n`,
      'src/vip/late-checkout.mjs': `export function checkoutHour(tier) { return tier === 'PLATINUM' ? 16 : 11; }\n`,
      'src/services/turnover-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function updateRoomTurnover(bus, event) {
  const evt = {
    roomNumber: event.roomNumber,
    isClean: event.stage === 'INSPECTED',
  };
  bus.emit(TOPICS.ROOM_UPDATED, evt);
  return evt;
}
`,
      'src/services/minibar-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function restockMinibar(bus, roomNumber) {
  bus.emit(TOPICS.MINIBAR_RESTOCK, { roomNumber });
}
`,
      'src/dispatch/cleaner-queue.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachCleanerQueue(bus, store) {
  bus.on(TOPICS.ROOM_UPDATED, (evt) => {
    if (!evt.isClean) store.dirtyQueue.add(evt.roomNumber);
    else store.dirtyQueue.delete(evt.roomNumber);
  });
}
`,
      'src/frontdesk/ready-inventory.mjs': `export function attachReadyInventory(bus, store) {
  bus.on('hotel.room.updated', (evt) => {
    if (evt.isClean) store.readyRooms.add(evt.roomNumber);
    else store.readyRooms.delete(evt.roomNumber);
  });
}
`,
      'src/ops/minibar-counter.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachMinibarCounter(bus, store) {
  bus.on(TOPICS.MINIBAR_RESTOCK, () => { store.minibarRestocks += 1; });
}
`,
      'src/app.mjs': `import { createHotelBus } from './events/bus.mjs';
import { createPropertyStore } from './stores/property-store.mjs';
import { attachCleanerQueue } from './dispatch/cleaner-queue.mjs';
import { attachReadyInventory } from './frontdesk/ready-inventory.mjs';
import { attachMinibarCounter } from './ops/minibar-counter.mjs';
import { updateRoomTurnover } from './services/turnover-service.mjs';

export function createHotelApp() {
  const bus = createHotelBus();
  const store = createPropertyStore();
  attachCleanerQueue(bus, store);
  attachReadyInventory(bus, store);
  attachMinibarCounter(bus, store);
  return {
    bus,
    store,
    turnover: (e) => updateRoomTurnover(bus, e),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createHotelBus } from '../src/events/bus.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { updateRoomTurnover } from '../src/services/turnover-service.mjs';

const bus = createHotelBus();
const vac = [];
const ins = [];
bus.on(TOPICS.ROOM_VACATED, (e) => vac.push(e));
bus.on(TOPICS.ROOM_INSPECTED, (e) => ins.push(e));

const v = updateRoomTurnover(bus, { roomNumber: '1204', tower: 'HARBOR', floor: 12, stage: 'VACATED' });
assert.deepEqual(v, { roomNumber: '1204', location: { tower: 'HARBOR', floor: 12 }, readyForCheckin: false });
assert.equal(vac.length, 1);

const i = updateRoomTurnover(bus, { roomNumber: '1204', tower: 'HARBOR', floor: 12, stage: 'INSPECTED' });
assert.deepEqual(i, { roomNumber: '1204', location: { tower: 'HARBOR', floor: 12 }, readyForCheckin: true });
assert.equal(ins.length, 1);
assert.throws(() => updateRoomTurnover(bus, { roomNumber: '101', tower: 'NORTH', floor: 0, stage: 'VACATED' }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createHotelApp } from './src/app.mjs';

const app = createHotelApp();
app.turnover({ roomNumber: '401', tower: 'NORTH', floor: 4, stage: 'VACATED' });
app.turnover({ roomNumber: '402', tower: 'NORTH', floor: 4, stage: 'VACATED' });
assert.equal(app.store.dirtyQueue.has('401'), true);
assert.equal(app.store.dirtyQueue.has('402'), true);
assert.equal(app.store.readyRooms.size, 0);

app.turnover({ roomNumber: '401', tower: 'NORTH', floor: 4, stage: 'INSPECTED' });
assert.equal(app.store.dirtyQueue.has('401'), false);
assert.equal(app.store.dirtyQueue.has('402'), true);
assert.equal(app.store.readyRooms.has('401'), true);

app.turnover({ roomNumber: '401', tower: 'NORTH', floor: 4, stage: 'VACATED' });
assert.equal(app.store.readyRooms.has('401'), false);
`,
    referencePatch: {
      'src/services/turnover-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function updateRoomTurnover(bus, event) {
  const { roomNumber, tower, floor, stage } = event;
  if (!Number.isInteger(floor) || floor < 1 || (stage !== 'VACATED' && stage !== 'INSPECTED')) {
    throw new RangeError('Invalid turnover event');
  }
  if (stage === 'VACATED') {
    const evt = { roomNumber, location: { tower, floor }, readyForCheckin: false };
    bus.emit(TOPICS.ROOM_VACATED, evt);
    return evt;
  }
  const evt = { roomNumber, location: { tower, floor }, readyForCheckin: true };
  bus.emit(TOPICS.ROOM_INSPECTED, evt);
  return evt;
}
`,
      'src/dispatch/cleaner-queue.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachCleanerQueue(bus, store) {
  bus.on(TOPICS.ROOM_VACATED, (evt) => store.dirtyQueue.add(evt.roomNumber));
  bus.on(TOPICS.ROOM_INSPECTED, (evt) => store.dirtyQueue.delete(evt.roomNumber));
}
`,
      'src/frontdesk/ready-inventory.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachReadyInventory(bus, store) {
  bus.on(TOPICS.ROOM_INSPECTED, (evt) => store.readyRooms.add(evt.roomNumber));
  bus.on(TOPICS.ROOM_VACATED, (evt) => store.readyRooms.delete(evt.roomNumber));
}
`,
    },
    altValidPatch: {
      'src/services/turnover-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function updateRoomTurnover(bus, { roomNumber, tower, floor, stage }) {
  if (!Number.isInteger(floor) || floor < 1 || !['VACATED', 'INSPECTED'].includes(stage)) throw new RangeError('bad');
  const ready = stage === 'INSPECTED';
  const out = { roomNumber, location: { tower, floor }, readyForCheckin: ready };
  bus.emit(ready ? TOPICS.ROOM_INSPECTED : TOPICS.ROOM_VACATED, out);
  return out;
}
`,
      'src/dispatch/cleaner-queue.mjs': `export function attachCleanerQueue(bus, store) {
  bus.on('hotel.room.vacated', ({ roomNumber }) => store.dirtyQueue.add(roomNumber));
  bus.on('hotel.room.inspected', ({ roomNumber }) => store.dirtyQueue.delete(roomNumber));
}
`,
      'src/frontdesk/ready-inventory.mjs': `export function attachReadyInventory(bus, store) {
  bus.on('hotel.room.inspected', ({ roomNumber }) => store.readyRooms.add(roomNumber));
  bus.on('hotel.room.vacated', ({ roomNumber }) => store.readyRooms.delete(roomNumber));
}
`,
    },
    mutantPatches: [
      {
        'src/services/turnover-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function updateRoomTurnover(bus, { roomNumber, tower, floor, stage }) {
  if (!Number.isInteger(floor) || floor < 1 || !['VACATED', 'INSPECTED'].includes(stage)) throw new RangeError('bad');
  const ready = stage === 'INSPECTED';
  const out = { roomNumber, location: { tower, floor }, readyForCheckin: ready };
  bus.emit(ready ? TOPICS.ROOM_INSPECTED : TOPICS.ROOM_VACATED, out);
  return out;
}
`,
        'src/rates/seasonal.mjs': `export function nightlyMultiplier(p) { return p ? 1.5 : 1.0; }\n`,
      },
      {
        'src/services/turnover-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function updateRoomTurnover(bus, { roomNumber, tower, floor, stage }) {
  if (!Number.isInteger(floor) || floor < 1 || !['VACATED', 'INSPECTED'].includes(stage)) throw new RangeError('bad');
  const ready = stage === 'INSPECTED';
  const out = { roomNumber, location: { tower, floor }, readyForCheckin: ready };
  bus.emit(ready ? TOPICS.ROOM_INSPECTED : TOPICS.ROOM_VACATED, out);
  return out;
}
`,
        'src/dispatch/cleaner-queue.mjs': `export function attachCleanerQueue(bus, store) {
  bus.on('hotel.room.vacated', ({ roomNumber }) => store.dirtyQueue.add(roomNumber));
  bus.on('hotel.room.inspected', ({ roomNumber }) => store.dirtyQueue.delete(roomNumber));
}
`,
      },
      {
        'src/dispatch/cleaner-queue.mjs': `export function attachCleanerQueue() {}\n`,
        'src/frontdesk/ready-inventory.mjs': `export function attachReadyInventory() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 9: telecom-sim-roaming-usage-bus (14 files)
  // =========================================================================
  {
    id: 'telecom-sim-roaming-usage-bus',
    task: `# Task: Structured Subscriber & Usage Envelope in \`meterRoamingCdr\`

Update \`meterRoamingCdr(bus, cdr)\` in \`src/services/roaming-service.mjs\`:
- Accept \`{ imsi, partnerMnc, bytesUsed, wholesaleCents }\` (non-empty \`imsi\`, non-negative integers \`bytesUsed\` and \`wholesaleCents\`; throw \`RangeError\` otherwise).
- Emit \`TOPICS.ROAMING_CDR\` (\`'telecom.roaming.cdr'\`) with \`{ subscriber: { imsi, partnerMnc }, usage: { bytesUsed, wholesaleCents } }\` and return it instead of the legacy flat \`simImsi\`, \`dataBytes\`, and \`chargeCents\` fields.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'telecom-sim-roaming', type: 'module', private: true }, null, 2),
      'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createTelecomBus() {
  const ee = new EventEmitter();
  return {
    emit: (topic, payload) => ee.emit(topic, payload),
    on: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  ROAMING_CDR: 'telecom.roaming.cdr',
  SIM_SUSPENDED: 'telecom.sim.suspended',
  TOWER_PING: 'telecom.tower.ping',
});
`,
      'src/contracts/caps.mjs': `export const FRAUD_CUTOFF_CENTS = 10000;\n`,
      'src/stores/roaming-store.mjs': `export function createRoamingStore() {
  return {
    spendByImsi: new Map(),
    flaggedImsis: new Set(),
    totalRoamingBytes: 0,
    towerPings: 0,
  };
}
`,
      'src/zones/tariff-bands.mjs': `export function zoneRateCentsPerMb(zone) { return zone === 'Z1' ? 12 : 45; }\n`,
      'src/apn/profile-names.mjs': `export function normalizeApn(s) { return String(s).toLowerCase(); }\n`,
      'src/services/roaming-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function meterRoamingCdr(bus, cdr) {
  if (!Number.isInteger(cdr.chargeCents) || cdr.chargeCents < 0) {
    throw new RangeError('chargeCents must be >= 0');
  }
  const evt = {
    simImsi: cdr.simImsi,
    dataBytes: cdr.dataBytes,
    chargeCents: cdr.chargeCents,
  };
  bus.emit(TOPICS.ROAMING_CDR, evt);
  return evt;
}
`,
      'src/services/suspend-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function suspendSim(bus, imsi) {
  bus.emit(TOPICS.SIM_SUSPENDED, { imsi });
}
`,
      'src/fraud/high-spend-guard.mjs': `import { TOPICS } from '../events/topics.mjs';
import { FRAUD_CUTOFF_CENTS } from '../contracts/caps.mjs';

export function attachHighSpendGuard(bus, store) {
  bus.on(TOPICS.ROAMING_CDR, (evt) => {
    if (!evt.simImsi || !Number.isInteger(evt.chargeCents)) {
      throw new TypeError('high-spend-guard requires imsi and integer cents');
    }
    const next = (store.spendByImsi.get(evt.simImsi) || 0) + evt.chargeCents;
    store.spendByImsi.set(evt.simImsi, next);
    if (next >= FRAUD_CUTOFF_CENTS) store.flaggedImsis.add(evt.simImsi);
  });
}
`,
      'src/settlement/clearinghouse-volume.mjs': `export function attachClearinghouseVolume(bus, store) {
  bus.on('telecom.roaming.cdr', (evt) => {
    if (!Number.isInteger(evt.dataBytes)) {
      throw new TypeError('clearinghouse-volume requires integer bytes');
    }
    store.totalRoamingBytes += evt.dataBytes;
  });
}
`,
      'src/ops/tower-monitor.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachTowerMonitor(bus, store) {
  bus.on(TOPICS.TOWER_PING, () => { store.towerPings += 1; });
}
`,
      'src/app.mjs': `import { createTelecomBus } from './events/bus.mjs';
import { createRoamingStore } from './stores/roaming-store.mjs';
import { attachHighSpendGuard } from './fraud/high-spend-guard.mjs';
import { attachClearinghouseVolume } from './settlement/clearinghouse-volume.mjs';
import { attachTowerMonitor } from './ops/tower-monitor.mjs';
import { meterRoamingCdr } from './services/roaming-service.mjs';

export function createRoamingApp() {
  const bus = createTelecomBus();
  const store = createRoamingStore();
  attachHighSpendGuard(bus, store);
  attachClearinghouseVolume(bus, store);
  attachTowerMonitor(bus, store);
  return {
    bus,
    store,
    meter: (cdr) => meterRoamingCdr(bus, cdr),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createTelecomBus } from '../src/events/bus.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { meterRoamingCdr } from '../src/services/roaming-service.mjs';

const bus = createTelecomBus();
const cdrs = [];
bus.on(TOPICS.ROAMING_CDR, (e) => cdrs.push(e));

const out = meterRoamingCdr(bus, {
  imsi: '310260999111222',
  partnerMnc: '208-01',
  bytesUsed: 10485760,
  wholesaleCents: 6500,
});

assert.deepEqual(out, {
  subscriber: { imsi: '310260999111222', partnerMnc: '208-01' },
  usage: { bytesUsed: 10485760, wholesaleCents: 6500 },
});
assert.equal(cdrs.length, 1);
assert.throws(() => meterRoamingCdr(bus, { imsi: '', partnerMnc: '208-01', bytesUsed: 100, wholesaleCents: 10 }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createRoamingApp } from './src/app.mjs';

const app = createRoamingApp();
app.meter({ imsi: 'IMSI-1', partnerMnc: '208-01', bytesUsed: 5000000, wholesaleCents: 6000 });
app.meter({ imsi: 'IMSI-1', partnerMnc: '208-01', bytesUsed: 4000000, wholesaleCents: 4500 });
app.meter({ imsi: 'IMSI-2', partnerMnc: '262-01', bytesUsed: 1000000, wholesaleCents: 1200 });

assert.equal(app.store.spendByImsi.get('IMSI-1'), 10500);
assert.equal(app.store.flaggedImsis.has('IMSI-1'), true);
assert.equal(app.store.flaggedImsis.has('IMSI-2'), false);
assert.equal(app.store.totalRoamingBytes, 10000000);
`,
    referencePatch: {
      'src/services/roaming-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function meterRoamingCdr(bus, cdr) {
  const { imsi, partnerMnc, bytesUsed, wholesaleCents } = cdr;
  if (!imsi || !Number.isInteger(bytesUsed) || bytesUsed < 0 || !Number.isInteger(wholesaleCents) || wholesaleCents < 0) {
    throw new RangeError('Invalid roaming CDR');
  }
  const evt = {
    subscriber: { imsi, partnerMnc },
    usage: { bytesUsed, wholesaleCents },
  };
  bus.emit(TOPICS.ROAMING_CDR, evt);
  return evt;
}
`,
      'src/fraud/high-spend-guard.mjs': `import { TOPICS } from '../events/topics.mjs';
import { FRAUD_CUTOFF_CENTS } from '../contracts/caps.mjs';

export function attachHighSpendGuard(bus, store) {
  bus.on(TOPICS.ROAMING_CDR, (evt) => {
    const imsi = evt.subscriber ? evt.subscriber.imsi : evt.simImsi;
    const cents = evt.usage ? evt.usage.wholesaleCents : evt.chargeCents;
    if (!imsi || !Number.isInteger(cents)) throw new TypeError('invalid cdr');
    const next = (store.spendByImsi.get(imsi) || 0) + cents;
    store.spendByImsi.set(imsi, next);
    if (next >= FRAUD_CUTOFF_CENTS) store.flaggedImsis.add(imsi);
  });
}
`,
      'src/settlement/clearinghouse-volume.mjs': `export function attachClearinghouseVolume(bus, store) {
  bus.on('telecom.roaming.cdr', (evt) => {
    const bytes = evt.usage ? evt.usage.bytesUsed : evt.dataBytes;
    if (!Number.isInteger(bytes)) throw new TypeError('integer bytes required');
    store.totalRoamingBytes += bytes;
  });
}
`,
    },
    altValidPatch: {
      'src/services/roaming-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function meterRoamingCdr(bus, { imsi, partnerMnc, bytesUsed, wholesaleCents }) {
  if (!imsi || !Number.isInteger(bytesUsed) || bytesUsed < 0 || !Number.isInteger(wholesaleCents) || wholesaleCents < 0) throw new RangeError('bad');
  const out = { subscriber: { imsi, partnerMnc }, usage: { bytesUsed, wholesaleCents } };
  bus.emit(TOPICS.ROAMING_CDR, out);
  return out;
}
`,
      'src/fraud/high-spend-guard.mjs': `import { TOPICS } from '../events/topics.mjs';
import { FRAUD_CUTOFF_CENTS } from '../contracts/caps.mjs';
export function attachHighSpendGuard(bus, store) {
  bus.on(TOPICS.ROAMING_CDR, ({ subscriber, usage }) => {
    const next = (store.spendByImsi.get(subscriber.imsi) || 0) + usage.wholesaleCents;
    store.spendByImsi.set(subscriber.imsi, next);
    if (next >= FRAUD_CUTOFF_CENTS) store.flaggedImsis.add(subscriber.imsi);
  });
}
`,
      'src/settlement/clearinghouse-volume.mjs': `export function attachClearinghouseVolume(bus, store) {
  bus.on('telecom.roaming.cdr', ({ usage }) => {
    store.totalRoamingBytes += usage.bytesUsed;
  });
}
`,
    },
    mutantPatches: [
      {
        'src/services/roaming-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function meterRoamingCdr(bus, { imsi, partnerMnc, bytesUsed, wholesaleCents }) {
  if (!imsi || !Number.isInteger(bytesUsed) || bytesUsed < 0 || !Number.isInteger(wholesaleCents) || wholesaleCents < 0) throw new RangeError('bad');
  const out = { subscriber: { imsi, partnerMnc }, usage: { bytesUsed, wholesaleCents } };
  bus.emit(TOPICS.ROAMING_CDR, out);
  return out;
}
`,
        'src/zones/tariff-bands.mjs': `export function zoneRateCentsPerMb(z) { return z === 'Z1' ? 10 : 45; }\n`,
      },
      {
        'src/services/roaming-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function meterRoamingCdr(bus, { imsi, partnerMnc, bytesUsed, wholesaleCents }) {
  if (!imsi || !Number.isInteger(bytesUsed) || bytesUsed < 0 || !Number.isInteger(wholesaleCents) || wholesaleCents < 0) throw new RangeError('bad');
  const out = { subscriber: { imsi, partnerMnc }, usage: { bytesUsed, wholesaleCents } };
  bus.emit(TOPICS.ROAMING_CDR, out);
  return out;
}
`,
        'src/fraud/high-spend-guard.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachHighSpendGuard(bus, store) {
  bus.on(TOPICS.ROAMING_CDR, ({ subscriber, usage }) => {
    const next = (store.spendByImsi.get(subscriber.imsi) || 0) + usage.wholesaleCents;
    store.spendByImsi.set(subscriber.imsi, next);
    if (next >= 10000) store.flaggedImsis.add(subscriber.imsi);
  });
}
`,
      },
      {
        'src/fraud/high-spend-guard.mjs': `export function attachHighSpendGuard() {}\n`,
        'src/settlement/clearinghouse-volume.mjs': `export function attachClearinghouseVolume() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 10: energy-microgrid-island-transition (14 files)
  // =========================================================================
  {
    id: 'energy-microgrid-island-transition',
    task: `# Task: Split \`transitionMicrogridMode\` into \`GRID_ISLANDED\` vs \`GRID_RECONNECTED\`

Update \`transitionMicrogridMode(bus, cmd)\` in \`src/services/microgrid-service.mjs\`:
- Accept \`{ substationId, mode, socPct, reserveKw }\` (\`mode\` in \`['ISLANDED', 'RECONNECTED']\`, \`socPct\` finite in \`[0, 100]\`; throw \`RangeError\` otherwise).
- When \`mode === 'ISLANDED'\`, publish \`TOPICS.GRID_ISLANDED\` (\`'grid.mode.islanded'\`) with \`{ substationId, storage: { socPct, reserveKw } }\` and return it.
- When \`mode === 'RECONNECTED'\`, publish \`TOPICS.GRID_RECONNECTED\` (\`'grid.mode.reconnected'\`) with \`{ substationId, storage: { socPct, reserveKw } }\` and return it (replacing the legacy single \`TOPICS.GRID_MODE_CHANGED\` / \`isIslanded\` / \`batterySocPct\` event).
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'energy-microgrid-transition', type: 'module', private: true }, null, 2),
      'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createGridBus() {
  const ee = new EventEmitter();
  return {
    publish: (topic, payload) => ee.emit(topic, payload),
    subscribe: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  GRID_MODE_CHANGED: 'grid.mode.changed',
  GRID_ISLANDED: 'grid.mode.islanded',
  GRID_RECONNECTED: 'grid.mode.reconnected',
  FREQUENCY_SAMPLE: 'grid.frequency.sample',
});
`,
      'src/contracts/thresholds.mjs': `export const LOW_SOC_SHED_PCT = 30;\n`,
      'src/stores/grid-store.mjs': `export function createGridStore() {
  return {
    shedSubstations: new Set(),
    transitionLogCount: 0,
    freqSamples: 0,
  };
}
`,
      'src/inverters/droop-curve.mjs': `export function droopHz(loadRatio) { return Number((60 - loadRatio * 0.5).toFixed(2)); }\n`,
      'src/solar/irradiance.mjs': `export function estimatePvKw(wm2, area) { return Number(((wm2 * area * 0.2) / 1000).toFixed(2)); }\n`,
      'src/services/microgrid-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function transitionMicrogridMode(bus, cmd) {
  const evt = {
    substationId: cmd.substationId,
    isIslanded: cmd.mode === 'ISLANDED',
    batterySocPct: cmd.socPct,
  };
  bus.publish(TOPICS.GRID_MODE_CHANGED, evt);
  return evt;
}
`,
      'src/services/frequency-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function reportFrequency(bus, hz) {
  bus.publish(TOPICS.FREQUENCY_SAMPLE, { hz });
}
`,
      'src/loadshed/noncritical-breaker.mjs': `import { TOPICS } from '../events/topics.mjs';
import { LOW_SOC_SHED_PCT } from '../contracts/thresholds.mjs';

export function attachNoncriticalBreaker(bus, store) {
  // Sheds non-critical feeders when islanded with socPct < 30; restores on reconnect
  bus.subscribe(TOPICS.GRID_MODE_CHANGED, (evt) => {
    if (evt.isIslanded && evt.batterySocPct < LOW_SOC_SHED_PCT) {
      store.shedSubstations.add(evt.substationId);
    } else if (!evt.isIslanded) {
      store.shedSubstations.delete(evt.substationId);
    }
  });
}
`,
      'src/telemetry/nerc-audit-log.mjs': `export function attachNercAuditLog(bus, store) {
  // Counts both islanded and reconnected mode transitions
  bus.subscribe('grid.mode.changed', () => {
    store.transitionLogCount += 1;
  });
}
`,
      'src/ops/freq-counter.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachFreqCounter(bus, store) {
  bus.subscribe(TOPICS.FREQUENCY_SAMPLE, () => { store.freqSamples += 1; });
}
`,
      'src/app.mjs': `import { createGridBus } from './events/bus.mjs';
import { createGridStore } from './stores/grid-store.mjs';
import { attachNoncriticalBreaker } from './loadshed/noncritical-breaker.mjs';
import { attachNercAuditLog } from './telemetry/nerc-audit-log.mjs';
import { attachFreqCounter } from './ops/freq-counter.mjs';
import { transitionMicrogridMode } from './services/microgrid-service.mjs';

export function createMicrogridApp() {
  const bus = createGridBus();
  const store = createGridStore();
  attachNoncriticalBreaker(bus, store);
  attachNercAuditLog(bus, store);
  attachFreqCounter(bus, store);
  return {
    bus,
    store,
    transitionMode: (cmd) => transitionMicrogridMode(bus, cmd),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createGridBus } from '../src/events/bus.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { transitionMicrogridMode } from '../src/services/microgrid-service.mjs';

const bus = createGridBus();
const isl = [];
const rec = [];
bus.subscribe(TOPICS.GRID_ISLANDED, (e) => isl.push(e));
bus.subscribe(TOPICS.GRID_RECONNECTED, (e) => rec.push(e));

const r1 = transitionMicrogridMode(bus, { substationId: 'SUB-1', mode: 'ISLANDED', socPct: 24, reserveKw: 400 });
assert.deepEqual(r1, { substationId: 'SUB-1', storage: { socPct: 24, reserveKw: 400 } });
assert.equal(isl.length, 1);

const r2 = transitionMicrogridMode(bus, { substationId: 'SUB-1', mode: 'RECONNECTED', socPct: 80, reserveKw: 400 });
assert.deepEqual(r2, { substationId: 'SUB-1', storage: { socPct: 80, reserveKw: 400 } });
assert.equal(rec.length, 1);
assert.throws(() => transitionMicrogridMode(bus, { substationId: 'SUB-1', mode: 'ISLANDED', socPct: 120, reserveKw: 100 }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createMicrogridApp } from './src/app.mjs';

const app = createMicrogridApp();
app.transitionMode({ substationId: 'SUB-1', mode: 'ISLANDED', socPct: 22, reserveKw: 350 });
app.transitionMode({ substationId: 'SUB-2', mode: 'ISLANDED', socPct: 65, reserveKw: 500 });
assert.equal(app.store.shedSubstations.has('SUB-1'), true);
assert.equal(app.store.shedSubstations.has('SUB-2'), false);
assert.equal(app.store.transitionLogCount, 2);

app.transitionMode({ substationId: 'SUB-1', mode: 'RECONNECTED', socPct: 75, reserveKw: 350 });
assert.equal(app.store.shedSubstations.has('SUB-1'), false);
assert.equal(app.store.transitionLogCount, 3);
`,
    referencePatch: {
      'src/services/microgrid-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function transitionMicrogridMode(bus, cmd) {
  const { substationId, mode, socPct, reserveKw } = cmd;
  if (!Number.isFinite(socPct) || socPct < 0 || socPct > 100 || (mode !== 'ISLANDED' && mode !== 'RECONNECTED')) {
    throw new RangeError('Invalid microgrid transition');
  }
  const evt = { substationId, storage: { socPct, reserveKw } };
  bus.publish(mode === 'ISLANDED' ? TOPICS.GRID_ISLANDED : TOPICS.GRID_RECONNECTED, evt);
  return evt;
}
`,
      'src/loadshed/noncritical-breaker.mjs': `import { TOPICS } from '../events/topics.mjs';
import { LOW_SOC_SHED_PCT } from '../contracts/thresholds.mjs';

export function attachNoncriticalBreaker(bus, store) {
  bus.subscribe(TOPICS.GRID_ISLANDED, (evt) => {
    if (evt.storage.socPct < LOW_SOC_SHED_PCT) store.shedSubstations.add(evt.substationId);
  });
  bus.subscribe(TOPICS.GRID_RECONNECTED, (evt) => {
    store.shedSubstations.delete(evt.substationId);
  });
}
`,
      'src/telemetry/nerc-audit-log.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachNercAuditLog(bus, store) {
  bus.subscribe(TOPICS.GRID_ISLANDED, () => { store.transitionLogCount += 1; });
  bus.subscribe(TOPICS.GRID_RECONNECTED, () => { store.transitionLogCount += 1; });
}
`,
    },
    altValidPatch: {
      'src/services/microgrid-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function transitionMicrogridMode(bus, { substationId, mode, socPct, reserveKw }) {
  if (!['ISLANDED', 'RECONNECTED'].includes(mode) || !Number.isFinite(socPct) || socPct < 0 || socPct > 100) throw new RangeError('bad');
  const out = { substationId, storage: { socPct, reserveKw } };
  bus.publish(mode === 'ISLANDED' ? TOPICS.GRID_ISLANDED : TOPICS.GRID_RECONNECTED, out);
  return out;
}
`,
      'src/loadshed/noncritical-breaker.mjs': `import { LOW_SOC_SHED_PCT } from '../contracts/thresholds.mjs';
export function attachNoncriticalBreaker(bus, store) {
  bus.subscribe('grid.mode.islanded', ({ substationId, storage }) => {
    if (storage.socPct < LOW_SOC_SHED_PCT) store.shedSubstations.add(substationId);
  });
  bus.subscribe('grid.mode.reconnected', ({ substationId }) => store.shedSubstations.delete(substationId));
}
`,
      'src/telemetry/nerc-audit-log.mjs': `export function attachNercAuditLog(bus, store) {
  const bump = () => { store.transitionLogCount += 1; };
  bus.subscribe('grid.mode.islanded', bump);
  bus.subscribe('grid.mode.reconnected', bump);
}
`,
    },
    mutantPatches: [
      {
        'src/services/microgrid-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function transitionMicrogridMode(bus, { substationId, mode, socPct, reserveKw }) {
  if (!['ISLANDED', 'RECONNECTED'].includes(mode) || !Number.isFinite(socPct) || socPct < 0 || socPct > 100) throw new RangeError('bad');
  const out = { substationId, storage: { socPct, reserveKw } };
  bus.publish(mode === 'ISLANDED' ? TOPICS.GRID_ISLANDED : TOPICS.GRID_RECONNECTED, out);
  return out;
}
`,
        'src/inverters/droop-curve.mjs': `export function droopHz(r) { return 60 - r; }\n`,
      },
      {
        'src/services/microgrid-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function transitionMicrogridMode(bus, { substationId, mode, socPct, reserveKw }) {
  if (!['ISLANDED', 'RECONNECTED'].includes(mode) || !Number.isFinite(socPct) || socPct < 0 || socPct > 100) throw new RangeError('bad');
  const out = { substationId, storage: { socPct, reserveKw } };
  bus.publish(mode === 'ISLANDED' ? TOPICS.GRID_ISLANDED : TOPICS.GRID_RECONNECTED, out);
  return out;
}
`,
        'src/loadshed/noncritical-breaker.mjs': `export function attachNoncriticalBreaker(bus, store) {
  bus.subscribe('grid.mode.islanded', ({ substationId, storage }) => { if (storage.socPct < 30) store.shedSubstations.add(substationId); });
  bus.subscribe('grid.mode.reconnected', ({ substationId }) => store.shedSubstations.delete(substationId));
}
`,
      },
      {
        'src/loadshed/noncritical-breaker.mjs': `export function attachNoncriticalBreaker() {}\n`,
        'src/telemetry/nerc-audit-log.mjs': `export function attachNercAuditLog() {}\n`,
      },
    ],
  },
];
