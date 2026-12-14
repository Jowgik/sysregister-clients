"""Every refusal is one exception type carrying its JG code (ADR 0005 section 5).

The front answers a refusal as `{"code": ...}`, and an act the engine decided as `{"outcome", "code", "transaction", "time"}`; nothing
is raised as a string, nothing is swallowed and no field an answer lacks is filled in.
"""

from __future__ import annotations

from dataclasses import dataclass

from .base import SregError
from .ids import Id


class WireError(SregError):
    """The front's answer is not shaped as its contract says: the field named is absent or of another type."""

    def __init__(self, where: str, why: str) -> None:
        super().__init__(f"{where}: {why}")
        self.where = where
        self.why = why


@dataclass(frozen=True)
class FrontRefused:
    """The front refused before the engine decided."""


@dataclass(frozen=True)
class Unproven:
    """The front could not prove the request's claim."""


@dataclass(frozen=True)
class EngineRefused:
    """The engine refused the act and recorded it."""

    transaction: Id
    time: int


@dataclass(frozen=True)
class Repeated:
    """The engine refused the act as a repeat of the transaction it refused first."""

    first: Id
    time: int


RefusalCase = FrontRefused | Unproven | EngineRefused | Repeated


@dataclass(frozen=True)
class RefusalWords:
    """What the front says of a refusal it made itself, and what to do next: the words a developer reads."""

    says: str
    next: str


@dataclass(frozen=True)
class NoCause:
    """The refusal wraps no cause."""


@dataclass(frozen=True)
class CauseRefused:
    code: str


@dataclass(frozen=True)
class CauseUnproven:
    code: str


@dataclass(frozen=True)
class CauseWriterStopped:
    code: str
    cause: RefusalCause


@dataclass(frozen=True)
class CauseRowsUnreadable:
    codes: tuple[str, ...]


RefusalCause = NoCause | CauseRefused | CauseUnproven | CauseWriterStopped | CauseRowsUnreadable


@dataclass(frozen=True)
class NoPlace:
    """The refusal is not of the definitions file."""


@dataclass(frozen=True)
class AtLine:
    """The line of the definitions text and the field the refusal names."""

    line: int
    field: str


DefinitionsPlace = NoPlace | AtLine


def checked_code(code: str, where: str) -> str:
    """A code is `JG` and digits."""
    digits = code[2:]
    if not code.startswith("JG") or not digits or not all(char in "0123456789" for char in digits):
        raise WireError(where, f"{code!r} is not a JG code")
    return code


def _words(code: str, status: int, came: RefusalCase) -> str:
    match came:
        case FrontRefused():
            return f"{code}: the front refused the request (HTTP {status})"
        case Unproven():
            return f"{code}: the front could not prove the request's claim (HTTP {status})"
        case EngineRefused(transaction, _):
            return f"{code}: the engine refused the act and recorded it as transaction {transaction} (HTTP {status})"
        case Repeated(first, _):
            return f"{code}: the engine refused the act as a repeat of transaction {first}, which it refused first (HTTP {status})"


class SregRefusal(SregError):
    """The front refused a request, with the engine's code and the HTTP status of the code's class."""

    def __init__(
        self,
        code: str,
        status: int,
        came: RefusalCase,
        words: RefusalWords | None = None,
        cause: RefusalCause = NoCause(),
        place: DefinitionsPlace = NoPlace(),
    ) -> None:
        super().__init__(_words(code, status, came))
        self.code = code
        self.status = status
        self.came = came
        self.words = words
        self.cause = cause
        self.place = place


class SregTransportError(SregError):
    """The request never reached an answer: the connection failed."""

    def __init__(self, method: str, target: str, failure: Exception) -> None:
        super().__init__(f"{method} {target} reached no answer: {failure}")
        self.method = method
        self.target = target
        self.failure = failure
