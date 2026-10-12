"""在远端独立 tmux socket 中检查传输边界，不使用现有用户会话。"""
import errno
import json
import os
import pty
import select
import shlex
import subprocess
import tempfile
import time


def probe(wrapped, passthrough):
    marker = b"ttmux-probe-boundary"
    frame = b"\x1b]777;" + marker + b"\x07"
    if wrapped:
        frame = b"\x1bPtmux;" + frame.replace(b"\x1b", b"\x1b\x1b") + b"\x1b\\"
    with tempfile.TemporaryDirectory(prefix="ttmux-relay-probe-") as folder:
        command = ["tmux", "-S", folder + "/socket", "-f", "/dev/null"]
        child = None
        try:
            source = "import os,time; time.sleep(1); os.write(1," + repr(frame) + "); time.sleep(.3)"
            subprocess.run(command + ["new-session", "-d", "-s", "probe",
                           "python3 -c " + shlex.quote(source)], check=True)
            subprocess.run(command + ["set-option", "-t", "probe", "allow-passthrough", passthrough], check=True)
            child, fd = pty.fork()
            if child == 0:
                os.environ["TERM"] = "xterm-256color"
                os.execvp(command[0], command + ["attach-session", "-t", "probe"])
            output = b""
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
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
            os.close(fd)
            os.waitpid(child, 0)
            child = None
            return {"wrapped": wrapped, "allow_passthrough": passthrough,
                    "received": marker in output}
        finally:
            subprocess.run(command + ["kill-server"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if child:
                os.waitpid(child, 0)


results = [probe(wrapped, setting) for wrapped in [False, True] for setting in ["off", "on"]]
print(json.dumps(results))
assert [row["received"] for row in results] == [False, False, False, True]
