'use strict';
// Shared Node loader for the split ODB++ classic scripts (ODB tests and perf bench).
// They share globals and must be evaluated in this order (same as www/index.html).
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ODB_SCRIPTS = ['app-odb-job.js', 'app-odb-copper.js', 'app-odb-build.js', 'app-odb-eda.js', 'app-odb.js'];
function loadOdbScripts(ctx, W) {
  for (const f of ODB_SCRIPTS) vm.runInContext(fs.readFileSync(path.join(W, f), 'utf8'), ctx, { filename: f });
}
module.exports = { ODB_SCRIPTS, loadOdbScripts };
