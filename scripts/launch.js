'use strict';

/**
 * One-step start for start.cmd and start.sh: checks Node, installs packages the first time,
 * starts the app and opens the browser when it answers. Arguments (such as --demo) go to the app.
 */
var fs = require('fs');
var http = require('http');
var path = require('path');
var cp = require('child_process');

var root = path.join(__dirname, '..');
var v = process.versions.node.split('.').map(Number);
if (v[0] < 22 || (v[0] === 22 && v[1] < 5)) {
  console.error('This app needs Node.js 22.5 or newer. You have ' + process.versions.node + '.\nInstall the LTS version from https://nodejs.org and start again.');
  process.exit(1);
}

function port() {
  if (process.env.PORT) return Number(process.env.PORT);
  try {
    var m = /^\s*PORT\s*=\s*"?(\d+)/m.exec(fs.readFileSync(path.join(root, '.env'), 'utf8'));
    if (m) return Number(m[1]);
  } catch (err) {
    // no .env yet: the default port is used
  }
  return 4600;
}

var url = 'http://localhost:' + port();

function answers(done) {
  var req = http.get({ host: '127.0.0.1', port: port(), path: '/', timeout: 2000 }, function (res) {
    res.resume();
    done(true);
  });
  req.on('timeout', function () { req.destroy(new Error('timeout')); });
  req.on('error', function () { done(false); });
}

function openBrowser() {
  if (process.env.NO_OPEN) return;
  var c = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  cp.spawn(c[0], c[1], { stdio: 'ignore', detached: true }).on('error', function () {}).unref();
}

function start() {
  if (!fs.existsSync(path.join(root, 'node_modules', 'express'))) {
    console.log('First start: installing packages. This can take a few minutes.');
    var r = cp.spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.status !== 0) {
      console.error('Installing the packages failed. Check your internet connection and start again.');
      process.exit(1);
    }
  }
  var app = cp.spawn(process.execPath, ['--env-file-if-exists=.env', 'src/index.js'].concat(process.argv.slice(2)), { cwd: root, stdio: 'inherit' });
  app.on('exit', function (code) { process.exit(code || 0); });
  ['SIGINT', 'SIGTERM'].forEach(function (s) { process.on(s, function () { app.kill(s); }); });
  var tries = 0;
  var timer = setInterval(function () {
    answers(function (ok) {
      if (ok && timer) {
        clearInterval(timer);
        timer = null;
        console.log('\nThe app is running at ' + url + '\nKeep this window open. Press Ctrl+C to stop it.\n');
        openBrowser();
      } else if (++tries > 60 && timer) {
        clearInterval(timer);
        timer = null;
        console.log('The app has not answered yet. Look for an error above, then try ' + url);
      }
    });
  }, 1000);
}

answers(function (busy) {
  if (!busy) return start();
  console.log('Something is already running at ' + url + ', most likely this app. Opening it.');
  openBrowser();
});
