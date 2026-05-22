[Setup]
AppName=ttmux
AppVersion=0.3.5
AppPublisher=basontam
DefaultDirName={autopf}\ttmux
DefaultGroupName=ttmux
OutputDir=.\release
OutputBaseFilename=ttmux-0.3.5-x64-setup
Compression=lzma2/ultra64
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=.\resources\icon.ico
UninstallDisplayIcon={app}\ttmux.exe
WizardStyle=modern
PrivilegesRequired=lowest

[Files]
Source: "D:\ttmux-test\ttmux-win32-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\ttmux"; Filename: "{app}\ttmux.exe"
Name: "{autodesktop}\ttmux"; Filename: "{app}\ttmux.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create desktop shortcut"; GroupDescription: "Additional icons:"

[Run]
Filename: "{app}\ttmux.exe"; Description: "Launch ttmux"; Flags: nowait postinstall skipifsilent
