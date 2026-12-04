# I Message Queue RPC (@imqueue/rpc)

[![Build Status](https://img.shields.io/github/actions/workflow/status/imqueue/rpc/build.yml)](https://github.com/imqueue/rpc/actions/workflows/build.yml)
[![npm version](https://img.shields.io/npm/v/@imqueue/rpc)](https://www.npmjs.com/package/@imqueue/rpc)
[![License](https://img.shields.io/badge/license-GPL-blue.svg)](https://github.com/imqueue/rpc/blob/master/LICENSE)

RPC-like client-service implementation over messaging queue. This module
provides base set of abstract classes and decorators to build services and 
clients for them.

**Documentation:** full guides, tutorial and API reference at
[imqueue.org](https://imqueue.org/). Commercial licensing & support for
closed-source products at [imqueue.com](https://imqueue.com/). Related packages:
[@imqueue/core](https://github.com/imqueue/core) (the message queue this builds
on) and [@imqueue/cli](https://github.com/imqueue/cli) (scaffolding & client
generation).

**Using an AI assistant?** Point it at [imqueue.org/llms.txt](https://imqueue.org/llms.txt)
for a machine-readable index of the docs, or see [AGENTS.md](./AGENTS.md). Current
version, licence and Node floor for every package:
[imqueue.org/status.json](https://imqueue.org/status.json).

## Why?

To provide fast and reliable way of communication between backend services.

IMQ-RPC provides a simple and reliable solution, using which developer can focus
exactly on business logic implementation and be assured the services 
inter-communication is handled properly, performs fast and is scalable enough
to handle any load.

## Installation

~~~bash
npm i --save @imqueue/rpc
~~~

## Usage

For next examples it is expected redis server is running on `localhost:6379`.

### 1. Building Service

When building service doc-blocks for exposed service methods are mandatory.
First of all it guarantees good level of documentation. From other hand
it provides better types information for building service clients and complex
types usages.

File `service.ts`:

~~~typescript
import { IMQService, expose } from '@imqueue/rpc';

class Hello extends IMQService {

    /**
     * Says hello using given name
     *
     * @param {string} [name] - name to use withing hello message
     * @returns {string} - hello string
     */
    @expose()
    public hello(name?: string): string {
        return `Hello, ${name}!`;
    }

}

(async () => {
    const service = new Hello();
    await service.start();
})();
~~~

### 2. Building Client

There are 3 ways of building service clients:

  1. **Writing/updating clients manually.**
     In this case you will be fully responsible for maintaining clients
     code but will have an ability to extend client code as you wish.
  1. **Generating/updating clients automatically using IMQClient.create() 
     at runtime.**
     This will give an ability do not care about the need to keep client
     code up-to-date with the service changes. Each time client started it
     will re-generate its interface and will reflect all changes made on
     service side. BTW, this method has disadvantages in code development
     and maintenance (especially from TypeScript usage perspective) which
     are directly related to dynamic module creation, compilation and loading.
     There will be problems using service complex types interfaces in 
     TypeScript. From perspective of JavaScript usage it is OK.
  1. **Generating/updating pre-compiled clients automatically using 
     IMQClient.create()**
     This will require additional actions on client side to update its codebase
     each time the service changed its interfaces. BTW it gives an advantage
     of full support of all typing features on TypeScript side and provides
     automated way to manage clients up-to-date state.

File: `client.ts` (manually written client example):

~~~typescript
import { IMQClient, IMQDelay, remote } from '@imqueue/rpc';

class HelloClient extends IMQClient {

    /**
     * Says hello using given name
     *
     * @param {string} name
     * @returns {Promise<string>}
     */
    @remote()
    public async hello(name?: string, delay?: IMQDelay): Promise<string> {
        return await this.remoteCall<string>(...arguments);
    }

}

(async () => {
    try {
        const client = new HelloClient();
        await client.start();

        // client is now ready for use

        console.log(await client.hello('IMQ'));
    }

    catch (err) {
        console.error(err);
    }
})();
~~~

Using dynamically built clients (for the same service described above):

~~~typescript
import { IMQClient } from '@imqueue/rpc';

(async () => {
    try {
        const hello: any = await IMQClient.create('Hello');
        const client = new hello.HelloClient();

        await client.start();

        console.log(await client.hello('IMQ'));

        await client.destroy();
    }

    catch (err) {
        console.error(err);
    }
})();
~~~

In this case above, `IMQClient.create()` will automatically generate client
code, compiles it to JS, loads and returns compiled module. As far as it 
happens at runtime there is no possibility to refer type information
properly, but there is no need to take care if the client up-to-date with
the service code base. Each time client created it will be re-generated.

BTW, `IMQClient.create()` supports a source code generation without a module
loading as well: 

~~~typescript
import { IMQClient } from '@imqueue/rpc';

(async () => {
    await IMQClient.create('Hello', {
        path: './clients',
        compile: false
    });
})();
~~~

In this case client code will be generated and written to a corresponding
file `./clients/Hello.ts` under specified path. Then it can be compiled and
imported within your project build process, and referred in your code
as expected:

~~~typescript
import { hello } from './clients/Hello';

(async () => {
    const client = new hello.HelloClient();
    await client.start();
    console.log(client.hello('IMQ'));
})();
~~~

In this case all complex types defined within service implementation
will be available under imported namespace of the client.

## Complex Types

To expose complex (object) types as service method arguments or return values,
annotate the class with `@classType()` and its fields with `@property()`:

~~~typescript
import { classType, property, expose, IMQService } from '@imqueue/rpc';

@classType()
class Address {
    @property('string')
    country: string;

    @property('string', true)
    zipCode?: string; // optional
}

@classType()
class User {
    @property('string')
    firstName: string;

    @property('Array<Address>', true)
    addresses?: Address[];
}

class UserService extends IMQService {
    /**
     * Persists the given user
     *
     * @param {User} user - user to save
     * @returns {Promise<boolean>}
     */
    @expose()
    public async save(user: User): Promise<boolean> {
        // User and Address are now exposed to generated clients
        return true;
    }
}
~~~

The `@classType()` class decorator is **required** on every class that uses
`@property()` — without it the type will not be registered and will not appear
in generated clients. (Indexed types use `@indexed()`, which registers `@property`
fields as well.)

## Requirements

This package uses **standard (TC39) decorators**. Consuming projects must set,
in their `tsconfig.json`:

~~~json
{
  "compilerOptions": {
    "experimentalDecorators": false,
    "removeComments": false,
    "lib": ["es2023", "esnext.decorators"]
  }
}
~~~

Because standard decorators provide no runtime type reflection (there is no
`emitDecoratorMetadata`), the RPC layer derives argument and return types from
**JSDoc**. Therefore **every exposed method must be documented with JSDoc**
`@param`/`@returns` tags carrying the types (as shown in the examples above),
and `removeComments` must remain `false` so those comments survive compilation.
Undocumented parameters fall back to `any` in generated clients.

## Encrypting the method cache

`RedisCache` opens its own connection to Redis, separate from the queue's, and
it takes the same `tls` option:

```typescript
import { IMQCache, RedisCache } from '@imqueue/rpc';
import { readFileSync } from 'node:fs';

IMQCache.register(RedisCache, {
    prefix: 'my-service',
    tls: { ca: readFileSync('/etc/redis-tls/ca.crt') },
});
```

With `tls` unset the `IMQ_REDIS_TLS*` environment variables are consulted — the
same ones `@imqueue/core` reads — so one setting encrypts a service's queues
and its method cache together. Pass `false` to decline that fallback.

Two things to know about the connection itself. It is opened **once per
process** and shared by every `RedisCache` instance, so the first
initialization decides its transport; a later one asking for something
different is warned rather than silently given what already exists. And `conn`
still lets a service hand the cache a connection it already has — a running
queue's writer, for example — in which case the cache inherits whatever
transport that connection was opened with.

## Graceful shutdown

By default a service signalled mid-request abandons it: the signal handler
starts `destroy()` without awaiting it and force-exits after
`IMQ_SHUTDOWN_TIMEOUT`, so the handler never finishes, no reply is published,
and the caller waits on a promise that never settles.

Opt into draining and `SIGTERM`/`SIGINT` instead stop consuming, wait for the
requests already in flight, then tear down and exit `0`:

~~~bash
IMQ_DRAIN_ENABLE=1
~~~

| variable | option | default | meaning |
|---|---|---|---|
| `IMQ_DRAIN_ENABLE` | `drain` | `0` | run a drain on `SIGTERM`/`SIGINT` |
| `IMQ_DRAIN_TIMEOUT` | `drainTimeout` | `4000` | drain budget, milliseconds |

~~~typescript
const service = new UserService({ drain: true, drainTimeout: 4000 });
~~~

Both are read numerically, like the rest of the `IMQ_*` family — and a
non-numeric value throws at construction rather than silently reading as *off*.
Every `@expose()`d method is tracked automatically; there is nothing to wrap.

The 4000 ms default sits inside the `imq stop` CLI's five-second
`SIGTERM`-to-`SIGKILL` window, which is tighter than Kubernetes'
30-second `terminationGracePeriodSeconds` — raise it for a cluster deployment if
your handlers need longer.

Two things to know. Enabling the drain forces `handleSignals: false` on the
service's queue, because the queue layer's own handler exits without waiting;
and the drain takes over the signal handlers this framework registered — by
exact function reference, so handlers installed by other libraries are
untouched. A second signal during a drain exits immediately.

Delivery remains **at-least-once** either way. A drain narrows the window in
which in-flight work is lost; `SIGKILL`, an OOM kill or a lost node still take
it, so handlers must stay idempotent.

### A host that owns shutdown

A client installs signal handlers too: on `SIGTERM`, `SIGINT`, `SIGHUP` or
`SIGQUIT` it destroys itself — abandoning the calls still waiting for an
answer — and exits the process after `IMQ_SHUTDOWN_TIMEOUT`. In a process whose
job is something else, such as an HTTP gateway holding clients, that exit cuts
the host's own shutdown short. Pass `handleSignals: false` and neither the
client nor its queue installs a handler; the host stops taking work, lets what
it accepted finish, and only then destroys the client:

~~~typescript
import express from 'express';
import { userService } from './clients/UserService.js';

const client = new userService.UserClient({
    handleSignals: false, // this process's shutdown is the gateway's
    callTimeout: 5000,
});

await client.start();

let stopping = false;
const app = express();

app.use((_req, res, next) => {
    // once stopping, every answer closes its connection, so keep-alive
    // callers reconnect to another instance instead of holding this one open
    if (stopping) {
        res.set('Connection', 'close');
    }

    next();
});
app.get('/ready', (_req, res) => res.status(stopping ? 503 : 200).end());
app.get('/users/:id', async (req, res) => {
    res.json(await client.get(req.params.id));
});

const server = app.listen(8080);

async function shutdown(): Promise<void> {
    stopping = true;

    // accept no new connection; resolves once the last open one has ended
    const closed = new Promise<void>(resolve => server.close(() => resolve()));

    server.closeIdleConnections();

    // stay inside the orchestrator's grace period whatever the callers do
    const deadline = setTimeout(() => server.closeAllConnections(), 10_000);

    await closed; // every request already accepted has been answered
    clearTimeout(deadline);
    await client.destroy(); // so no call is left in flight
    process.exit(0);
}

// `once`: a second signal finds no handler and ends the process at once
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
~~~

`handleSignals: false` has to be on every client and service in the process:
the handlers are process-wide, so any one that leaves the default in place
still exits the process on a signal. On a service the option stops the
fixed-timer handlers the same way, except that a drain, when enabled, still
handles `SIGTERM`/`SIGINT` — add `drain: false` to own those as well.

## Serving a service in process

A service may also run inside the process of its caller. Start it with
`local: true` and every client in that process calls it directly, through the
same `@expose()`d methods and the same generated client, with no trip through
the queue:

~~~typescript
const service = new UserService({ local: true });

await service.start();

const client = new userService.UserClient();

await client.start();
await client.get('42'); // answered in this process
~~~

Which services share a process is a deployment choice: nothing in the service
or the client changes, and the same service runs standalone where `local` is
off.

What stays the same:

- **The queue is still served.** A client in another process, a call made with
  an `IMQDelay` (the queue holds it until it is due) and `publish()` work as
  before.
- **Values travel as the queue carries them.** The request and the answer are
  each copied through JSON, so a `Date` arrives as its ISO string, a class
  instance as a plain object, `undefined` properties are dropped and
  `undefined` array items become `null`, and neither side can change an object
  the other holds.
- **Errors are the same plain `{ code, message, … }` objects**, hooks run as
  they do (`beforeCall`, `wrapCall` and `afterCall` on both sides), `callTimeout`
  applies, and `callTiming()` splits the call, its `transit` now being the two
  copies and the wait for the event loop.

What differs:

- An answer that cannot be written as JSON (a `BigInt`, a cycle) rejects at once
  with `IMQ_RPC_CALL_ERROR`, where through the queue the service failed to send
  it and the call timed out.
- A service served in process belongs to its host: it installs no signal
  handlers, does not drain, starts no metrics server and cannot fork workers
  (`multiProcess`). Destroy it from the host's own shutdown — and give the
  host's clients `handleSignals: false` too (see
  [A host that owns shutdown](#a-host-that-owns-shutdown)), or theirs still
  exit the process first.
- A client with `local: false` sends every call through the queue regardless.

The service and the client need not share one copy of this package — a host
that loads a service from its own directory loads that service's own
`@imqueue/rpc` beside its own — so long as both are 3.11 or later.
`localServiceNames()` lists what a process serves itself.

## Replies without the request

A reply echoes the whole request it answers, every argument included, and an
error reply also carries the arguments in `error.args`. A caller that sends a
large argument gets it back with every answer. Start the service with
`echoRequest: false` and a reply's `request` holds only `from` and
`method`, and an error reply has no `args`:

~~~typescript
const service = new UserService({ echoRequest: false });
~~~

That is all a client reads from a reply. A reply it cannot match to a call is
re-emitted by `request.method`, which is still there, so clients of any
version read these replies as before, and services and clients can be
upgraded in either order. Only what is sent changes: the service's own
`beforeCall`, `wrapCall` and `afterCall` hooks, and its log of a failed
call, still see the full request. A call served in process gets the same
trimmed reply.

On a local Redis 7, with the service in its own process and a 100 KB
argument, one caller made 1,320–1,380 calls/s with the echo and 1,910–2,660
without it. With 50 callers the client's own sending of 100 KB per call was
the limit and both modes made about 4,100 calls/s. Each reply shrank from
about 100 KB to a few hundred bytes.

## A time limit for one piece of work

`callTimeout` is a client's limit for every call it makes. Where one piece of
work needs a different limit (a report that takes two minutes, a health check
that must answer in one second), wrap it in `withCallTimeout` rather than
keeping a second client with another `callTimeout`:

```typescript
import { withCallTimeout } from '@imqueue/rpc';

const report = await withCallTimeout(120000, () => reports.build(id));
```

The scope covers every call made inside it, on any client: calls after an
`await`, in a callback or timer started inside it, and calls an in-process
service makes while answering one. The innermost scope wins. `0`, a negative
number or `Infinity` means no limit, as with `callTimeout`; a requested
delay still adds to the limit. Outside any scope a call works exactly as
before, and the scope changes nothing that is sent: the limit is the caller's
alone.

## Notes

For image containers builds assign machine UUID in `/etc/machine-id` and 
`/var/lib/dbus/machine-id` respectively. UUID should be assigned once on
a first build then re-used each new build to make it work consistently.

## License

This project is licensed under the GNU General Public License v3.0.
See the [LICENSE](LICENSE)
