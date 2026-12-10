import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import config from '@cocreate/config';
import Telemetry from '../src/index.js';

test('telemetry reads the live Map count and handles zero children without an invalid phase offset', async t => {
    t.mock.method(config, 'get', () => ({ flush: { memory: [{ on: 1, off: 0 }] } }));
    t.mock.method(config, 'query', async () => undefined);
    t.mock.method(console, 'log', () => {});
    t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1000000 });
    const writes = [];
    const localEvents = [];
    const server = { id: 'node', clusterId: 'cluster', workerId: 3, organizationId: 'tenant', workers: new Map(),
        config: { get: () => ({ flush: { memory: [{ on: 1, off: 0 }] } }), query: async () => undefined },
        db: { execute: async payload => { writes.push(payload); return { success: true, object: [payload.object] }; } },
        send: () => assert.fail('Telemetry must use DB execution without explicit distribution'),
        emit: (event, payload) => localEvents.push({ event, payload }) };
    Object.defineProperty(server, 'totalWorkers', { get() { assert.fail('Use the live worker collection'); } });
    const telemetry = await Telemetry.init(server);
    t.after(() => telemetry.stop());
    telemetry.stop();
    telemetry.read();
    assert.equal(writes.length, 1, 'the threshold should persist through DB execution');
    assert.equal(localEvents.length, 1);
    await telemetry.save();
    const first = writes[0].object;
    assert.equal(first.totalWorkers, 0);
    assert(Number.isFinite(first.interval));
    assert.equal(first.samples, 1);
    assert(Number.isFinite(first.memory.total));
    assert(Number.isFinite(first.memory.avg));
    assert.equal(first.clusterId, 'cluster');
    assert.equal(first.serverId, 'node');
    assert.equal(first.workerId, 3);
    assert(Number.isFinite(Date.parse(first.timestamp)));
    assert.deepEqual(localEvents[0], { event: 'telemetry', payload: { execute: 'telemetry', data: first } });
    server.workers.set(1, {});
    server.workers.set(2, {});
    t.mock.timers.tick(1000);
    telemetry.read();
    assert.equal(writes.length, 1, 'an already-fired threshold should not flush again while memory remains above it');
    await telemetry.save();
    const samples = writes.filter(message => message.array === 'servers_telemetry');
    assert.equal(samples.at(-1).object.totalWorkers, 2);
});

test('metric flush checkpoints flush on activation and recovery, then rearm independently', () => {
    const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
    const start = source.indexOf('function shouldFlushForMetric(');
    const end = source.indexOf('\n/**', start);
    const context = vm.createContext({
        telemetryConfig: { flush: { memory: [{ on: 75, off: 60 }, { on: 90, off: 85 }] } },
        activeFlushThresholds: new Set(),
        getValueFromObject: (object, path) => path.split('.').reduce((value, key) => value?.[key], object)
    });
    vm.runInContext(`${source.slice(start, end)}\nthis.shouldFlushForMetric = shouldFlushForMetric;`, context);

    assert.equal(context.shouldFlushForMetric('memory', 59), false);
    assert.equal(context.shouldFlushForMetric('memory', 75), true);
    assert.equal(context.shouldFlushForMetric('memory', 90), true);
    assert.equal(context.shouldFlushForMetric('memory', 86), false);
    assert.equal(context.shouldFlushForMetric('memory', 85), true);
    assert.equal(context.shouldFlushForMetric('memory', 61), false);
    assert.equal(context.shouldFlushForMetric('memory', 60), true);
    assert.equal(context.shouldFlushForMetric('memory', 75), true);
});
