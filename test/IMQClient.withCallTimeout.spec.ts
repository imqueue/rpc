/*!
 * withCallTimeout tests
 *
 * I'm Queue Software Project
 * Copyright (C) 2026  imqueue.com <support@imqueue.com>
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
import './mocks/index.js';
import { describe, it, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
    IMQClient,
    IMQService,
    expose,
    remote,
    scopedCallTimeout,
    withCallTimeout,
} from '../index.js';
import { logger } from './mocks/index.js';

const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

class SlowClient extends IMQClient {
    @remote()
    public async ping(): Promise<string> {
        return this.remoteCall<string>(...arguments);
    }
}

let hold = Promise.resolve();

class SlowLocal extends IMQService {
    @expose()
    public async ping() {
        await hold;

        return 'pong';
    }
}

/** Settles with how long a call took to time out, or 'answered' */
const outcome = async (call: Promise<unknown>): Promise<string> => {
    try {
        await call;

        return 'answered';
    } catch (err: any) {
        return err.code;
    }
};

describe('withCallTimeout', () => {
    let client: any;

    /** A client whose queue sends and never hears back */
    const deaf = async (callTimeout?: number) => {
        client = new SlowClient({ logger, local: false, callTimeout });
        await client.start();
        mock.method(client.imq, 'send', async () => 'id');

        return client;
    };

    /** A client whose queue answers after `ms` */
    const answering = async (ms: number, callTimeout?: number) => {
        client = new SlowClient({ logger, local: false, callTimeout });
        await client.start();

        const imq = client.imq;

        mock.method(imq, 'send', async (_to: string, request: any) => {
            setTimeout(
                () => imq.emit('message', { to: 'id', request, data: 'pong' }),
                ms,
            );

            return 'id';
        });

        return client;
    };

    afterEach(async () => {
        mock.restoreAll();
        await client?.destroy();
    });

    it('leaves a call outside any scope to the client option', async () => {
        await deaf(30);

        const started = Date.now();

        assert.equal(await outcome(client.ping()), 'IMQ_RPC_CALL_TIMEOUT');
        assert.ok(Date.now() - started < 500);
        assert.equal(scopedCallTimeout(), undefined);
    });

    it('gives a call a shorter limit than the option', async () => {
        await deaf(60000);

        const started = Date.now();
        const result = await withCallTimeout(30, () => outcome(client.ping()));

        assert.equal(result, 'IMQ_RPC_CALL_TIMEOUT');
        assert.ok(Date.now() - started < 500);
    });

    it('gives a call a longer limit than the option', async () => {
        await answering(120, 30);

        assert.equal(await outcome(client.ping()), 'IMQ_RPC_CALL_TIMEOUT');
        assert.equal(
            await withCallTimeout(1000, () => outcome(client.ping())),
            'answered',
        );
    });

    it('lifts the limit with 0, a negative number or Infinity', async () => {
        await answering(120, 30);

        for (const ms of [0, -1, Infinity]) {
            assert.equal(
                await withCallTimeout(ms, () => outcome(client.ping())),
                'answered',
                String(ms),
            );
        }
    });

    it('lets the innermost scope win, until it ends', async () => {
        await answering(120);

        await withCallTimeout(30, async () => {
            assert.equal(
                await withCallTimeout(1000, () => outcome(client.ping())),
                'answered',
            );
            assert.equal(await outcome(client.ping()), 'IMQ_RPC_CALL_TIMEOUT');
        });
    });

    it('reaches calls after an await and in a timer started inside', async () => {
        await deaf();

        const results = await withCallTimeout(30, async () => {
            await later(5);

            const afterAwait = outcome(client.ping());
            const inTimer = new Promise<string>(resolve =>
                setTimeout(() => resolve(outcome(client.ping())), 5),
            );

            return Promise.all([afterAwait, inTimer]);
        });

        assert.deepEqual(results, [
            'IMQ_RPC_CALL_TIMEOUT',
            'IMQ_RPC_CALL_TIMEOUT',
        ]);
    });

    it('refuses a limit that is not a number', () => {
        assert.throws(() => withCallTimeout(NaN, () => 1), TypeError);
        assert.throws(() => withCallTimeout('5' as any, () => 1), TypeError);
    });

    it('returns what the work returns, synchronous or not', async () => {
        assert.equal(
            withCallTimeout(10, () => scopedCallTimeout()),
            10,
        );
        assert.equal(await withCallTimeout(10, async () => 'done'), 'done');
    });
});

describe('withCallTimeout on a local service', () => {
    const service = new SlowLocal({ logger, local: true }, 'SlowLocal');

    before(async () => service.start());
    after(async () => service.destroy());

    it('limits an in-process call too', async () => {
        let release: () => void = () => undefined;

        hold = new Promise(resolve => (release = resolve));

        const caller: any = new SlowClient(
            { logger, callTimeout: 60000 },
            'SlowLocal',
        );
        const started = Date.now();
        const result = await withCallTimeout(30, () => outcome(caller.ping()));

        release();
        await caller.destroy();

        assert.equal(result, 'IMQ_RPC_CALL_TIMEOUT');
        assert.ok(Date.now() - started < 500);
    });
});
