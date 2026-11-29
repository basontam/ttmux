"""Read-only Linux workspace helper. Sent inline; never installed on the host."""
import base64
import json
import os
import stat
import subprocess
import sys


def perform(req):
    if req["op"] == "directory":
        def existing(candidate):
            if not candidate or not os.path.isabs(candidate) or ".." in candidate.split("/"):
                return None
            if not os.path.isdir(candidate):
                return None
            # Resolve the selected root once; subsequent traversal still disallows symlink entries.
            resolved = os.path.realpath(candidate)
            return resolved if resolved != "/" else None

        path = existing(req.get("hint")) or existing(req.get("root"))
        if not path and req.get("session"):
            line = subprocess.check_output([
                "tmux", "display-message", "-p", "-t", "=" + req["session"] + ":",
                "#{pid}:#{session_id}:#{session_created} #{pane_current_path}",
            ], timeout=4).decode().rstrip("\n")
            identity, _, pane_path = line.partition(" ")
            if req.get("identity") and identity != req["identity"]:
                raise ValueError("tmux identity changed")
            path = existing(pane_path)
        fallback = False
        if not path and req.get("manual"):
            path, fallback = existing(os.getcwd()), True
        if not path:
            raise ValueError("workspace directory unavailable")
        print(json.dumps({"root": path, "loginFallback": fallback}))
        return
    root, path, op = req["root"], req["path"], req["op"]
    parts = path.split("/") if path else []
    if not root.startswith("/") or not any(p not in ("", ".") for p in root.split("/")) or any(
        p in ("", ".", "..") for p in parts
    ) or ".." in root.split("/"):
        raise ValueError("invalid workspace path")
    directory = os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW
    fd = os.open("/", directory)
    try:
        for part in [p for p in root.split("/") if p] + parts[:-1]:
            child = os.open(part, directory, dir_fd=fd)
            os.close(fd)
            fd = child
        if parts:
            flags = directory if op == "list" else os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            child = os.open(parts[-1], flags, dir_fd=fd)
            os.close(fd)
            fd = child
        if op == "list":
            offset = max(0, int(req.get("offset", 0)))
            names = sorted(os.listdir(fd))
            entries = []
            for name in names[offset:offset + 200]:
                try:
                    info = os.stat(name, dir_fd=fd, follow_symlinks=False)
                except FileNotFoundError:
                    continue
                kind = "dir" if stat.S_ISDIR(info.st_mode) else "file" if stat.S_ISREG(info.st_mode) else "unsupported"
                entries.append({"name": name, "kind": kind, "size": info.st_size})
            print(json.dumps({"entries": entries, "more": offset + 200 < len(names)}))
            return
        def metadata():
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode):
                raise ValueError("not a regular file")
            return {"size": info.st_size, "version": "%s:%s:%s:%s" %
                    (info.st_dev, info.st_ino, info.st_mtime_ns, info.st_ctime_ns)}
        info = metadata()
        if op == "stat":
            print(json.dumps(info))
        elif op == "read" and req["version"] == info["version"]:
            remaining = info["size"]
            while remaining:
                block = os.read(fd, min(65536, remaining))
                if not block:
                    raise ValueError("incomplete file")
                sys.stdout.buffer.write(block)
                remaining -= len(block)
            if metadata() != info:
                raise ValueError("file changed during transfer")
        else:
            raise ValueError("file changed; refresh and retry")
    finally:
        os.close(fd)


if __name__ == "__main__":
    try:
        perform(json.loads(base64.b64decode(sys.argv[1])))
    except (ValueError, KeyError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
