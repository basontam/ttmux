@echo off
cd /d "."
echo === Packaging to D:\ttmux-test ===
call npx electron-packager . ttmux --platform=win32 --arch=x64 --out=D:\ttmux-test --overwrite --asar --ignore="^/(src|target|release|\.git|\.codebuddy|\.vscode|dev_log|pkg_log|package_log|\$null|_check_sizes|DEVELOPMENT|tailwind\.config|postcss\.config|tsconfig|electron\.vite\.config|update-server)"
echo === Done ===
if exist D:\ttmux-test\ttmux-win32-x64\ttmux.exe (
    echo SUCCESS
    dir D:\ttmux-test\ttmux-win32-x64\ttmux.exe
) else (
    echo FAILED
)
