import base64
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
RELAY = os.path.join(HERE, '..', 'resources', 'remote', 'ttmux-relay.py')

STATUS_INPUT = {
    "hook_event_name": "Status",
    "session_id": "sess-123",
    "cwd": "/home/u/proj",
    "model": {"id": "claude-opus-5", "display_name": "Opus"},
    "context_window": {
        "total_input_tokens": 15234, "total_output_tokens": 4521,
        "context_window_size": 1000000, "used_percentage": 42.5,
        "current_usage": {"input_tokens": 2, "cache_creation_input_tokens": 13046, "cache_read_input_tokens": 26351},
    },
    "cost": {"total_cost_usd": 0.1234},
    "rate_limits": {
        "five_hour": {"used_percentage": 12, "resets_at": 1725360000},
        "seven_day": {"used_percentage": 34, "resets_at": 1725900000},
    },
}

PRE_TOOL_INPUT = {
    "hook_event_name": "PreToolUse", "session_id": "sess-123", "cwd": "/home/u/proj",
    "tool_name": "Bash", "tool_input": {"command": "ls -la"},
}


def run_relay(payload, env_extra=None, args=()):
    tty = tempfile.NamedTemporaryFile(delete=False)
    tty.close()
    env = dict(os.environ)
    env.pop('TMUX', None)
    env['TTMUX_RELAY_TTY'] = tty.name
    if env_extra:
        env.update(env_extra)
    proc = subprocess.run(
        [sys.executable, RELAY, *args], input=json.dumps(payload).encode(),
        capture_output=True, env=env, timeout=10,
    )
    with open(tty.name, 'rb') as f:
        written = f.read()
    os.unlink(tty.name)
    return proc, written


def decode_frame(written):
    prefix = b'\x1b]7777;ttmux;usage;'
    assert written.startswith(prefix), written[:40]
    assert written.endswith(b'\x07')
    b64 = written[len(prefix):-1]
    return json.loads(base64.b64decode(b64))


class RelayStatusTest(unittest.TestCase):
    def test_status_emits_frame_and_status_line(self):
        proc, written = run_relay(STATUS_INPUT)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        p = decode_frame(written)
        self.assertEqual(p['v'], 1)
        self.assertEqual(p['kind'], 'status')
        self.assertEqual(p['sid'], 'sess-123')
        self.assertEqual(p['model'], 'claude-opus-5')
        self.assertEqual(p['ctx']['used_pct'], 42.5)
        self.assertEqual(p['ctx']['size'], 1000000)
        self.assertEqual(p['ctx']['cache_create'], 13046)
        self.assertEqual(p['ctx']['out_total'], 4521)
        self.assertEqual(p['cost'], 0.1234)
        self.assertEqual(p['limits']['five_hour']['used_pct'], 12)
        self.assertEqual(p['limits']['seven_day']['resets_at'], 1725900000)
        self.assertTrue(p['host'])
        line = proc.stdout.decode().strip()
        self.assertIn('opus-5', line)
        self.assertIn('42%', line)
        self.assertIn('5h 12%', line)

    def test_status_without_hook_event_name_is_still_status(self):
        raw = dict(STATUS_INPUT)
        raw.pop('hook_event_name')
        _, written = run_relay(raw)
        self.assertEqual(decode_frame(written)['kind'], 'status')


class RelayHookTest(unittest.TestCase):
    def test_pre_tool_emits_frame_and_prints_nothing(self):
        proc, written = run_relay(PRE_TOOL_INPUT)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(proc.stdout, b'')
        p = decode_frame(written)
        self.assertEqual(p['kind'], 'pre_tool')
        self.assertEqual(p['tool'], 'Bash')
        self.assertNotIn('todos', p)

    def test_todowrite_carries_trimmed_todos(self):
        raw = dict(PRE_TOOL_INPUT)
        raw['tool_name'] = 'TodoWrite'
        raw['tool_input'] = {'todos': [{'content': 'x' * 200, 'status': 'in_progress'}] * 30}
        _, written = run_relay(raw)
        p = decode_frame(written)
        self.assertEqual(len(p['todos']), 20)
        self.assertEqual(len(p['todos'][0]['content']), 80)
        self.assertEqual(p['todos'][0]['status'], 'in_progress')

    def test_stop_and_prompt_kinds(self):
        for ev, kind in (('Stop', 'stop'), ('UserPromptSubmit', 'prompt'), ('PostToolUse', 'post_tool')):
            raw = dict(PRE_TOOL_INPUT)
            raw['hook_event_name'] = ev
            _, written = run_relay(raw)
            self.assertEqual(decode_frame(written)['kind'], kind)

    def test_unknown_event_writes_nothing(self):
        raw = dict(PRE_TOOL_INPUT)
        raw['hook_event_name'] = 'Notification'
        proc, written = run_relay(raw)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(written, b'')
        self.assertEqual(proc.stdout, b'')


class RelayFramingTest(unittest.TestCase):
    def test_tmux_passthrough_wrapping(self):
        _, written = run_relay(STATUS_INPUT, env_extra={'TMUX': '/tmp/tmux-1000/default,1,0'})
        self.assertTrue(written.startswith(b'\x1bPtmux;\x1b\x1b]7777;'))
        self.assertTrue(written.endswith(b'\x07\x1b\\'))

    def test_frame_stays_under_pipe_buf(self):
        raw = dict(PRE_TOOL_INPUT)
        raw['tool_name'] = 'TodoWrite'
        raw['tool_input'] = {'todos': [{'content': 'y' * 80, 'status': 'pending'}] * 20}
        _, written = run_relay(raw)
        self.assertLess(len(written), 4096)

    def test_bad_stdin_exits_zero_silently(self):
        tty = tempfile.NamedTemporaryFile(delete=False); tty.close()
        env = dict(os.environ, TTMUX_RELAY_TTY=tty.name)
        proc = subprocess.run([sys.executable, RELAY], input=b'not json', capture_output=True, env=env, timeout=10)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(proc.stdout, b'')
        os.unlink(tty.name)


class RelayInstallTest(unittest.TestCase):
    def _run_install(self, home):
        env = dict(os.environ, HOME=home)
        return subprocess.run([sys.executable, RELAY, '--install'], capture_output=True, env=env, timeout=10)

    def test_install_writes_statusline_and_hooks(self):
        with tempfile.TemporaryDirectory() as home:
            proc = self._run_install(home)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertTrue(os.path.exists(os.path.join(home, '.ttmux', 'ttmux-relay.py')))
            with open(os.path.join(home, '.claude', 'settings.json')) as f:
                s = json.load(f)
            cmd = 'python3 ' + os.path.join(home, '.ttmux', 'ttmux-relay.py')
            self.assertEqual(s['statusLine'], {'type': 'command', 'command': cmd})
            for ev in ('UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'):
                self.assertEqual(s['hooks'][ev], [{'hooks': [{'type': 'command', 'command': cmd}]}])

    def test_install_is_idempotent_and_preserves_existing(self):
        with tempfile.TemporaryDirectory() as home:
            os.makedirs(os.path.join(home, '.claude'))
            existing = {
                'model': 'opus',
                'hooks': {'Stop': [{'hooks': [{'type': 'command', 'command': 'echo done'}]}]},
            }
            with open(os.path.join(home, '.claude', 'settings.json'), 'w') as f:
                json.dump(existing, f)
            self._run_install(home)
            self._run_install(home)
            with open(os.path.join(home, '.claude', 'settings.json')) as f:
                s = json.load(f)
            self.assertEqual(s['model'], 'opus')
            self.assertEqual(len(s['hooks']['Stop']), 2)
            self.assertEqual(s['hooks']['Stop'][0]['hooks'][0]['command'], 'echo done')
            self.assertEqual(len(s['hooks']['PreToolUse']), 1)


if __name__ == '__main__':
    unittest.main()
