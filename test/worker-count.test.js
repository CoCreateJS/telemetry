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
    const messages = [];
    const localEvents = [];
    const server = { id: 'node', workerId: 3, organization_id: 'tenant', workers: new Map(),
        send: payload => messages.push(payload),
        emit: (event, payload) => localEvents.push({ event, payload }) };
    Object.defineProperty(server, 'totalWorkers', { get() { assert.fail('Use the live worker collection'); } });
    const telemetry = await Telemetry.init(server);
    t.after(() => telemetry.stop());
    telemetry.stop();
    telemetry.read();
    assert.equal(messages.length, 1, 'the threshold should flush on the triggering sample');
    assert.equal(localEvents.length, 1);
    await telemetry.save();
    const first = messages.find(message => message.data?.totalWorkers !== undefined);
    assert.equal(first.data.totalWorkers, 0);
    assert(Number.isFinite(first.data.interval));
    assert.equal(first.data.samples, 1);
    assert(Number.isFinite(first.data.memory.total));
    assert(Number.isFinite(first.data.memory.avg));
    assert.deepEqual(localEvents[0], { event: 'telemetry', payload: first });
    server.workers.set(1, {});
    server.workers.set(2, {});
    t.mock.timers.tick(1000);
    telemetry.read();
    assert.equal(messages.length, 1, 'an already-fired threshold should not flush again while memory remains above it');
    await telemetry.save();
    const samples = messages.filter(message => message.data?.totalWorkers !== undefined);
    assert.equal(samples.at(-1).data.totalWorkers, 2);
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
