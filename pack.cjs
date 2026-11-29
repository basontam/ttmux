const { packager } = require('@electron/packager');

packager({
  dir: '.',
  name: 'ttmux',
  platform: 'win32',
  arch: 'x64',
  out: 'D:\\ttmux-test',
  overwrite: true,
  icon: './resources/icon',
  extraResource: [
    './resources/icon-256.png',
    './resources/tray-16.png',
    './resources/tray-20.png',
    './resources/tray-24.png',
    './resources/tray-32.png',
  ],
  asar: { unpackDir: '**/node_modules/{node-pty,ssh2}/**' },
  ignore: [
    /^\/node_modules\/\.(?:vite|vite-temp|vitest-cache)(?:\/|$)/,
    /^\/src/,
    /^\/target/,
    /^\/release/,
    /^\/ttmux-test/,
    /^\/ttmux-test2/,
    /^\/update-server/,
    /^\/\.git/,
    /^\/\.codebuddy/,
    /^\/\.vscode/,
    /\/\$null/,
    /^\/AGENTS\.md$/,
    /^\/BUILD\.md/,
    /^\/RELEASE\.md/,
    /^\/CLAUDE\.md/,
    /^\/installer\.iss/,
    /^\/build_exe\.bat/,
    /^\/dev_log/,
    /^\/pkg_log/,
    /^\/package_log/,
    /^\/tailwind\.config/,
    /^\/postcss\.config/,
    /^\/tsconfig/,
    /^\/electron\.vite/,
    /^\/pack\.js/,
  ],
  prune: true
}).then(paths => {
  console.log('Done:', paths[0]);
}).catch(e => {
  console.error(e.message);
  process.exit(1);
});
