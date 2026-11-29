// 打包脚本：输出到按版本号命名的独立目录。
//
// 为什么不用 overwrite: true 直接覆盖旧目录 —— 那会触发对旧目录数百个文件的
// 批量删除；且旧目录常被正在运行的 exe 持有文件句柄导致失败。
// 每个版本独立成目录也便于出问题时直接回退到上一版。
//
// 输出位置可用环境变量覆盖：TTMUX_OUT_DIR=D:\somewhere node pack-v05.cjs
const { packager } = require('@electron/packager');
const pkg = require('./package.json');

const outDir = process.env.TTMUX_OUT_DIR || `D:\\ttmux-v${pkg.version.replace(/\./g, '')}`;

packager({
  dir: '.',
  name: 'ttmux',
  platform: 'win32',
  arch: 'x64',
  out: outDir,
  overwrite: false,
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
    // 联调脚本、工作记录和测试日志不进入用户安装包。
    /^\/(tests|docs|\.superpowers)(\/|$)/,
    /^\/AGENTS\.md$/,
    /^\/\d+$/,
    /^\/target/,
    /^\/release/,
    /^\/ttmux-test/,
    /^\/ttmux-test2/,
    /^\/update-server/,
    /^\/\.git/,
    /^\/\.codebuddy/,
    /^\/\.vscode/,
    /^\/\.backup-t7b3/,
    /\/\$null/,
    /^\/BUILD\.md/,
    /^\/RELEASE\.md/,
    /^\/CLAUDE\.md/,
    // 注意：README.md 不再 ignore —— T8 把 Help > Documentation 改成打开本地 README，
    // 若打包时排除掉，该菜单项会永远走"未找到文档"分支
    /^\/article/,
    /^\/installer\.iss/,
    /^\/build_exe\.bat/,
    /^\/dev_log/,
    /^\/pkg_log/,
    /^\/package_log/,
    /^\/tailwind\.config/,
    /^\/postcss\.config/,
    /^\/tsconfig/,
    /^\/electron\.vite/,
    /^\/pack.*\.cjs/,
  ],
  prune: true
}).then(paths => {
  console.log('Done:', paths[0]);
  console.log('Version:', pkg.version);
}).catch(e => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
