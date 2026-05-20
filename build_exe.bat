@echo off
cd /d "."
echo === Packaging to D:\ttmux-build ===
if exist D:\ttmux-build rmdir /s /q D:\ttmux-build
call npx electron-packager . ttmux --platform=win32 --arch=x64 --out=D:\ttmux-build --asar --ignore="^/(src|target|release|\.git|\.codebuddy|\.vscode|dev_log|pkg_log|package_log|\$null|_check_sizes|DEVELOPMENT|tailwind\.config|postcss\.config|tsconfig|electron\.vite\.config)"
echo === Done ===
if exist D:\ttmux-build\ttmux-win32-x64\ttmux.exe (
    echo SUCCESS
    dir D:\ttmux-build\ttmux-win32-x64\ttmux.exe
) else (
    echo FAILED
)
