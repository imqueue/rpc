/*!
 * IMQ Unit Test Mocks: redis
 *
 * I'm Queue Software Project
 * Copyright (C) 2025  imqueue.com <support@imqueue.com>
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 * If you want to use this code in a closed source (commercial) project, you can
 * purchase a proprietary commercial license. Please contact us at
 * <support@imqueue.com> to get commercial licensing options.
 */
import { mock } from 'node:test';
import { moduleMockOptions } from './moduleMock.js';
import { EventEmitter } from 'node:events';
import { createHash, type Hash } from 'node:crypto';

function sha1(str: string) {
    let sha: Hash = createHash('sha1');
    sha.update(str);
    return sha.digest('hex');
}

/**
 * @implements {Redis}
 */
export class RedisClientMock extends EventEmitter {
    private static __queues__: any = {};
    private static __clientList: any = {};
    private __rt: any;
    private static __keys: any = {};
    // when each key set with an expiry lapses, in ms since the epoch
    private static __expires: Map<string, number> = new Map();
    private static __scripts: any = {};
    private __name: string = '';
    private static __ids: number = 0;
    // the id `CLIENT ID` answers with, unique per mock connection
    public __id: number = ++RedisClientMock.__ids;
    // total number of mock connections constructed (used by race tests)
    public static __constructed: number = 0;
    public connected: boolean = true;
    public status = 'ready';
    /**
     * The options the client was constructed with, as the real client exposes
     * them. `RedisCache` reads `options.tls` off a connection it is handed, so
     * the mock has to carry them.
     */
    public options: any;

    constructor(options: any = {}) {
        super();
        this.options = options;
        RedisClientMock.__constructed++;
        setTimeout(() => {
            this.emit('ready', this);
        });

        if (options.connectionName) {
            this.__name = options.connectionName;
            RedisClientMock.__clientList[options.connectionName] = true;
        }
    }

    public async connect(): Promise<void> {
        this.connected = true;
        this.status = 'ready';
    }

    public end() {
        this.disconnectMock();
    }

    public async quit(): Promise<void> {
        this.disconnectMock();
    }

    // Stops the blocking-pop polling loop: with the connection gone no
    // timer may be rescheduled, so a finished test process can exit
    // instead of being kept alive by an orphaned polling timeout.
    private disconnectMock(): void {
        this.connected = false;

        if (this.__rt) {
            clearTimeout(this.__rt);
            this.__rt = undefined;
        }
    }

    /**
     * Drops a key whose expiry passed, as the broker would. Expiry is judged
     * on read rather than by a timer, so a long TTL never keeps a finished
     * test process alive.
     */
    private static lapse(key: string): void {
        const at = RedisClientMock.__expires.get(key);

        if (at !== undefined && at <= Date.now()) {
            RedisClientMock.__expires.delete(key);
            delete RedisClientMock.__keys[key];
        }
    }

    /**
     * Answers as the broker does: `'OK'` when written, `null` when `NX`
     * found the key taken. @imqueue/core >= 3.12.1 takes its watcher lock with
     * `SET key token PX ttl NX` and checks for `'OK'`.
     */
    public async set(...args: any[]): Promise<'OK' | null> {
        const self = RedisClientMock;
        const cb = typeof args.at(-1) === 'function' ? args.pop() : undefined;
        const [key, val, ...rest] = args;
        const flags = rest.map((arg: any) => String(arg).toUpperCase());
        const px = flags.indexOf('PX');
        const ex = flags.indexOf('EX');

        self.lapse(key);

        if (flags.includes('NX') && self.__keys[key] !== undefined) {
            this.cbExecute(cb, null, null);

            return null;
        }

        self.__keys[key] = val;
        self.__expires.delete(key);

        if (px >= 0) {
            self.__expires.set(key, Date.now() + Number(rest[px + 1]));
        } else if (ex >= 0) {
            self.__expires.set(key, Date.now() + Number(rest[ex + 1]) * 1000);
        }

        this.cbExecute(cb, null, 'OK');

        return 'OK';
    }

    /**
     * Answers as the broker does: -2 for a missing key, -1 for a key with no
     * expiry, otherwise the ms left. @imqueue/core >= 3.12.0 reads it to tell
     * an expiring watcher lock from one left behind by a dead owner.
     */
    public async pttl(key: string): Promise<number> {
        RedisClientMock.lapse(key);

        if (RedisClientMock.__keys[key] === undefined) {
            return -2;
        }

        const at = RedisClientMock.__expires.get(key);

        return at === undefined ? -1 : at - Date.now();
    }

    /**
     * Runs the watcher-lock scripts of @imqueue/core >= 3.12.1, recognised by
     * the commands they call: take a lock judged abandoned (`pttl`, with or
     * without `PX`), renew one (`pexpire`) or release one (`del`) — each only
     * while the key still holds the caller's token. Any other script is a
     * no-op answering 0.
     */
    public async eval(
        script: string,
        _n: number,
        key: string,
        ...argv: any[]
    ): Promise<number> {
        const self = RedisClientMock;

        self.lapse(key);

        const held = self.__keys[key];

        if (/'pttl'/.test(script)) {
            const withTtl = /'PX'/.test(script);
            const judged = withTtl ? argv[2] : argv[1];

            if (
                held === undefined ||
                self.__expires.has(key) ||
                held !== judged
            ) {
                return 0;
            }

            self.__keys[key] = argv[0];

            if (withTtl) {
                self.__expires.set(key, Date.now() + Number(argv[1]));
            }

            return 1;
        }

        if (held === undefined || held !== argv[0]) {
            return 0;
        }

        if (/'pexpire'/.test(script)) {
            self.__expires.set(key, Date.now() + Number(argv[1]));

            return 1;
        }

        if (/'del'/.test(script)) {
            delete self.__keys[key];
            self.__expires.delete(key);

            return 1;
        }

        return 0;
    }

    public async get(...args: any[]): Promise<string> {
        const [key] = args;
        RedisClientMock.lapse(key);
        const val = RedisClientMock.__keys[key];
        const cb = args.pop();
        typeof cb === 'function' && cb(null, val);
        return val;
    }

    public setnx(...args: any[]): number {
        const self = RedisClientMock;
        const key = args.shift();
        let result = 0;
        if (/:watch:lock$/.test(key)) {
            if (typeof self.__keys[key] === 'undefined') {
                self.__keys[key] = args.shift();
                result = 1;
            }
        }

        this.cbExecute(args.pop(), null, result);

        return result;
    }

    public lpush(key: string, value: any, cb?: any): number {
        const self = RedisClientMock;
        if (!self.__queues__[key]) {
            self.__queues__[key] = [];
        }
        self.__queues__[key].push(value);
        this.cbExecute(cb, null, 1);
        return 1;
    }

    public async brpop(...args: any[]): Promise<string[]> {
        const [key, timeout, cb] = args;
        const q = RedisClientMock.__queues__[key] || [];
        if (!q.length) {
            this.__rt && clearTimeout(this.__rt);

            if (!this.connected) {
                // disconnected: stay pending forever without scheduling a
                // timer, so the event loop is free to drain
                return new Promise(() => undefined);
            }

            return new Promise(resolve => {
                this.__rt = setTimeout(
                    () => resolve(this.brpop(key, timeout, cb)),
                    timeout || 100,
                );
            });
        } else {
            const result = [key, q.shift()];

            this.cbExecute(cb, null, [key, q.shift()]);

            return result;
        }
    }

    public async brpoplpush(
        from: string,
        to: string,
        timeout: number,
        cb?: Function,
    ): Promise<string> {
        const fromQ = (RedisClientMock.__queues__[from] =
            RedisClientMock.__queues__[from] || []);
        const toQ = (RedisClientMock.__queues__[to] =
            RedisClientMock.__queues__[to] || []);
        if (!fromQ.length) {
            this.__rt && clearTimeout(this.__rt);

            if (!this.connected) {
                // see brpop(): no rescheduling after disconnect
                return new Promise(() => undefined);
            }

            return new Promise(resolve => {
                this.__rt = setTimeout(
                    () => resolve(this.brpoplpush(from, to, timeout, cb)),
                    timeout || 100,
                );
            });
        } else {
            toQ.push(fromQ.shift());
            cb && cb(null, '1');

            return '1';
        }
    }

    public lrange(
        key: string,
        start: number,
        stop: number,
        cb?: Function,
    ): boolean {
        const q = (RedisClientMock.__queues__[key] =
            RedisClientMock.__queues__[key] || []);
        const result = q.splice(start, stop);
        this.cbExecute(cb, null, result);
        return result;
    }

    public scan(...args: any[]): (string | string[])[] {
        const cb = args.pop();
        const qs = RedisClientMock.__queues__;
        const found: string[] = [];
        for (let q of Object.keys(qs)) {
            if (q.match(/worker/)) {
                found.push(q);
            }
        }
        const result = ['0', found];
        this.cbExecute(cb, null, result);
        return result;
    }

    public script(...args: any[]): unknown {
        const cmd = args.shift();
        const scriptOrHash = args.shift();
        const cb = args.pop();
        const isCb = typeof cb === 'function';

        if (cmd === 'LOAD') {
            const hash = sha1(scriptOrHash);
            RedisClientMock.__scripts[hash] = scriptOrHash;
            isCb && cb(null, hash);
            return hash;
        }
        if (cmd === 'EXISTS') {
            const hash = RedisClientMock.__scripts[scriptOrHash] !== undefined;

            isCb && cb(null, hash);

            return [Number(hash)];
        }

        return [0];
    }

    public client(...args: any[]): string | boolean {
        const self = RedisClientMock;
        const cmd = args.shift();
        // only a trailing function is a callback: `CLIENT UNBLOCK <id>` ends
        // with the id, which must stay an argument
        const cb =
            typeof args[args.length - 1] === 'function'
                ? args.pop()
                : undefined;
        const name = args.shift();

        if (cmd === 'LIST') {
            const result = Object.keys(self.__clientList)
                .map((name: string, id: number) => `id=${id} name=${name}`)
                .join('\n');

            this.cbExecute(cb, null, result);
            return result;
        } else if (cmd === 'SETNAME') {
            this.__name = name;
            self.__clientList[name] = true;
        } else if (cmd === 'ID') {
            // ioredis returns a promise; @imqueue/core >= 3.7.0 asks a reader
            // connection for its id with `client('ID').then(...)`
            return Promise.resolve(this.__id) as any;
        } else if (cmd === 'UNBLOCK') {
            // no mock connection ever blocks, so there is nothing to release
            return Promise.resolve(0) as any;
        }

        this.cbExecute(cb, null, true);
        return true;
    }

    public exists(...args: any[]): boolean {
        const key = args.shift();
        RedisClientMock.lapse(key);
        const result = RedisClientMock.__keys[key] !== undefined;
        this.cbExecute(args.pop(), null, result);
        return result;
    }

    public async psubscribe(...args: any[]): Promise<number> {
        this.cbExecute(args.pop(), null, 1);
        return 1;
    }

    public evalsha(...args: any[]): boolean {
        this.cbExecute(args.pop());
        return true;
    }

    public async del(...args: any[]): Promise<number> {
        const self = RedisClientMock;
        let count = 0;
        for (let key of args) {
            if (self.__keys[key] !== undefined) {
                delete self.__keys[key];
                self.__expires.delete(key);
                count++;
            }
            if (self.__queues__[key] !== undefined) {
                delete self.__queues__[key];
                count++;
            }
        }
        this.cbExecute(args.pop(), count);
        return count;
    }

    public zadd(...args: any[]): boolean {
        const [key, score, value, cb] = args;
        const timeout = score - Date.now();
        setTimeout(() => {
            const toKey = key.split(/:/).slice(0, 2).join(':');
            this.lpush(toKey, value);
        }, timeout);
        this.cbExecute(cb);
        return true;
    }

    public disconnect(): boolean {
        delete RedisClientMock.__clientList[this.__name];
        if (this.__rt) {
            clearTimeout(this.__rt);
            delete this.__rt;
        }
        return true;
    }

    public async config(): Promise<boolean> {
        return true;
    }

    private cbExecute(cb: any, ...args: any[]): void {
        if (typeof cb === 'function') {
            cb(...args);
        }
    }
}

const Redis = RedisClientMock;

// The mock must serve both worlds: ESM sources bind the named `Redis`
// export directly, while CommonJS-style consumers read properties off the
// default (`module.exports`) object — so both shapes are registered.
mock.module(
    'ioredis',
    moduleMockOptions({
        default: { __esModule: true, Redis, default: Redis },
        Redis,
    }),
);

// @ts-ignore
export * from 'ioredis';

export { Redis };

export default Redis;
