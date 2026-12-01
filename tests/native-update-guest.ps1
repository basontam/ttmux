param([string]$GitHubStage)
$ErrorActionPreference = 'Stop'
# 此检查必须位于所有写盘和启动操作之前。
if ($GitHubStage) {
    if ($env:GITHUB_ACTIONS -ne 'true' -or $env:TTMUX_RUNNER_KIND -ne 'github-hosted' -or
        $env:RUNNER_OS -ne 'Windows' -or !$env:GITHUB_RUN_ID) {
        throw '仅允许在 GitHub 托管的 Windows 2022 runner 内运行'
    }
    # 本机设置 Actions 环境变量不能开启安装。托管步骤必须由 Runner.Worker 启动。
    $ancestor = Get-CimInstance Win32_Process -Filter "ProcessId=$PID"
    for ($i=0; $ancestor -and $ancestor.Name -ne 'Runner.Worker.exe' -and $i -lt 12; $i++) {
        $ancestor = Get-CimInstance Win32_Process -Filter "ProcessId=$($ancestor.ParentProcessId)"
    }
    if ($ancestor.Name -ne 'Runner.Worker.exe') { throw '缺少 GitHub Actions 执行进程' }
    $os = Get-CimInstance Win32_OperatingSystem
    if ($os.ProductType -eq 1 -or $os.BuildNumber -ne '20348') { throw '需要 Windows Server 2022 托管映像' }
    $stageDir = Get-Item -LiteralPath $GitHubStage
    if ($stageDir.Parent.FullName -ne (Get-Item -LiteralPath $env:RUNNER_TEMP).FullName -or
        $stageDir.Name -notmatch '^native-NSIS-[0-9a-f]{32}$') { throw '暂存目录不属于本轮 runner' }
    $inputDir = Join-Path $stageDir.FullName 'input'
    $outputDir = Join-Path $stageDir.FullName 'results'
} else {
    if ([Environment]::UserName -ne 'WDAGUtilityAccount') { throw '仅允许在一次性 Windows Sandbox 来宾内运行' }
    $machine = Get-CimInstance Win32_ComputerSystem
    if ($machine.Model -ne 'Virtual Machine' -or $machine.Manufacturer -ne 'Microsoft Corporation') {
        throw '未能确认 Windows Sandbox 虚机'
    }
    $inputDir = 'C:\TTMUX-Input'
    $outputDir = 'C:\TTMUX-Results'
}
if (!(Test-Path -LiteralPath $outputDir) -or @(Get-ChildItem -LiteralPath $outputDir -Force).Count) {
    throw '需要全新回执目录'
}
$report = [ordered]@{ status='failed'; user=[Environment]::UserName; installers=@() }
$installerProcesses = New-Object 'System.Collections.Generic.List[System.Diagnostics.Process]'
$cleanupStart = $null
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Save-Text($Path,$Text) { [IO.File]::WriteAllText($Path,$Text,$utf8) }
function Product-Name($Version) {
    if ([version]$Version -ge [version]'1.0.7') { return 'Claude Remote' }
    'ttmux'
}
function Install-Stage($Name,$Flags) {
    $installer = Join-Path $inputDir ($Name+'.exe')
    $started = [datetime]::UtcNow
    $proc = Start-Process -FilePath $installer -ArgumentList $Flags -PassThru -WindowStyle Hidden
    $installerProcesses.Add($proc)
    $entry = [ordered]@{ stage=$Name; args=$Flags; installerPid=$proc.Id; startedUtc=$started.ToString('o') }
    $report.installers += $entry
    if (!$proc.WaitForExit(180000)) { throw "$Name 安装器超时" }
    $entry.exitCode = $proc.ExitCode
    if ($proc.ExitCode -ne 0) { throw "$Name 安装器退出码 $($proc.ExitCode)" }
    $entry.exe = $exe
    $info = (Get-Item -LiteralPath $exe).VersionInfo
    $entry.version = $info.ProductVersion.Trim()
    $entry.productName = $info.ProductName.Trim()
    if (($entry.version.Split('.')[0..2] -join '.') -ne $manifest.$Name.version) { throw "$Name 安装后的程序版本不符" }
    if ($entry.productName -ne (Product-Name $manifest.$Name.version)) { throw "$Name 安装后的产品名不符" }
}
function App-Procs { Get-Process -Name ttmux -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } }
function Process-Snapshot {
    foreach ($p in Get-CimInstance Win32_Process -Filter "Name='ttmux.exe'") {
        $owner = Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -ErrorAction SilentlyContinue
        [pscustomobject]@{ pid=$p.ProcessId; parent=$p.ParentProcessId; session=$p.SessionId; ownerSid=$owner.Sid
            exe=$p.ExecutablePath; startedUtc=$p.CreationDate.ToUniversalTime().ToString('o') }
    }
}
function Test-AppProcesses($Since) {
    Process-Snapshot | Where-Object { $_.exe -eq $exe -and $_.session -eq $hostSession -and
        $_.ownerSid -eq $hostSid -and $_.startedUtc -and ([datetime]$_.startedUtc).ToUniversalTime() -ge $Since }
}
function Close-TestProcesses($Since) {
    $stopped = @()
    foreach ($installer in $installerProcesses) {
        if (!$installer.HasExited) {
            $installer.Kill()
            if (!$installer.WaitForExit(5000)) { throw "测试安装器 PID $($installer.Id) 未退出" }
            $stopped += $installer.Id
        }
    }
    for ($attempt=0; $attempt -lt 4; $attempt++) {
        foreach ($candidate in @(Test-AppProcesses $Since)) {
            $proc = Get-Process -Id $candidate.pid -ErrorAction SilentlyContinue
            if (!$proc -or $proc.HasExited -or $proc.Path -ne $exe -or $proc.SessionId -ne $candidate.session) { continue }
            # PID 复核限定为本轮启动、同一安装路径和交互账户的测试进程。
            $age = ($proc.StartTime.ToUniversalTime() - ([datetime]$candidate.startedUtc).ToUniversalTime()).TotalMilliseconds
            if ([Math]::Abs($age) -gt 1) { continue }
            $proc.Kill()
            if (!$proc.WaitForExit(5000)) { throw "测试客户端 PID $($proc.Id) 未退出" }
            $stopped += $candidate.pid
        }
        if (!@(Test-AppProcesses $Since).Count) { break }
    }
    $remaining = @(Test-AppProcesses $Since | ForEach-Object pid) + @($installerProcesses | Where-Object { !$_.HasExited } | ForEach-Object Id)
    @{ checked=$true; stoppedPids=@($stopped); remainingPids=@($remaining) }
}
function Desktop-State {
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TtmuxDesktop {
    [DllImport("wtsapi32.dll")] static extern bool WTSQuerySessionInformation(IntPtr server, int id, int info, out IntPtr value, out int size);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr value);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr obj, int info, StringBuilder name, int size, out int needed);
    public static int SessionState(int id) {
        IntPtr p; int size;
        if (!WTSQuerySessionInformation(IntPtr.Zero,id,8,out p,out size)) return -1;
        try { return size >= 4 ? Marshal.ReadInt32(p) : -1; } finally { WTSFreeMemory(p); }
    }
    static string Name(IntPtr desktop) {
        var name = new StringBuilder(256); int needed;
        return desktop != IntPtr.Zero && GetUserObjectInformation(desktop,2,name,name.Capacity*2,out needed) ? name.ToString() : "";
    }
    public static string Current() { return Name(GetThreadDesktop(GetCurrentThreadId())); }
    public static string Input() {
        var input = OpenInputDesktop(0,false,1);
        if (input == IntPtr.Zero) return "";
        try { return Name(input); } finally { CloseDesktop(input); }
    }
}
'@
    $session = (Get-Process -Id $PID).SessionId
    $state = [TtmuxDesktop]::SessionState($session)
    $current = [TtmuxDesktop]::Current()
    $inputDesktop = [TtmuxDesktop]::Input()
    $interactive = [Environment]::UserInteractive
    # WTSActive 为 0。服务会话或锁定的桌面不能证明用户看到了窗口。
    @{ session=$session; ownerSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
       wtsState=$state; interactive=$interactive; desktop=$current; inputDesktop=$inputDesktop
       available=($session -gt 0 -and $interactive -and $state -eq 0 -and $current -and $current -eq $inputDesktop) }
}
function Confirm-Restart($Launch) {
    $desktop = $report.desktop
    if (!$desktop.available) {
        Start-Sleep -Seconds 5
        throw '当前 Windows 会话没有可验证的交互桌面，无法确认新版窗口'
    }
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    $ui = [System.Windows.Automation.AutomationElement]
    $tree = [System.Windows.Automation.TreeScope]
    $windowTitle = if ((Product-Name $manifest.after.version) -eq 'Claude Remote') { 'Claude Remote' } else { 'ttmux — AI Terminal' }
    $title = New-Object System.Windows.Automation.PropertyCondition($ui::NameProperty,$windowTitle)
    $limit = [datetime]::UtcNow.AddSeconds(60)
    do {
        $workbench = $ui::RootElement.FindFirst($tree::Children,$title)
        $window = $null
        if ($workbench -and !$workbench.Current.IsOffscreen) {
            $window = App-Procs | Where-Object { $_.Id -eq $workbench.Current.ProcessId -and
                $_.SessionId -eq $desktop.session -and $_.StartTime.ToUniversalTime() -ge $Launch }
        }
        if (!$window) { Start-Sleep -Milliseconds 250 }
    } until ($window -or [datetime]::UtcNow -gt $limit)
    if (!$window) { throw '未观察到同一会话中的新版主窗口' }
    Start-Sleep -Seconds 2
    $window.Refresh()
    $workbench = $ui::RootElement.FindFirst($tree::Children,$title)
    if (!$workbench -or $workbench.Current.ProcessId -ne $window.Id -or $workbench.Current.IsOffscreen -or
        $workbench.Current.NativeWindowHandle -eq 0 -or $workbench.Current.BoundingRectangle.IsEmpty -or
        $workbench.Current.BoundingRectangle.Width -le 0 -or $workbench.Current.BoundingRectangle.Height -le 0 -or
        [TtmuxDesktop]::Input() -ne $desktop.desktop -or $window.HasExited -or !$window.Responding) {
        throw '自动启动的主窗口未稳定可见'
    }
    $process = Process-Snapshot | Where-Object pid -eq $window.Id
    $version = $window.MainModule.FileVersionInfo.ProductVersion.Trim()
    if ($process.ownerSid -ne $desktop.ownerSid -or ($version.Split('.')[0..2] -join '.') -ne $manifest.after.version) {
        throw '窗口所属账户或进程版本不符'
    }
    @{ observed=$true; pid=$window.Id; exe=$window.Path; version=$version; session=$window.SessionId; ownerSid=$process.ownerSid
       startedUtc=$window.StartTime.ToUniversalTime().ToString('o'); title=$workbench.Current.Name; hwnd=$workbench.Current.NativeWindowHandle }
}
function Registrations {
    foreach ($hive in 'HKCU','HKLM') {
        foreach ($branch in 'SOFTWARE','SOFTWARE\WOW6432Node') {
            $key = "${hive}:\$branch\Microsoft\Windows\CurrentVersion\Uninstall\*"
            Get-ItemProperty $key -ErrorAction SilentlyContinue |
                Where-Object { $_.DisplayName -match '^(ttmux|Claude Remote)(\s|$)' -or
                    $_.PSChildName -eq '672ab535-4d96-5977-a86d-5bc9aa706217' } |
                Select-Object DisplayName,DisplayVersion,UninstallString,PSChildName
        }
    }
}
function Shell-State($ExpectedVersion) {
    $product = Product-Name $ExpectedVersion
    $displayPattern = '^' + [regex]::Escape($product) + '(\s|$)'
    $shortcut = $product + '.lnk'
    $entries = @(Registrations)
    if (!($entries | Where-Object DisplayVersion -eq $ExpectedVersion) -or
        @($entries | Where-Object DisplayVersion -ne $ExpectedVersion).Count) { throw '卸载记录版本异常' }
    foreach ($entry in $entries) {
        if ($entry.DisplayName -notmatch $displayPattern) { throw "卸载记录产品名异常：$($entry.DisplayName)" }
        if ($entry.UninstallString -notmatch '^(?:"(?<exe>[^"]+\.exe)"|(?<exe>[^"].*?\.exe))(?:\s|$)' -or
            (Split-Path -Parent $Matches.exe) -ne $dest -or !(Test-Path -LiteralPath $Matches.exe -PathType Leaf)) {
            throw '卸载记录未指向实际安装目录中的卸载程序'
        }
    }
    $shell = New-Object -ComObject WScript.Shell
    $links = foreach ($special in 'DesktopDirectory','Programs','CommonDesktopDirectory','CommonPrograms') {
        $folder = [Environment]::GetFolderPath($special)
        if ($folder -and (Test-Path -LiteralPath $folder)) {
            foreach ($lnk in Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -File -Recurse) {
                if ($lnk.Name -notin 'ttmux.lnk','Claude Remote.lnk') { continue }
                $target = $shell.CreateShortcut($lnk.FullName).TargetPath
                if ($target -ne $exe) { throw "快捷方式目标异常：$target" }
                @{ folder=$special; name=$lnk.Name; path=$lnk.FullName; target=$target }
            }
        }
    }
    if ($manifest.format -eq 'NSIS' -and ($links | Where-Object { $_.name -ne $shortcut })) {
        throw "仍存在其他品牌的客户端快捷方式，预期为 $shortcut"
    }
    $expectedLinks = @($links | Where-Object { $_.name -eq $shortcut })
    if (!$expectedLinks.Count) { throw "未找到客户端快捷方式 $shortcut" }
    if ($manifest.format -eq 'NSIS' -and !($expectedLinks | Where-Object {
        $_.folder -in 'DesktopDirectory','CommonDesktopDirectory' -and
        (Split-Path -Parent $_.path) -eq [Environment]::GetFolderPath($_.folder)
    })) { throw "未找到桌面根目录中指向当前安装的 $shortcut" }
    if ($brandUpgrade -and !($expectedLinks | Where-Object { $_.folder -in 'Programs','CommonPrograms' })) {
        throw "未找到开始菜单中指向当前安装的 $shortcut"
    }
    @{ uninstall=$entries; shortcuts=@($links) }
}
try {
    if (!$GitHubStage -and @(Get-NetAdapter -ErrorAction Stop | Where-Object Status -eq 'Up').Count) { throw '来宾网络未断开' }
    $manifest = Get-Content (Join-Path $inputDir 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $report.format = $manifest.format
    if ($manifest.format -notin 'NSIS','Inno') { throw '未知安装器类型' }
    $pair = "$($manifest.before.version)/$($manifest.after.version)"
    $brandUpgrade = $manifest.format -eq 'NSIS' -and $pair -eq '1.0.6/1.0.7'
    if ($GitHubStage -and ($manifest.format -ne 'NSIS' -or $pair -notin '0.8.7/1.0.0','1.0.6/1.0.7')) {
        throw '托管验收仅支持 NSIS 0.8.7 → 1.0.0 或 1.0.6 → 1.0.7'
    }
    $report.inputs = @()
    foreach ($stage in 'before','after') {
        $file = Get-Item -LiteralPath (Join-Path $inputDir ($stage+'.exe'))
        $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash
        if ($sha -ne $manifest.$stage.sha256) { throw "$stage SHA256 不符" }
        if ($manifest.format -eq 'NSIS' -and ($file.VersionInfo.ProductName.Trim() -ne (Product-Name $manifest.$stage.version) -or
            $file.VersionInfo.ProductVersion.Trim() -notin $manifest.$stage.version,($manifest.$stage.version+'.0'))) { throw "$stage 安装器产品或版本不符" }
        $report.inputs += @{ stage=$stage; version=$manifest.$stage.version; sha256=$sha; bytes=$file.Length }
    }
    $dest = Join-Path $env:LOCALAPPDATA 'Programs\ttmux'
    $exe = Join-Path $dest 'ttmux.exe'
    $profile = Join-Path $env:APPDATA 'ttmux'
    $settings = Join-Path $env:USERPROFILE '.ttmux'
    foreach ($path in $dest,$profile,$settings) { if (Test-Path $path) { throw "来宾路径不为空：$path" } }
    if (Get-Process -Name ttmux -ErrorAction SilentlyContinue) { throw '来宾已有 ttmux 进程' }
    if (Registrations) { throw '来宾已有客户端卸载记录' }
    if ($GitHubStage) {
        $report.runner = @{ run=$env:GITHUB_RUN_ID; attempt=$env:GITHUB_RUN_ATTEMPT; commit=$env:GITHUB_SHA; image=$env:ImageVersion; session=(Get-Process -Id $PID).SessionId }
        # 只在托管临时机上限制被测程序出站，保留 Actions 自身的日志和回执上传。
        foreach ($program in $exe,(Join-Path $inputDir 'before.exe'),(Join-Path $inputDir 'after.exe')) {
            $null = New-NetFirewallRule -DisplayName "ttmux 原生验收 $program" -Direction Outbound -Action Block -Program $program -Profile Any
        }
    }

    $inno = '/SP- /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /NORESTARTAPPLICATIONS'
    if ($GitHubStage) {
        $hostSession = (Get-Process -Id $PID).SessionId
        $hostSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $cleanupStart = [datetime]::UtcNow
    }
    if ($manifest.format -eq 'NSIS') { Install-Stage before "/S /currentuser /D=$dest" }
    else { Install-Stage before "$inno /DIR=""$dest"" /LOG=C:\TTMUX-Results\before.log" }
    if (App-Procs) { throw '旧版静默安装意外启动应用' }
    $report.beforeShell = Shell-State $manifest.before.version

    $id = [guid]::NewGuid().ToString()
    $key = $id + '-0'
    $name = 'QA-' + $id
    $pane = @{ type='browser'; url='about:blank'; title=$name; cwd=$env:USERPROFILE; bufferKey=$key }
    $workspace = @{ uuid=$id; name=$name; cwd=$env:USERPROFILE; splitLayout=@{type='leaf';paneId=1}; activePaneIndex=0; panes=@($pane) }
    $null = New-Item "$profile\sessions","$profile\buffers",$settings -ItemType Directory -Force
    $sessionFile = "$profile\sessions\session.json"
    $bufferFile = "$profile\buffers\$key.txt"
    $configFile = "$settings\config.json"
    Save-Text $sessionFile (@{ version=2; workspaces=@($workspace); activeWorkspaceIndex=0 } | ConvertTo-Json -Depth 8)
    Save-Text $bufferFile $name
    Save-Text $configFile '{"quakeHotkey":"","ballDoNotDisturb":true}'
    $beforeHashes = @((Get-FileHash $bufferFile,$configFile).Hash)
    $restartError = $null
    if ($manifest.format -eq 'NSIS') { $report.desktop = Desktop-State }
    $launch = [datetime]::UtcNow
    if ($manifest.format -eq 'NSIS') {
        # 与客户端相同的安装参数。此后脚本不会启动客户端。
        Install-Stage after '/S --force-run'
        try { $report.restart = Confirm-Restart $launch } catch {
            $restartError = $_.Exception.Message
            $report.restart = @{ observed=$false; error=$restartError }
        }
        $report.processes = @(Process-Snapshot)
    } else {
        Install-Stage after "$inno /LOG=C:\TTMUX-Results\after.log"
        $limit = [datetime]::UtcNow.AddSeconds(10)
        do {
            if (App-Procs) { throw 'Inno 静默安装意外启动应用' }
            Start-Sleep -Milliseconds 200
        } while ([datetime]::UtcNow -lt $limit)
        $report.restart = @{ observed=$false; observationSeconds=10; expected='skipifsilent' }
    }
    $report.afterShell = Shell-State $manifest.after.version
    if ($brandUpgrade) {
        $guid = '672ab535-4d96-5977-a86d-5bc9aa706217'
        foreach ($state in $report.beforeShell,$report.afterShell) {
            if ($state.uninstall.Count -ne 1 -or $state.uninstall[0].PSChildName -ne $guid) {
                throw '品牌升级没有沿用唯一的 NSIS 卸载注册'
            }
        }
        $report.shortcutMigration = @{
            from=@($report.beforeShell.shortcuts | ForEach-Object { $_.path })
            to=@($report.afterShell.shortcuts | ForEach-Object { $_.path })
            oldLinksAbsent=$true; uninstallGuid=$guid
        }
    }
    $saved = Get-Content $sessionFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $ws = $saved.workspaces[0]
    if ($ws.uuid -ne $id -or $ws.name -ne $name -or $ws.panes[0].type -ne 'browser' -or
        $ws.panes[0].bufferKey -ne $key -or $ws.panes[0].url -ne 'about:blank') { throw '工作区数据丢失' }
    $afterHashes = @((Get-FileHash $bufferFile,$configFile).Hash)
    $report.history = @{ workspace=$id; before=$beforeHashes; after=$afterHashes }
    if (Compare-Object $beforeHashes $afterHashes -SyncWindow 0) { throw '缓冲或配置内容发生变化' }
    if ($restartError) { throw $restartError }
    $report.status = 'passed'
} catch {
    $report.error = $_.Exception.Message
} finally {
    if ($cleanupStart) {
        try {
            $report.cleanup = Close-TestProcesses $cleanupStart
            if (@($report.cleanup.remainingPids).Count) { throw '本轮测试进程仍在运行' }
        } catch {
            if ($report.status -eq 'passed') { $report.error = $_.Exception.Message }
            $report.status = 'failed'
            $report.cleanupError = $_.Exception.Message
        }
    }
}
Save-Text "$outputDir\result.pending" ($report | ConvertTo-Json -Depth 7)
Move-Item -LiteralPath "$outputDir\result.pending" -Destination "$outputDir\result.json"
if ($report.status -ne 'passed') { exit 1 }
