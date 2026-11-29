import base64
import json
import os
import shlex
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
        "total_input_tokens": 39399, "total_output_tokens": 4521,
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

FRAME_PREFIX = '\x1b]777;ttmux;usage;'


def run_relay(payload, home, env_extra=None, args=()):
    env = dict(os.environ)
    env.pop('TMUX', None)
    env.pop('TTMUX_RELAY_DEBUG', None)
    env['HOME'] = home
    env['PYTHONIOENCODING'] = 'utf-8'
    if env_extra:
        env.update(env_extra)
    data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    return subprocess.run(
        [sys.executable, RELAY, *args], input=data,
        capture_output=True, env=env, timeout=10,
    )


def decode_stdout_frame(stdout):
    lines = stdout.decode().splitlines()
    assert len(lines) == 1, lines
    obj = json.loads(lines[0])
    assert list(obj.keys()) == ['terminalSequence'], obj
    seq = obj['terminalSequence']
    assert seq.startswith(FRAME_PREFIX), seq[:30]
    assert seq.endswith('\x07')
    b64 = seq[len(FRAME_PREFIX):-1]
    return json.loads(base64.b64decode(b64)), b64


def cache_file(home, sid):
    return os.path.join(home, '.ttmux', 'usage', sid + '.json')


def write_transcript(home, lines):
    path = os.path.join(home, 'transcript.jsonl')
    with open(path, 'w', encoding='utf-8') as f:
        for obj in lines:
            f.write(json.dumps(obj) + '\n')
    return path


class RelayStatusTest(unittest.TestCase):
    def test_status_writes_cache_and_prints_plain_status_line(self):
        with tempfile.TemporaryDirectory() as home:
            proc = run_relay(STATUS_INPUT, home)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            line = proc.stdout.decode().strip()
            self.assertIn('opus-5', line)
            self.assertIn('42%', line)
            self.assertIn('5h 12%', line)
            self.assertNotIn('\x1b', line)
            with open(cache_file(home, 'sess-123')) as f:
                cached = json.load(f)
            self.assertEqual(cached['model'], 'claude-opus-5')
            self.assertEqual(cached['ctx']['used_pct'], 42.5)
            self.assertEqual(cached['ctx']['size'], 1000000)
            self.assertEqual(cached['ctx']['cache_create'], 13046)
            self.assertEqual(cached['cost'], 0.1234)
            self.assertEqual(cached['limits']['seven_day']['resets_at'], 1725900000)

    def test_status_without_hook_event_name_is_still_status(self):
        with tempfile.TemporaryDirectory() as home:
            raw = dict(STATUS_INPUT)
            raw.pop('hook_event_name')
            run_relay(raw, home)
            self.assertTrue(os.path.exists(cache_file(home, 'sess-123')))

    @unittest.skipIf(os.name == 'nt', 'POSIX permissions')
    def test_usage_dir_is_owner_only(self):
        with tempfile.TemporaryDirectory() as home:
            run_relay(STATUS_INPUT, home)
            mode = os.stat(os.path.join(home, '.ttmux', 'usage')).st_mode & 0o777
            self.assertEqual(mode, 0o700)


class RelayHookTest(unittest.TestCase):
    def test_hook_prints_only_terminal_sequence_json(self):
        with tempfile.TemporaryDirectory() as home:
            proc = run_relay(PRE_TOOL_INPUT, home)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            p, _ = decode_stdout_frame(proc.stdout)
            self.assertEqual(p['v'], 1)
            self.assertEqual(p['kind'], 'pre_tool')
            self.assertEqual(p['sid'], 'sess-123')
            self.assertEqual(p['tool'], 'Bash')
            self.assertTrue(p['host'])
            self.assertNotIn('todos', p)
            self.assertNotIn('ctx', p)

    def test_hook_merges_cached_usage(self):
        with tempfile.TemporaryDirectory() as home:
            run_relay(STATUS_INPUT, home)
            raw = dict(PRE_TOOL_INPUT)
            raw['hook_event_name'] = 'Stop'
            proc = run_relay(raw, home)
            p, _ = decode_stdout_frame(proc.stdout)
            self.assertEqual(p['kind'], 'stop')
            self.assertEqual(p['model'], 'claude-opus-5')
            self.assertEqual(p['ctx']['used_pct'], 42.5)
            self.assertEqual(p['cost'], 0.1234)
            self.assertEqual(p['limits']['five_hour']['used_pct'], 12)

    def test_hook_refreshes_context_from_transcript_tail(self):
        with tempfile.TemporaryDirectory() as home:
            run_relay(STATUS_INPUT, home)
            transcript = write_transcript(home, [
                {"type": "user", "message": {"role": "user", "content": "hi"}},
                {"type": "assistant", "isSidechain": False,
                 "message": {"role": "assistant", "usage": {"input_tokens": 5, "cache_creation_input_tokens": 100000, "cache_read_input_tokens": 300000, "output_tokens": 7}}},
                {"type": "user", "message": {"role": "user", "content": [{"type": "tool_result"}]}},
            ])
            raw = dict(PRE_TOOL_INPUT)
            raw['hook_event_name'] = 'PostToolUse'
            raw['transcript_path'] = transcript
            proc = run_relay(raw, home)
            p, _ = decode_stdout_frame(proc.stdout)
            self.assertEqual(p['ctx']['input'], 5)
            self.assertEqual(p['ctx']['cache_create'], 100000)
            self.assertEqual(p['ctx']['cache_read'], 300000)
            self.assertEqual(p['ctx']['size'], 1000000)
            self.assertEqual(p['ctx']['used_pct'], 40.0)

    def test_hook_ignores_sidechain_and_missing_transcript(self):
        with tempfile.TemporaryDirectory() as home:
            transcript = write_transcript(home, [
                {"type": "assistant", "isSidechain": False,
                 "message": {"usage": {"input_tokens": 1, "cache_creation_input_tokens": 2, "cache_read_input_tokens": 3}}},
                {"type": "assistant", "isSidechain": True,
                 "message": {"usage": {"input_tokens": 999, "cache_creation_input_tokens": 999, "cache_read_input_tokens": 999}}},
            ])
            raw = dict(PRE_TOOL_INPUT)
            raw['transcript_path'] = transcript
            p, _ = decode_stdout_frame(run_relay(raw, home).stdout)
            self.assertEqual(p['ctx']['input'], 1)
            self.assertIsNone(p['ctx']['size'])
            self.assertIsNone(p['ctx']['used_pct'])
            raw['transcript_path'] = os.path.join(home, 'missing.jsonl')
            p, _ = decode_stdout_frame(run_relay(raw, home).stdout)
            self.assertNotIn('ctx', p)

    def test_partial_transcript_usage_keeps_cached_numbers(self):
        with tempfile.TemporaryDirectory() as home:
            run_relay(STATUS_INPUT, home)
            transcript = write_transcript(home, [
                {"type": "assistant", "isSidechain": False,
                 "message": {"usage": {"input_tokens": 9, "cache_creation_input_tokens": 13046}}},
            ])
            raw = dict(PRE_TOOL_INPUT)
            raw['transcript_path'] = transcript
            p, _ = decode_stdout_frame(run_relay(raw, home).stdout)
            self.assertEqual(p['ctx']['input'], 9)
            self.assertEqual(p['ctx']['cache_read'], 26351)
            self.assertEqual(p['ctx']['used_pct'], 3.9)

    def test_todowrite_carries_trimmed_todos(self):
        with tempfile.TemporaryDirectory() as home:
            raw = dict(PRE_TOOL_INPUT)
            raw['tool_name'] = 'TodoWrite'
            raw['tool_input'] = {'todos': [{'content': 'x' * 200, 'status': 'in_progress'}] * 30}
            p, _ = decode_stdout_frame(run_relay(raw, home).stdout)
            self.assertEqual(len(p['todos']), 20)
            self.assertEqual(len(p['todos'][0]['content']), 80)
            self.assertEqual(p['todos'][0]['status'], 'in_progress')

    def test_all_hook_kinds(self):
        with tempfile.TemporaryDirectory() as home:
            for ev, kind in (('Stop', 'stop'), ('UserPromptSubmit', 'prompt'), ('PostToolUse', 'post_tool'), ('PreToolUse', 'pre_tool')):
                raw = dict(PRE_TOOL_INPUT)
                raw['hook_event_name'] = ev
                p, _ = decode_stdout_frame(run_relay(raw, home).stdout)
                self.assertEqual(p['kind'], kind)

    def test_unknown_event_prints_nothing(self):
        with tempfile.TemporaryDirectory() as home:
            raw = dict(PRE_TOOL_INPUT)
            raw['hook_event_name'] = 'Notification'
            proc = run_relay(raw, home)
            self.assertEqual(proc.returncode, 0)
            self.assertEqual(proc.stdout, b'')


class RelayFramingTest(unittest.TestCase):
    def test_no_tmux_wrapping(self):
        with tempfile.TemporaryDirectory() as home:
            proc = run_relay(PRE_TOOL_INPUT, home, env_extra={'TMUX': '/tmp/tmux-1000/default,1,0'})
            _, _ = decode_stdout_frame(proc.stdout)

    def test_frame_drops_todos_when_oversize(self):
        with tempfile.TemporaryDirectory() as home:
            status = json.loads(json.dumps(STATUS_INPUT))
            status['session_id'] = 's' * 64
            status['model']['id'] = 'm' * 64
            run_relay(status, home)
            raw = dict(PRE_TOOL_INPUT)
            raw['session_id'] = 's' * 64
            raw['cwd'] = '/' + 'c' * 255
            raw['tool_name'] = 'TodoWrite'
            raw['tool_input'] = {'todos': [{'content': 'y' * 80, 'status': 'in_progress'}] * 20}
            p, b64 = decode_stdout_frame(run_relay(raw, home).stdout)
            self.assertNotIn('todos', p)
            self.assertLessEqual(len(b64), 3500)

    def test_bad_stdin_exits_zero_silently(self):
        with tempfile.TemporaryDirectory() as home:
            proc = run_relay(b'not json', home)
            self.assertEqual(proc.returncode, 0)
            self.assertEqual(proc.stdout, b'')

    def test_debug_log_written(self):
        with tempfile.TemporaryDirectory() as home:
            log = os.path.join(home, 'relay.log')
            run_relay(PRE_TOOL_INPUT, home, env_extra={'TTMUX_RELAY_DEBUG': log})
            with open(log) as f:
                content = f.read()
            self.assertIn('pre_tool', content)
            self.assertIn(FRAME_PREFIX, content)


class RelayInstallTest(unittest.TestCase):
    def _settings(self, home):
        with open(os.path.join(home, '.claude', 'settings.json')) as f:
            return json.load(f)

    def _cmd(self, home):
        # 与脚本的 our_command() 一致：Windows 临时目录含反斜杠/冒号时会被 shlex.quote 加引号
        return 'python3 ' + shlex.quote(os.path.join(home, '.ttmux', 'ttmux-relay.py'))

    def test_install_writes_statusline_and_hooks(self):
        with tempfile.TemporaryDirectory() as home:
            proc = run_relay(b'', home, args=('--install',))
            self.assertEqual(proc.returncode, 0, proc.stderr)
            installed = os.path.join(home, '.ttmux', 'ttmux-relay.py')
            with open(installed, 'rb') as a, open(RELAY, 'rb') as b:
                self.assertEqual(a.read(), b.read())
            s = self._settings(home)
            self.assertEqual(s['statusLine'], {'type': 'command', 'command': self._cmd(home)})
            for ev in ('UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'):
                self.assertEqual(s['hooks'][ev], [{'hooks': [{'type': 'command', 'command': self._cmd(home)}]}])

    def test_install_is_idempotent_and_preserves_existing(self):
        with tempfile.TemporaryDirectory() as home:
            os.makedirs(os.path.join(home, '.claude'))
            existing = {'model': 'opus', 'hooks': {'Stop': [{'hooks': [{'type': 'command', 'command': 'echo done'}]}]}}
            with open(os.path.join(home, '.claude', 'settings.json'), 'w') as f:
                json.dump(existing, f)
            run_relay(b'', home, args=('--install',))
            run_relay(b'', home, args=('--install',))
            s = self._settings(home)
            self.assertEqual(s['model'], 'opus')
            self.assertEqual(len(s['hooks']['Stop']), 2)
            self.assertEqual(s['hooks']['Stop'][0]['hooks'][0]['command'], 'echo done')
            self.assertEqual(len(s['hooks']['PreToolUse']), 1)
            self.assertNotIn('_ttmux_previous_statusLine', s)

    def test_install_stashes_foreign_statusline_and_uninstall_restores(self):
        with tempfile.TemporaryDirectory() as home:
            os.makedirs(os.path.join(home, '.claude'))
            foreign = {'type': 'command', 'command': 'my-status.sh', 'padding': 0}
            with open(os.path.join(home, '.claude', 'settings.json'), 'w') as f:
                json.dump({'statusLine': foreign, 'hooks': {'Stop': [{'hooks': [{'type': 'command', 'command': 'echo done'}]}]}}, f)
            proc = run_relay(b'', home, args=('--install',))
            self.assertIn('warning', proc.stdout.decode().lower())
            s = self._settings(home)
            self.assertEqual(s['statusLine']['command'], self._cmd(home))
            self.assertEqual(s['_ttmux_previous_statusLine'], foreign)
            proc = run_relay(b'', home, args=('--uninstall',))
            self.assertEqual(proc.returncode, 0, proc.stderr)
            s = self._settings(home)
            self.assertEqual(s['statusLine'], foreign)
            self.assertNotIn('_ttmux_previous_statusLine', s)
            self.assertEqual(s['hooks']['Stop'], [{'hooks': [{'type': 'command', 'command': 'echo done'}]}])
            self.assertNotIn('PreToolUse', s['hooks'])

    def test_uninstall_without_previous_removes_statusline(self):
        with tempfile.TemporaryDirectory() as home:
            run_relay(b'', home, args=('--install',))
            run_relay(b'', home, args=('--uninstall',))
            s = self._settings(home)
            self.assertNotIn('statusLine', s)
            self.assertEqual(s.get('hooks', {}), {})

    def test_install_malformed_settings_fails_cleanly(self):
        with tempfile.TemporaryDirectory() as home:
            os.makedirs(os.path.join(home, '.claude'))
            path = os.path.join(home, '.claude', 'settings.json')
            with open(path, 'w') as f:
                f.write('not json')
            proc = run_relay(b'', home, args=('--install',))
            self.assertEqual(proc.returncode, 1)
            self.assertIn('settings.json', (proc.stdout + proc.stderr).decode())
            with open(path) as f:
                self.assertEqual(f.read(), 'not json')


if __name__ == '__main__':
    unittest.main()
