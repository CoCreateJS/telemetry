# CoCreate Server Telemetry

`@cocreate/telemetry` samples host and process health from each CoCreate Server worker, aggregates the samples, stores historical telemetry through standard DB execution, and emits telemetry events locally for State policies.

## What it measures

Each collection tick records:

| Group | Values | Scope |
| --- | --- | --- |
| CPU | Total utilization and utilization per logical core | Host |
| Memory | Total, available, used, and percentage used | Host |
| System | Load averages and operating-system uptime | Host |
| Process | Uptime, heap total, heap used, RSS, and external memory | Worker process |
| Custom | Latest values registered by other server components | Component-defined |

Memory snapshot capacity values (`total`, `available`, and `used`) are bytes. On Linux, memory and CPU are read from `/proc/meminfo` and `/proc/stat`; Linux memory values are normalized from KiB to bytes. Other platforms use the corresponding Node.js `os` APIs. Swap and unreclaimable memory values remain in KiB.

The module runs once in every server worker. Host-level CPU and memory values therefore describe the same node, while process values identify the individual worker.

## Collection and persistence

Samples are collected in an in-memory array at `interval`. At `flush.interval`, or when a configured `flush.memory` checkpoint changes state, the worker calculates minimum, maximum, and average values, emits the `telemetry` event locally, and creates one record in the `servers_telemetry` array through `server.db.execute()`. Native DB awareness and distribution make persisted samples available across peers. Each aggregate includes its `serverId`, `workerId`, timestamp, and `clusterId` when configured.

Each aggregate includes `serverId`, `workerId`, `totalWorkers`, `interval` in milliseconds, `samples`, CPU, memory, system, process, and custom component metrics. CPU and memory each expose `min`, `max`, and `avg`; memory values are percentages, and `memory.total` is host capacity in bytes. Worker flushes are phase-shifted across the flush interval to avoid every worker writing simultaneously.

The aggregate shape is:

```js
{
    interval: 60000,
    samples: 60,
    cpu: { min: 35, max: 60, avg: 42.3 },
    memory: { total: 17179869184, min: 45, max: 55, avg: 50 }
}
```

When `retentionDays` is greater than zero, worker 1 removes historical telemetry older than the configured retention period.

Each `flush.memory` object defines an `on` and `off` percentage. Reaching `on` flushes once and activates the checkpoint; falling to or below `off` flushes once and clears it. The range between the values prevents repeated flushes while measurements fluctuate. If a sample changes multiple checkpoints, telemetry performs one flush for that sample.

## State policies

Telemetry does not own worker cordon or proxy policy or distributed communication. The worker-local Cluster State module listens for each locally emitted `telemetry` event and applies the `type: "state"` configuration. Telemetry's `flush` checkpoints ensure that threshold crossings are emitted promptly; the State configuration decides whether those measurements cordon or proxy the worker. Historical samples are queried with standard DB CRUD filters over `clusterId`, `serverId`, `workerId`, and `timestamp`.

For example, read a time range for one worker through the ordinary DB execution API:

```js
await server.db.execute({
    execute: "db.object.read",
    array: "servers_telemetry",
    organizationId: server.organizationId,
    filter: {
        query: {
            clusterId: server.clusterId,
            serverId: "server-id",
            workerId: 2,
            timestamp: { $gte: "2026-12-01T00:00:00.000Z", $lt: "2026-12-02T00:00:00.000Z" }
        }
    }
});
```

## Configuration

Configuration is loaded through `server.config.query('telemetry')`. Config derives the organization, server, cluster, and worker scope from the server object and merges matching wildcard and scoped records.

```js
{
    telemetry: {
        enabled: true,
        interval: 1000,
        flush: {
            interval: 60000,
            memory: [
                { on: 75, off: 60 },
                { on: 85, off: 80 },
                { on: 90, off: 85 }
            ]
        },
        retentionDays: 0
    }
}
```

| Setting | Default | Description |
| --- | ---: | --- |
| `enabled` | `true` | Starts collection unless set to `false` or `"false"`. |
| `interval` | `1000` | Milliseconds between samples. |
| `flush.interval` | `60000` | Milliseconds between regular aggregate flushes. |
| `retentionDays` | `0` | Days of history to retain; `0` disables automatic deletion. |
| `flush.memory` | unset | Percentage checkpoint pairs. Each object uses `on` and `off`; both transitions trigger a flush. |

## Usage

CoCreate Server initializes the module with its server instance:

```js
import ServerTelemetry from "@cocreate/telemetry";

const telemetry = await ServerTelemetry.init(server);
```

The initialized service exposes:

| Method | Description |
| --- | --- |
| `start()` | Starts or restarts collection. |
| `stop()` | Stops collection. |
| `get()` | Returns the latest telemetry snapshot. |
| `read()` | Collects and returns one snapshot. |
| `save()` | Aggregates and persists the buffered samples. |
| `send(component, data)` | Adds or updates custom metrics for a component. |
| `readCpuInfo()` | Reads the raw CPU tick snapshot. |
| `readMemoryInfo()` | Reads current host memory information. |
| `readSwapInfo()` | Reads Linux swap capacity and use. Other platforms report swap as unavailable. |
| `readUnreclaimableInfo()` | Reads Linux `Unevictable` and `Mlocked` memory counters. |
| `readMemoryPressureInfo()` | Reads Linux memory PSI stall metrics when the kernel exposes them. |

Other server components can contribute metrics without writing directly to the telemetry collection:

```js
server.telemetry.send("mesh", {
    connections: 12,
    organizations: 4
});
```

The latest registered values for each component are included in subsequent samples and aggregate records.

Each telemetry snapshot and persisted aggregate includes a separate `swap` object with total, available, and used capacity in KiB, plus interval min/max/average values and swap utilization percentages. On Linux, these values come from `/proc/meminfo`; when swap is disabled, percentage fields are `null` so zero swap use is not confused with an available swap cushion.

The `unreclaimable` object records `Unevictable` and `Mlocked` memory in KiB, with interval min/max/average values. `Mlocked` is a subset of `Unevictable`; do not add the two values together. The `memoryPressure` object records Linux PSI `some` and `full` stall percentages for the kernel's 10-, 60-, and 300-second windows, plus cumulative stall time in microseconds. Persisted records include interval min/max/average values for each rolling PSI percentage.

## Installation

```bash
npm install @cocreate/telemetry
```

or:

```bash
yarn add @cocreate/telemetry
```

## License

CoCreate Server Telemetry is licensed under the GNU Affero General Public License v3.0. See [LICENSE](LICENSE).
