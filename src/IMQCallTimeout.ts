/*!
 * IMQCallTimeout implementation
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
import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<number>();

/**
 * Runs `fn` with a time limit of its own for every client call made inside
 * it, in place of the client's {@link IMQClientOptions.callTimeout}.
 *
 * @example
 * ```typescript
 * const report = await withCallTimeout(120000, () => reports.build(id));
 * ```
 *
 * @param ms - the limit in milliseconds, as `callTimeout` takes it: `0`, a
 *        negative number or `Infinity` means no limit
 * @param fn - the work whose calls get this limit
 * @returns what `fn` returns
 *
 * @remarks
 * The scope covers every call made inside it, on any client, including calls
 * made after an `await`, in a callback or timer started inside it, and calls
 * a local (in-process) service makes while answering one. A scope inside a
 * scope replaces it until the inner one ends. A requested {@link IMQDelay}
 * still adds to the limit. Outside a scope, each client uses its own
 * `callTimeout`, exactly as before. Nothing about the call on the wire
 * changes: the limit is the caller's alone.
 */
export function withCallTimeout<T>(ms: number, fn: () => T): T {
    if (typeof ms !== 'number' || Number.isNaN(ms)) {
        throw new TypeError(`withCallTimeout: ms must be a number, got ${ms}`);
    }

    return storage.run(Number.isFinite(ms) ? ms : 0, fn);
}

/**
 * The call time limit of the innermost {@link withCallTimeout} scope, or
 * `undefined` outside any scope
 */
export function scopedCallTimeout(): number | undefined {
    return storage.getStore();
}
