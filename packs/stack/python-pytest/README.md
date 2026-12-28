# pytest Stack Pack (`pathguided-stack-python-pytest`)

Conservative stack pack for Python projects that set up pytest (`packs/stack/python-pytest/pack.json`). It applies to `build`.

## `pytest-empty-selection`

Recover from an empty test selection by checking collection and correcting the selector. See the [diagnostic evidence and limits](../../../docs/stack-diagnostics.md).

## `python-pytest-before-finish`

After a change to a `.py` or `.pyi` file or a `pyproject.toml`, the finish is held until tests have passed on the current files. The rule asks for the tests that cover the change, such as `pytest tests/test_app.py` or `pytest -k parser`, and not for the whole suite. These commands count, with or without a selection of tests:

- `pytest` or `python -m pytest`, with any Python version, path or virtual environment
- the same through `uv run`, `poetry run`, `pdm run` or `pipenv run`, also with options such as `uv run --frozen`
- `tox` or `make test`, without arguments

- **Where:** in a folder with the project's configuration, such as `pyproject.toml` or `pytest.ini`.
- **Does not count:** a launcher option that selects another project (`uv run --directory`, `--project` or `--package`, `poetry -C`, `pdm run -p`), test files outside the project, `--pyargs`, an argument file such as `@selection.txt`, or an information request such as `--collect-only`, `--cache-show` or `--funcargs`.
- **A project without tests** is not held: pytest then reports that no tests ran, which turns the check off.
- **If pytest is not installed**, the check is off. Modulator looks for `pytest` on `PATH` and in `.venv` and `venv`, and accepts `uv`, `poetry`, `pdm`, `pipenv` or `tox` if it is installed and the project has its lock or configuration file. The check also turns on once one of the commands has worked.

**Selected tests.** Pytest must report at least one passed test, in a tool call of its own. You can still use `cd services/api && pytest tests/test_app.py` to run in a project folder. On unchanged code, rerun each failed selection with the same pytest arguments or pass the whole suite. A failed full run, including `tox` or `make test`, requires a full pass. After another edit, any selection counts again. Modulator does not check that the selection covers the change, so a break elsewhere can go unnoticed until your CI runs.

**With an output pipe**, such as `python -m pytest 2>&1 | tail -5`, a run counts if pytest's totals are visible. It does not count through `head` or `grep`, and neither does a piped `tox` or `make test`.

Limits: only the forms above count. After a pass in another form, such as `coverage run -m pytest`, `uvx pytest` or `nox`, the finish is still refused.

The separate [Ruff pack](../../../docs/build-tool-signals.md#ruff) advises on automatic fixes and [package exports](../../../docs/language-diagnostics.md#python). If your project must pass `ruff check`, add it with [your own rule](../../README.md#require-a-command-after-editing-files).

**Multiple projects.** Run the check in each edited project that configures this tool, for example `cd services/api && pytest`. Another project's configuration alone cannot require this tool in a nested Python project with its own manifest. See [project coverage](../../../docs/project-checks.md).

A command counts only if it exits with 0 while the files stay the same. [Require a command after editing files](../../README.md#require-a-command-after-editing-files) describes pipes, undone edits and large projects. To turn the rule off, use `none` or your own list of [stacks](../../../docs/cli-and-configuration.md#automatic-stack-packs), or add its ID to `disabled_rules` in `.modulator/config.json`.
