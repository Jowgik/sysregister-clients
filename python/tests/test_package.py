"""The package is typed: it ships py.typed, and its version is the one pyproject.toml states."""

from importlib import resources
from pathlib import Path

import sysregister


def test_the_package_is_marked_typed() -> None:
    assert resources.files("sysregister").joinpath("py.typed").is_file()


def test_the_version_is_the_one_pyproject_states() -> None:
    pyproject = Path(__file__).resolve().parent.parent / "pyproject.toml"
    assert f'version = "{sysregister.__version__}"' in pyproject.read_text(encoding="utf-8")
