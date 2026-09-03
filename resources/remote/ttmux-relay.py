#!/usr/bin/env python3
"""ttmux usage relay (transport v2: hook terminalSequence).

Claude Code starts statusline and hook commands detached from the terminal (no controlling
TTY), so a script can never write escape sequences to /dev/tty itself, and statusline text
is sanitised down to colours and OSC 8 links. The one sanctioned channel is the hook output
field `terminalSequence`: Claude Code emits it through its own terminal writer (allow-listed
to OSC 0/1/2/9/99/777 and BEL; works inside tmux/screen). Therefore:

  * Status (statusline): cache the compact usage payload under ~/.ttmux/usage/<session_id>.json
    and print a plain one-line status text. Nothing else.
  * Hooks (UserPromptSubmit / PreToolUse / PostToolUse / Stop): build the event payload, merge
    the cached usage for the same session, refresh the context numbers from the transcript
    tail, and print exactly one JSON line: {"terminalSequence": "ESC ] 777 ; ttmux ; usage ; <b64> BEL"}.

Only interactive sessions render terminalSequence (not `claude -p`).

Install:      python3 ttmux-relay.py --install
Remove:       python3 ttmux-relay.py --uninstall
Troubleshoot: TTMUX_RELAY_DEBUG=/tmp/ttmux-relay.log  (appends one line per invocation)
"""
import base64
import json
import os
import re
import shlex
import socket
import sys
import time

PROTO_VERSION = 1
MAX_B64 = 3500
TAIL_BYTES = 256 * 1024

EVENT_KIND = {
    'Status': 'status',
    'UserPromptSubmit': 'prompt',
    'PreToolUse': 'pre_tool',
    'PostToolUse': 'post_tool',
    'Stop': 'stop',
}
HOOK_EVENTS = ('UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop')
PREVIOUS_KEY = '_ttmux_previous_statusLine'


def home():
    return os.environ.get('HOME') or os.path.expanduser('~')


def relay_dir():
    return os.path.join(home(), '.ttmux')


def relay_path():
    return os.path.join(relay_dir(), 'ttmux-relay.py')


def usage_dir():
    return os.path.join(relay_dir(), 'usage')


def settings_path():
    return os.path.join(home(), '.claude', 'settings.json')


def debug(msg):
    path = os.environ.get('TTMUX_RELAY_DEBUG')
    if not path:
        return
    try:
        with open(path, 'a', encoding='utf-8') as f:
            f.write('%s %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), msg))
    except OSError:
        pass


def _s(v, n):
    return str(v)[:n] if v is not None else ''


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _sid_file(sid):
    safe = re.sub(r'[^A-Za-z0-9_-]', '_', sid)[:64] or 'unknown'
    return os.path.join(usage_dir(), safe + '.json')


def usage_from_status(raw):
    model = raw.get('model') or {}
    cw = raw.get('context_window') or {}
    cu = cw.get('current_usage') or {}
    usage = {
        'model': _s(model.get('id'), 64),
        'ctx': {
            'used_pct': _num(cw.get('used_percentage')),
            'size': _num(cw.get('context_window_size')),
            'input': _num(cu.get('input_tokens')),
            'cache_create': _num(cu.get('cache_creation_input_tokens')),
            'cache_read': _num(cu.get('cache_read_input_tokens')),
            'out_total': _num(cw.get('total_output_tokens')),
        },
        'cost': _num((raw.get('cost') or {}).get('total_cost_usd')),
    }
    limits = {}
    for key in ('five_hour', 'seven_day'):
        v = (raw.get('rate_limits') or {}).get(key)
        if isinstance(v, dict):
            limits[key] = {'used_pct': _num(v.get('used_percentage')), 'resets_at': _num(v.get('resets_at'))}
    if limits:
        usage['limits'] = limits
    return usage


def write_json_atomic(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp.%d' % os.getpid()
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(obj, f, indent=2, ensure_ascii=False)
        f.write('\n')
    os.replace(tmp, path)


def read_cache(sid):
    try:
        with open(_sid_file(sid), 'r', encoding='utf-8') as f:
            obj = json.load(f)
        return obj if isinstance(obj, dict) else None
    except (OSError, ValueError):
        return None


def transcript_usage(path):
    """Last main-thread assistant usage from the transcript tail, or None."""
    if not path:
        return None
    try:
        size = os.path.getsize(path)
        with open(path, 'rb') as f:
            f.seek(max(0, size - TAIL_BYTES))
            chunk = f.read(TAIL_BYTES)
    except OSError:
        return None
    for line in reversed(chunk.split(b'\n')):
        if not line.strip():
            continue
        try:
            obj = json.loads(line)
        except ValueError:
            continue
        if not isinstance(obj, dict) or obj.get('type') != 'assistant' or obj.get('isSidechain'):
            continue
        usage = (obj.get('message') or {}).get('usage')
        if not isinstance(usage, dict):
            continue
        return {
            'input': _num(usage.get('input_tokens')),
            'cache_create': _num(usage.get('cache_creation_input_tokens')),
            'cache_read': _num(usage.get('cache_read_input_tokens')),
        }
    return None


def base_payload(kind, raw):
    return {
        'v': PROTO_VERSION,
        'kind': kind,
        'sid': _s(raw.get('session_id'), 64),
        'host': _s(socket.gethostname(), 64),
        'cwd': _s(raw.get('cwd'), 256),
        'ts': int(time.time()),
    }


def event_payload(kind, raw):
    p = base_payload(kind, raw)
    if kind in ('pre_tool', 'post_tool'):
        p['tool'] = _s(raw.get('tool_name'), 64)
        if kind == 'pre_tool' and p['tool'] == 'TodoWrite':
            todos = (raw.get('tool_input') or {}).get('todos') or []
            p['todos'] = [
                {'content': _s(t.get('content'), 80), 'status': _s(t.get('status') or 'pending', 16)}
                for t in todos[:20] if isinstance(t, dict)
            ]
    cached = read_cache(p['sid']) or {}
    for key in ('model', 'ctx', 'cost', 'limits'):
        if key in cached:
            p[key] = cached[key]
    fresh = transcript_usage(raw.get('transcript_path'))
    fresh = {k: v for k, v in (fresh or {}).items() if v is not None}
    if fresh:
        ctx = dict(p.get('ctx') or {})
        ctx.update(fresh)
        size = ctx.get('size')
        parts = [ctx.get('input'), ctx.get('cache_create'), ctx.get('cache_read')]
        total = sum(x for x in parts if isinstance(x, (int, float)))
        ctx['used_pct'] = round(100.0 * total / size, 1) if size else None
        ctx.setdefault('size', None)
        ctx.setdefault('out_total', None)
        p['ctx'] = ctx
    return p


def _encode(payload):
    return base64.b64encode(json.dumps(payload, separators=(',', ':')).encode('utf-8')).decode('ascii')


def frame(payload):
    b64 = _encode(payload)
    if len(b64) > MAX_B64 and 'todos' in payload:
        payload = dict(payload)
        payload.pop('todos', None)
        b64 = _encode(payload)
    return '\x1b]777;ttmux;usage;' + b64 + '\x07'


def status_text(usage):
    parts = []
    model = (usage.get('model') or '').replace('claude-', '')
    if model:
        parts.append(model)
    ctx = usage.get('ctx') or {}
    if ctx.get('used_pct') is not None:
        parts.append('ctx %d%%' % round(ctx['used_pct']))
    if usage.get('cost') is not None:
        parts.append('$%.2f' % usage['cost'])
    fh = (usage.get('limits') or {}).get('five_hour') or {}
    if fh.get('used_pct') is not None:
        parts.append('5h %d%%' % round(fh['used_pct']))
    return ' · '.join(parts)


def load_settings():
    path = settings_path()
    if not os.path.exists(path):
        return {}
    with open(path, 'r', encoding='utf-8') as f:
        obj = json.load(f)
    if not isinstance(obj, dict):
        raise ValueError('top-level value is not an object')
    return obj


def our_command():
    return 'python3 ' + shlex.quote(relay_path())


def _hook_is_ours(entry, command):
    return isinstance(entry, dict) and any(
        isinstance(h, dict) and h.get('command') == command for h in entry.get('hooks', [])
    )


def install():
    os.makedirs(relay_dir(), exist_ok=True)
    me = os.path.abspath(__file__)
    if os.path.abspath(relay_path()) != me:
        with open(me, 'rb') as src, open(relay_path(), 'wb') as dst:
            dst.write(src.read())
    try:
        settings = load_settings()
    except ValueError as e:
        print('error: cannot parse %s (%s); not modified' % (settings_path(), e))
        return 1
    command = our_command()
    existing = settings.get('statusLine')
    if isinstance(existing, dict) and existing.get('command') != command:
        settings[PREVIOUS_KEY] = existing
        print('warning: replaced existing statusLine (saved as %s, restored by --uninstall): %s'
              % (PREVIOUS_KEY, json.dumps(existing, ensure_ascii=False)))
    settings['statusLine'] = {'type': 'command', 'command': command}
    hooks = settings.setdefault('hooks', {})
    for event in HOOK_EVENTS:
        entries = hooks.setdefault(event, [])
        if not any(_hook_is_ours(e, command) for e in entries):
            entries.append({'hooks': [{'type': 'command', 'command': command}]})
    write_json_atomic(settings_path(), settings)
    print('ttmux relay installed: ' + relay_path())
    print('settings updated:      ' + settings_path())
    return 0


def uninstall():
    try:
        settings = load_settings()
    except ValueError as e:
        print('error: cannot parse %s (%s); not modified' % (settings_path(), e))
        return 1
    command = our_command()
    hooks = settings.get('hooks')
    if isinstance(hooks, dict):
        for event in HOOK_EVENTS:
            entries = hooks.get(event)
            if not isinstance(entries, list):
                continue
            kept = [e for e in entries if not _hook_is_ours(e, command)]
            if kept:
                hooks[event] = kept
            else:
                hooks.pop(event, None)
    current = settings.get('statusLine')
    if isinstance(current, dict) and current.get('command') == command:
        previous = settings.pop(PREVIOUS_KEY, None)
        if previous:
            settings['statusLine'] = previous
        else:
            settings.pop('statusLine', None)
    write_json_atomic(settings_path(), settings)
    print('ttmux relay removed from ' + settings_path())
    return 0


def main(argv):
    if '--install' in argv:
        return install()
    if '--uninstall' in argv:
        return uninstall()
    try:
        raw = json.load(sys.stdin)
    except Exception:
        return 0
    if not isinstance(raw, dict):
        return 0
    event = raw.get('hook_event_name') or ('Status' if 'context_window' in raw else '')
    kind = EVENT_KIND.get(event)
    if not kind:
        debug('ignored event %r' % event)
        return 0
    if kind == 'status':
        usage = usage_from_status(raw)
        try:
            os.makedirs(usage_dir(), 0o700, exist_ok=True)
            write_json_atomic(_sid_file(_s(raw.get('session_id'), 64)), usage)
        except OSError as e:
            debug('cache write failed: %s' % e)
        sys.stdout.write(status_text(usage) + '\n')
        return 0
    payload = event_payload(kind, raw)
    seq = frame(payload)
    debug('%s %s' % (kind, seq))
    sys.stdout.write(json.dumps({'terminalSequence': seq}) + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
