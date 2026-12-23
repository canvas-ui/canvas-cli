import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTargets } from '../src/modules/workspace/lib/docbuilders.js';

test('unqualified destinations use folders and explicit trees retain their identity', () => {
    assert.deepEqual(parseTargets({}), [{ context: '/', treeType: 'directory' }]);
    assert.deepEqual(parseTargets({ path: ['School', '/Photos', 'topics:/Family'], context: '/Work' }), [
        { context: '/School', treeType: 'directory' }, { context: '/Photos', treeType: 'directory' },
        { context: '/Family', treeNameOrTreeId: 'topics' }, { context: '/Work', treeType: 'context' },
    ]);
});
