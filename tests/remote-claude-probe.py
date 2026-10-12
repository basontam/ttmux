"""在独立 tmux 会话中运行一次真实 Claude 对话，检查 hook 用量回传。"""
import base64
import errno
import fcntl
import json
import os
import pty
import re
import select
import shlex
import struct
import subprocess
import tempfile
import termios
import time
import uuid

session_id = str(uuid.uuid4())
with tempfile.TemporaryDirectory(prefix='ttmux-claude-probe-') as folder:
    tmux = ['tmux', '-S', folder + '/socket', '-f', '/dev/null']
    args = ['claude', '--session-id', session_id, '--model', 'haiku',
            '--effort', 'low', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
            '--system-prompt', '只回复用户要求的文字，不使用工具。', '只回复 RELAY_OK']
    output = b''
    pid = None
    try:
        subprocess.run(tmux + ['new-session', '-d', '-x', '120', '-y', '40', '-s', 'probe', shlex.join(args)], check=True)
        pid, fd = pty.fork()
        if pid == 0:
            os.environ['TERM'] = 'xterm-256color'
            fcntl.ioctl(1, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
            os.execvp(tmux[0], tmux + ['attach-session', '-t', 'probe'])
        deadline = time.monotonic() + 45
        frames = []
        first_stop_at = None
        followup_sent = False
        while time.monotonic() < deadline:
            if first_stop_at and not followup_sent and time.monotonic() - first_stop_at > 3:
                os.write(fd, b'Only reply RELAY_OK\r')
                followup_sent = True
            if not select.select([fd], [], [], .2)[0]:
                continue
            try:
                chunk = os.read(fd, 65536)
            except OSError as error:
                if error.errno == errno.EIO:
                    break
                raise
            if not chunk:
                break
            output += chunk
            if b'\x1b[6n' in chunk:
                os.write(fd, b'\x1b[1;1R')
            frames = re.findall(rb'\x1b\]777;ttmux;usage;([A-Za-z0-9+/=]+)\x07', output)
            decoded = [json.loads(base64.b64decode(frame)) for frame in frames]
            stops = sum(row.get('sid') == session_id and row.get('kind') == 'stop' for row in decoded)
            if stops and first_stop_at is None:
                first_stop_at = time.monotonic()
            if stops >= 2:
                break
        print(json.dumps({'session_id': session_id, 'frames': [json.loads(base64.b64decode(frame)) for frame in frames]}, ensure_ascii=False))
        if not frames or not any(json.loads(base64.b64decode(frame)).get('ctx', {}).get('used_pct') is not None for frame in frames):
            # 仅打印本次隔离测试窗口的末尾，便于确认登录/信任等启动提示。
            print(re.sub(rb'\x1b\[[0-?]*[ -/]*[@-~]', b'', output[-6000:]).decode('utf8', errors='replace'))
        os.close(fd)
    finally:
        subprocess.run(tmux + ['kill-server'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if pid:
            os.waitpid(pid, 0)
