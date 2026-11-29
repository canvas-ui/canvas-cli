'use strict';

import { UsageError } from '../../../../core/errors.js';
import { resolveHandle } from '../lib/handle.js';

export default {
    name: 'access',
    description: 'Show or set what agents may do with hooks, rules and scripts (none|read|propose|write)',
    positional: [{ name: 'level' }],
    async run(ctx) {
        const handle = resolveHandle(ctx);
        const level = ctx.args.level;
        if (!level) {
            const settings = await handle.api.workspaces.hooks.settings(handle.id);
            ctx.io.output({ agentAccess: settings.agentAccess, ...(settings.yourAccess ? { yourAccess: settings.yourAccess } : {}) });
            return;
        }
        const current = await handle.api.workspaces.hooks.settings(handle.id);
        if (!current.agentAccessLevels.includes(level)) {
            throw new UsageError(`Usage: canvas ws <name> hooks access [${current.agentAccessLevels.join('|')}]`);
        }
        const saved = await handle.api.workspaces.hooks.setSettings(handle.id, { agentAccess: level });
        ctx.io.info(`Agent access to automation: ${saved.agentAccess}`);
    },
};
