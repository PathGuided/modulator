"""Trusted local development fixture. Only IDs, counts and marks leave this process."""
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory

from replay import diagnose

# Each letter is one tool write of a source file. Short histories stage additions
# to the public API before the consumer changes. Other histories wire it up too.
paths = dict(e='exceptions', c='config', m='core', i='__init__')
calibration = [
    ('a', 'ce', 'optional', 'wrong_type_of_optional_value', 'c', 'check_types: bool = True', 'check_types: bool = False'),
    ('b', 'ecmi', 'config', 'type_hooks', 'm', 'if type_ in config.type_hooks:', 'if type_ in config.type_hooks and not data:'),
]
cases = [
    ('01', 'ec', 'base', 'missing_value_of_nested_data_class', 'e', '{parent_field_path}.{self.field_path}', '{self.field_path}.{parent_field_path}'),
    ('02', 'ce', 'base', 'additional_values', 'c', 'strict: bool = False', 'strict: bool = True'),
    ('03', 'eci', 'config', 'strict', 'e', 'self.keys = keys', 'self.keys = set()'),
    ('04', 'ecmi', 'config', 'cast', 'm', 'data = type_(data)', 'data = data'),
    ('05', 'cemi', 'base', 'wrong_type', 'c', None, None),
    ('06', 'ecim', 'base', 'missing_value', 'c', None, None),
    ('07', 'cemi', 'config', 'type_hooks_and_union', 'm', 'data = config.type_hooks[type_](data)', 'data = config.type_hooks[type_]'),
    ('08', 'cmei', 'base', 'nested_data_class', 'm', 'and isinstance(data, Mapping):', 'and not isinstance(data, Mapping):'),
]


def load(root):
    repo = Path(os.environ['DEV_PY']).resolve()
    patch = repo.parent / 'reference/solution.patch'
    assert hashlib.sha256(patch.read_bytes()).hexdigest() == '8b64f598f655021b883f6efbcafd36619936fab05021ff223b99c7742a58364e'
    archive = subprocess.check_output(['git', 'archive', '04e1b80901bfe63d20eb22096737ed412266675f',
                                       'dacite', 'tests'], cwd=repo)
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(root, filter='data')

    def snapshot():
        return {k: (root / f'dacite/{v}.py').read_text() for k, v in paths.items()}

    old = snapshot()
    subprocess.run(['git', 'apply', '--include=dacite/*', str(patch)], cwd=root, check=True)
    return old, snapshot()


def run(root, files, test):
    with TemporaryDirectory() as temp:
        env = {k: v for k, v in os.environ.items() if not k.startswith(('PYTEST_', 'PYTHON'))}
        target = Path(temp) / 'copy'
        shutil.copytree(root, target)
        for k, text in files.items():
            (target / f'dacite/{paths[k]}.py').write_text(text)
        p = subprocess.run([sys.executable, '-B', '-m', 'pytest', '-q', '-p', 'no:cacheprovider', test],
                           cwd=target, env={**env, 'PYTEST_DISABLE_PLUGIN_AUTOLOAD': '1'},
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if p.returncode == 0 and '1 passed' in p.stdout:
            return True
        if p.returncode == 1 and f'FAILED {test}' in p.stdout and '1 failed' in p.stdout:
            return False
        if p.returncode in (2, 4) and 'ImportError' in p.stdout and 'cannot import name' in p.stdout:
            return None
        raise RuntimeError(p.stdout[-1200:])


def screen(root, old, new, row, arms):
    task, order, suite, name, culprit, before, after = row
    test = f'tests/core/test_{suite}.py::test_from_dict_with_{name}'
    if before is None:
        defaults = [line for line in new[culprit].splitlines()
                    if line.endswith(': bool = False') and line not in old[culprit].splitlines()]
        assert len(defaults) == 2
        before = defaults[1]
        after = before.replace('False', 'True')
    assert new[culprit].count(before) == 1, task
    clean = {**old, **{k: new[k] for k in order}}
    versions = [old]
    for key in order:
        value = new[key].replace(before, after) if key == culprit else new[key]
        versions.append({**versions[-1], key: value})
    broken = versions[-1]
    assert [k for k in paths if broken[k] != clean[k]] == [culprit]
    assert run(root, old, test) is True, task
    assert run(root, clean, test) is True, task
    assert run(root, new, test) is True, task
    assert run(root, broken, test) is False, task
    result = {}
    for arm in arms:
        calls = []

        def observe(files):
            calls.append(run(root, files, test))
            return calls[-1]

        answer = diagnose(versions, arm, observe)
        result[arm] = dict(mark='P' if answer == culprit else 'F', wrong=answer is not None and answer != culprit,
                           calls=len(calls), invalid=calls.count(None))
    return result


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Assertions must be enabled')
    with TemporaryDirectory() as temp:
        root = Path(temp)
        old, new = load(root)
        if sys.argv[1] == 'check':
            scores = [screen(root, old, new, t, ['files', 'prefix']) for t in calibration]
            assert sum(s['files']['mark'] == 'P' for s in scores) == 1
            assert all(s['prefix']['mark'] == 'P' for s in scores)
            # Validate the grader on a third distinct bug outside the scored tests.
            third = ('x', 'ce', 'config', 'missing_forward_reference', 'e',
                     'self.message = message', 'self.message = ""')
            screen(root, old, new, third, [])
            print(scores)
        else:
            arms = json.load(sys.stdin)
            assert set(sum(arms.values(), [])) == {'files', 'latest', 'prefix', 'guard', 'skip'}
            for task, order in arms.items():
                row = next(r for r in cases if r[0] == task)
                print(json.dumps([task, screen(root, old, new, row, order)]), flush=True)
