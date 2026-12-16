const { readFileSync, renameSync, writeFileSync } = require('node:fs');

function readList(file) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(value)) throw new Error('Berkas data Mony tidak berisi daftar.');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function saveList(file, entries) {
  writeFileSync(`${file}.tmp`, JSON.stringify(entries), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

module.exports = { readList, saveList };
