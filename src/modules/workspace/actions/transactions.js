'use strict';

import { resolveWorkspaceHandle } from '../lib/handle.js';

const paths = (entry) => (entry.moved
    ? `${[entry.moved.from].flat().join(',')} -> ${[entry.moved.to].flat().join(',')}`
    : (entry.paths || []).join(', '));

export default {
    name: 'transactions',
    aliases: ['log'],
    description: 'Show what was ingested, changed, filed or deleted in a workspace (newest first)',
    positional: [{ name: 'address' }],
    flags: {
        op: 'string', // insert,update,move,link,unlink,delete or tree (comma-separated)
        schema: 'string', // email, note, tab, file, ...
        by: 'string', // rule, hook, system, user:jane@corp.tld, or a prefix: user: / agent:
        handler: 'string', // what one rule or hook file wrote: its rule id or file path
        path: 'string', // ctx:/projects, dir:/Archive, backends:/imap, or a bare /path
        doc: 'string', // history of one document id
        q: 'string', // text anywhere in the entry
        since: 'string', // ISO time
        until: 'string', // ISO time
        before: 'string', // cursor printed by the previous page
        limit: 'string', // entries per page (default 100)
    },
    async run(ctx) {
        const handle = resolveWorkspaceHandle(ctx);
        const params = {};
        for (const key of ['op', 'schema', 'by', 'handler', 'path', 'q', 'since', 'until', 'before']) {
            if (ctx.flags[key]) params[key] = ctx.flags[key];
        }
        if (ctx.flags.doc) params.documentId = Number(ctx.flags.doc);
        if (ctx.flags.limit) params.limit = Number(ctx.flags.limit) || 100;

        const { entries = [], nextBefore = null } = await handle.api.workspaces.transactions(handle.id, params);
        if (!entries.length) {
            ctx.io.warn('No transactions match');
            return;
        }
        ctx.io.output(entries.map((entry) => ({
            ts: entry.ts,
            op: entry.op,
            id: entry.id ?? '',
            schema: entry.schema ?? '',
            title: entry.title ?? '',
            from: entry.from ?? '',
            paths: paths(entry),
            by: entry.by + (entry.handler ? ` ${entry.handler}` : '') + (entry.via ? ` (${entry.via})` : ''),
        })), { columns: ['ts', 'op', 'id', 'schema', 'title', 'from', 'paths', 'by'] });
        if (nextBefore) ctx.io.info(`More: --before '${nextBefore}'`);
    },
};
