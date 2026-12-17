import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('git excludes research and review copies from a new source repository', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'atoms-ignore-'));
  try {
    await copyFile(new URL('../.gitignore', import.meta.url), join(directory, '.gitignore'));
    execFileSync('git', ['init', '-q', directory]);
    const entries = [
      'PRODUCT_RESEARCH.md',
      'COMPETITOR_RESEARCH.md',
      'SPEC.before-review.md',
      'docs/内部资料/01-产品调研.md',
      'docs/内部资料/02-竞品调研.md',
      'docs/内部资料/03-说明与验收.md',
      'docs/内部资料/04-规格备份.md',
    ];
    const publicDocs = ['docs/README.md', 'docs/01-产品设计文档.md'];
    const ignored = execFileSync('git', ['-C', directory, 'check-ignore', '--stdin', '-z'], {
      encoding: 'utf8',
      input: [...entries, ...publicDocs, ''].join('\0'),
    });
    assert.deepEqual(ignored.split('\0').slice(0, -1), entries);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
