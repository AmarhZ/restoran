'use strict';
// Menjalankan semua *.test.js dengan test runner bawaan Node (tanpa dependensi, jalan di Windows juga).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).map(f => path.join(__dirname, f));
const r = spawnSync(process.execPath, ['--test', '--test-concurrency=2', ...files], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
