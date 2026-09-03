#!/usr/bin/env python3
"""ttmux usage relay.

Installed on a remote host and invoked by Claude Code as the statusline command and as
UserPromptSubmit / PreToolUse / PostToolUse / Stop hooks. Reads the JSON Claude Code
passes on stdin, trims it to a compact payload and writes it to the controlling TTY as an
OSC 7777 escape sequence. The bytes travel back through SSH to the local ttmux, which
parses them in xterm.js and feeds the usage into its status bar and floating ball.

Never prints to stdout for hook events (Claude Code would interpret it). Only the
statusline event prints a one-line status text.

Install on the server:  python3 ttmux-relay.py --install
"""
import base64
import json
import os
import socket
import sys
import time

PROTO_VERSION = 1
MAX_B64 = 3500          # keep one write() under PIPE_BUF (4096) including framing
RELAY_DIR = os.path.join(os.path.expanduser('~'), '.ttmux')
RELAY_PATH = os.path.join(RELAY_DIR, 'ttmux-relay.py')

EVENT_KIND = {
    'Status': 'status',
    'UserPromptSubmit': 'prompt',
    'PreToolUse': 'pre_tool',
    'PostToolUse': 'post_tool',
    'Stop': 'stop',
}


def _s(v, n):
    return str(v)[:n] if v is not None else ''


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def slim(event, raw):
    kind = EVENT_KIND.get(event)
    if not kind:
        return None
    p = {
        'v': PROTO_VERSION,
        'kind': kind,
        'sid': _s(raw.get('session_id'), 64),
        'host': _s(socket.gethostname(), 64),
        'cwd': _s(raw.get('cwd'), 256),
        'ts': int(time.time()),
    }
    if kind == 'status':
        model = raw.get('model') or {}
        p['model'] = _s(model.get('id'), 64)
        cw = raw.get('context_window') or {}
        cu = cw.get('current_usage') or {}
        p['ctx'] = {
            'used_pct': _num(cw.get('used_percentage')),
            'size': _num(cw.get('context_window_size')),
            'input': _num(cu.get('input_tokens')),
            'cache_create': _num(cu.get('cache_creation_input_tokens')),
            'cache_read': _num(cu.get('cache_read_input_tokens')),
            'out_total': _num(cw.get('total_output_tokens')),
        }
        p['cost'] = _num((raw.get('cost') or {}).get('total_cost_usd'))
        limits = {}
        for key in ('five_hour', 'seven_day'):
            v = (raw.get('rate_limits') or {}).get(key)
            if isinstance(v, dict):
                limits[key] = {'used_pct': _num(v.get('used_percentage')), 'resets_at': _num(v.get('resets_at'))}
        if limits:
            p['limits'] = limits
    elif kind in ('pre_tool', 'post_tool'):
        p['tool'] = _s(raw.get('tool_name'), 64)
        if kind == 'pre_tool' and p['tool'] == 'TodoWrite':
            todos = (raw.get('tool_input') or {}).get('todos') or []
            p['todos'] = [
                {'content': _s(t.get('content'), 80), 'status': _s(t.get('status') or 'pending', 16)}
                for t in todos[:20] if isinstance(t, dict)
            ]
    return p


def _encode(payload):
    return base64.b64encode(json.dumps(payload, separators=(',', ':')).encode('utf-8')).decode('ascii')


def frame(payload):
    b64 = _encode(payload)
    if len(b64) > MAX_B64:
        payload.pop('todos', None)
        b64 = _encode(payload)
    seq = '\x1b]7777;ttmux;usage;' + b64 + '\x07'
    if os.environ.get('TMUX'):
        seq = '\x1bPtmux;' + seq.replace('\x1b', '\x1b\x1b') + '\x1b\\'
    return seq


def emit(seq):
    tty = os.environ.get('TTMUX_RELAY_TTY', '/dev/tty')
    try:
        fd = os.open(tty, os.O_WRONLY | os.O_NOCTTY | getattr(os, 'O_APPEND', 0))
        try:
            os.write(fd, seq.encode('utf-8'))
        finally:
            os.close(fd)
    except OSError:
        pass


def status_text(p):
    parts = []
    model = (p.get('model') or '').replace('claude-', '')
    if model:
        parts.append(model)
    ctx = p.get('ctx') or {}
    if ctx.get('used_pct') is not None:
        parts.append('ctx %d%%' % round(ctx['used_pct']))
    if p.get('cost') is not None:
        parts.append('$%.2f' % p['cost'])
    limits = p.get('limits') or {}
    fh = limits.get('five_hour') or {}
    if fh.get('used_pct') is not None:
        parts.append('5h %d%%' % round(fh['used_pct']))
    return ' · '.join(parts)


def install():
    os.makedirs(RELAY_DIR, exist_ok=True)
    me = os.path.abspath(__file__)
    if os.path.abspath(RELAY_PATH) != me:
        with open(me, 'rb') as src, open(RELAY_PATH, 'wb') as dst:
            dst.write(src.read())
    command = 'python3 ' + RELAY_PATH
    claude_dir = os.path.join(os.path.expanduser('~'), '.claude')
    os.makedirs(claude_dir, exist_ok=True)
    settings_path = os.path.join(claude_dir, 'settings.json')
    settings = {}
    if os.path.exists(settings_path):
        with open(settings_path, 'r', encoding='utf-8') as f:
            settings = json.load(f)
    settings['statusLine'] = {'type': 'command', 'command': command}
    hooks = settings.setdefault('hooks', {})
    for event in ('UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'):
        entries = hooks.setdefault(event, [])
        present = any(
            h.get('command') == command
            for entry in entries if isinstance(entry, dict)
            for h in entry.get('hooks', []) if isinstance(h, dict)
        )
        if not present:
            entries.append({'hooks': [{'type': 'command', 'command': command}]})
    with open(settings_path, 'w', encoding='utf-8') as f:
        json.dump(settings, f, indent=2, ensure_ascii=False)
        f.write('\n')
    print('ttmux relay installed: ' + RELAY_PATH)
    print('settings updated:      ' + settings_path)
    return 0


def main(argv):
    if '--install' in argv:
        return install()
    try:
        raw = json.load(sys.stdin)
    except Exception:
        return 0
    if not isinstance(raw, dict):
        return 0
    event = raw.get('hook_event_name') or ('Status' if 'context_window' in raw else '')
    payload = slim(event, raw)
    if payload is None:
        return 0
    emit(frame(payload))
    if payload['kind'] == 'status':
        sys.stdout.write(status_text(payload) + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
