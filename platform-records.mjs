import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WorkflowError } from './fullstack.mjs';

export function createRecords(directory) {
  function folder(scope) {
    return join(directory, createHash('sha256').update(scope).digest('hex'));
  }

  async function list(scope) {
    const path = folder(scope);
    const files = await readdir(path).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const records = await Promise.all(files.filter(file => /^[a-f0-9]{64}\.json$/.test(file))
      .map(file => readFile(join(path, file), 'utf8').then(JSON.parse)));
    return records.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async function add(scope, input) {
    const key = input?.key;
    const data = input?.data;
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(key) || !data ||
      typeof data !== 'object' || Array.isArray(data) || Buffer.byteLength(JSON.stringify(data)) > 16_384) {
      throw new WorkflowError('input', '请检查要保存的数据。');
    }
    const path = folder(scope);
    const id = createHash('sha256').update(key).digest('hex');
    const file = join(path, id + '.json');
    await mkdir(path, { recursive: true, mode: 0o700 });
    const record = { id, data, createdAt: new Date().toISOString() };
    const temporary = join(path, randomUUID() + '.tmp');
    try {
      await writeFile(temporary, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
      try {
        await link(temporary, file);
        return record;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const saved = JSON.parse(await readFile(file, 'utf8'));
        if (JSON.stringify(saved.data) !== JSON.stringify(data)) {
          throw new WorkflowError('duplicate', '该提交标识已用于另一条数据。');
        }
        return saved;
      }
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }

  return { list, add };
}
