/*!
 * IMQService echoRequest Unit Tests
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
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { logger } from './mocks/index.js';
import {
    IMQClient,
    IMQService,
    type IMQRPCRequest,
    expose,
    remote,
} from '../index.js';

class EchoShop extends IMQService {
    @expose()
    public weigh(parcel: { content: string }) {
        return parcel.content.length;
    }

    @expose()
    public refuse(parcel: { content: string }) {
        const error: any = new Error(`refused ${parcel.content.length}`);

        error.code = 'SHOP_REFUSED';
        throw error;
    }
}

class EchoShopClient extends IMQClient {
    @remote()
    public async weigh(parcel: { content: string }) {
        return await this.remoteCall<number>(...arguments);
    }

    @remote()
    public async refuse(parcel: { content: string }) {
        return await this.remoteCall<number>(...arguments);
    }
}

const parcel = { content: 'x'.repeat(1000) };
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

/** Answers one queued request and returns what was sent and what hooks saw */
const answer = async (options: object, method: string) => {
    const seen: any[] = [];
    const service: any = new EchoShop({
        logger,
        afterCall: async (request: any, response: any) => {
            seen.push({ request, response });
        },
        ...options,
    });
    const request: IMQRPCRequest = {
        from: 'EchoClient',
        method,
        args: [parcel],
        metadata: { trace: 't' } as any,
    };
    const sent = mock.method(service.imq, 'send');

    await service.start();
    service.imq.emit('message', request, uuid());
    await settle();
    await service.destroy();

    return {
        sent: sent.mock.calls[0].arguments[1] as any,
        to: sent.mock.calls[0].arguments[0],
        seen: seen[0],
    };
};

describe('IMQService echoRequest', () => {
    it('echoes the whole request by default', async () => {
        const { sent, to } = await answer({}, 'weigh');

        assert.equal(to, 'EchoClient');
        assert.deepEqual(sent.request.args, [parcel]);
        assert.deepEqual(sent.request.metadata, { trace: 't' });
        assert.equal(sent.data, 1000);
    });

    it('keeps the arguments in an error reply by default', async () => {
        const { sent } = await answer({}, 'refuse');

        assert.equal(sent.error.code, 'SHOP_REFUSED');
        assert.deepEqual(JSON.parse(sent.error.args), [parcel]);
    });

    it('sends only from and method when set false', async () => {
        const { sent, to, seen } = await answer(
            { echoRequest: false },
            'weigh',
        );

        assert.equal(to, 'EchoClient');
        assert.deepEqual(sent.request, { from: 'EchoClient', method: 'weigh' });
        assert.equal(sent.data, 1000);
        assert.deepEqual(seen.request.args, [parcel]);
        assert.deepEqual(seen.response.request.args, [parcel]);
    });

    it('sends an error reply without arguments, hooks and log keep them', async () => {
        const warn = mock.method(logger, 'warn');
        const { sent, seen } = await answer({ echoRequest: false }, 'refuse');
        const missing = await answer({ echoRequest: false }, 'nowhere');
        const logged = warn.mock.calls.map((call: any) => call.arguments[0]);

        warn.mock.restore();
        assert.equal(sent.error.code, 'SHOP_REFUSED');
        assert.equal(sent.error.message, 'refused 1000');
        assert.equal('args' in sent.error, false);
        assert.deepEqual(JSON.parse(seen.response.error.args), [parcel]);
        assert.equal(missing.sent.error.code, 'IMQ_RPC_NO_METHOD');
        assert.equal('args' in missing.sent.error, false);
        assert.ok(
            logged.some(
                (line: any) =>
                    line?.code === 'IMQ_RPC_NO_METHOD' &&
                    JSON.parse(line.args)[0].content === parcel.content,
            ),
            'the service log keeps the arguments',
        );
    });

    it('re-emits an unmatched trimmed reply by method', async () => {
        const client: any = new EchoShopClient({ logger }, 'EchoShopOrphan');
        const got: any[] = [];

        await client.start();
        client.on('weigh', (message: any) => got.push(message));
        client.imq.emit('message', {
            to: uuid(),
            request: { from: client.name, method: 'weigh' },
            data: 1000,
            error: null,
        });
        await client.destroy();

        assert.equal(got.length, 1);
        assert.equal(got[0].data, 1000);
    });

    it('answers an in-process call trimmed the same way', async () => {
        const service = new EchoShop(
            { logger, local: true, echoRequest: false },
            'EchoShopLocal',
        );
        const responses: any[] = [];
        const client: any = new EchoShopClient(
            {
                logger,
                afterCall: async (_request: any, response: any) => {
                    responses.push(response);
                },
            },
            'EchoShopLocal',
        );

        await service.start();
        await client.start();

        try {
            assert.equal(await client.weigh(parcel), 1000);
            await assert.rejects(client.refuse(parcel), (error: any) => {
                assert.equal(error.code, 'SHOP_REFUSED');
                assert.equal('args' in error, false);

                return true;
            });
            assert.deepEqual(Object.keys(responses[0].request).sort(), [
                'from',
                'method',
            ]);
            assert.equal(responses[0].request.method, 'weigh');
        } finally {
            await client.destroy();
            await service.destroy();
        }
    });
});
