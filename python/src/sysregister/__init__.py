"""The Python SDK over the SysRegister front's routes (ADR 0005).

    import os
    import sysregister

    db = sysregister.sreg(url="https://front.example", secret_key=os.environ["SREG_SECRET_KEY"])
    db.deploy(definitions_text, "sandbox")
    note = db.kind("Note").start({"status": "draft", "price": sysregister.amount(500)})
    db.kind("Note").change(note.unit, {"status": "published"})
    notes = db.kind("Note").list(facts=["status", "price"])
    one = db.kind("Note").get(note.unit, ["status", "price"])
"""

from . import define, typed
from .base import SregError
from .command import Operation
from .developer import (
    Sreg,
    KeyIsOfAnotherEnvironment,
    KindClient,
    ListedUnit,
    StartedUnit,
    sreg,
)
from . import membership
from .acts import ActEmpty, Acts, ChangeAct, JoinAct, LeaveAct, RetractAct, StartAct, StartedUnits, StartedUnitsMissing, TransferAct
from .nodes import BegunNode, NodeClient, NodeDefinitionsNeeded, NodeKindNotHeld, NotAMembershipKind
from .errors import SregRefusal, SregTransportError, WireError
from .grants import (
    AgentKey,
    Agents,
    Granted,
    GrantWithoutHolder,
    Grants,
    KeyPlacement,
    RotatedKey,
    StartedAgent,
    agent_key_begin_content,
    agent_key_end_content,
    agent_start_content,
    grant_content,
    grant_revoke_content,
)
from .history import (
    BlockEntry,
    Finding,
    KindDeclaring,
    LeafProof,
    Replay,
    SealedAction,
    SealedBlock,
    SealedFact,
    SignedHead,
    TransactionOutcome,
    UnitVersion,
    UnitVersions,
    VersionFact,
)
from .money import Holding, Ledger, Move, ledger
from .named import Amount, Decimal, Time
from .operation import (
    OperationArgumentMissing,
    OperationArgumentUnknown,
    OperationNotDefined,
    OperationNotHeld,
)
from .keyfile import KeyFile, KeyFileUnreadable
from .platform import IssuedKey, IssuedPublishable, Platform, ProductKeys, ProductMade, platform
from .publishable import PublishableKey, PublishableKeyUnreadable
from .query import Page as Page
from .reads import HeldFact, UnitFacts
from .secretkey import SecretKey, SecretKeyAbsent, SecretKeyUnreadable
from .trigger import TriggerKind, read_trigger_kind, write_trigger_kind
from .unique import FACT_VALUE_REPEATED, is_unique_list_refused, is_value_held
from .wire import CONTRACT_VERSION, ContractVersionMismatch

__version__ = "0.1.1"


def amount(minor: int) -> Amount:
    """An amount in minor units (cents, paisa)."""
    return Amount(minor)


def time(micros: int) -> Time:
    """A time in microseconds since 1970."""
    return Time(micros)


def decimal(text: str) -> Decimal:
    """A decimal as its text, such as "12.50"."""
    return Decimal(text)


__all__ = [
    "AgentKey",
    "Agents",
    "Granted",
    "GrantWithoutHolder",
    "Grants",
    "KeyPlacement",
    "RotatedKey",
    "StartedAgent",
    "agent_key_begin_content",
    "agent_key_end_content",
    "agent_start_content",
    "grant_content",
    "grant_revoke_content",
    "FACT_VALUE_REPEATED",
    "ActEmpty",
    "Acts",
    "Amount",
    "ChangeAct",
    "JoinAct",
    "LeaveAct",
    "RetractAct",
    "StartAct",
    "StartedUnits",
    "StartedUnitsMissing",
    "TransferAct",
    "BegunNode",
    "BlockEntry",
    "Decimal",
    "Finding",
    "Holding",
    "IssuedKey",
    "IssuedPublishable",
    "Sreg",
    "SregError",
    "SregRefusal",
    "SregTransportError",
    "CONTRACT_VERSION",
    "ContractVersionMismatch",
    "KeyIsOfAnotherEnvironment",
    "KeyFile",
    "KeyFileUnreadable",
    "KindClient",
    "KindDeclaring",
    "LeafProof",
    "Ledger",
    "ListedUnit",
    "Move",
    "NodeClient",
    "NodeDefinitionsNeeded",
    "NodeKindNotHeld",
    "NotAMembershipKind",
    "Operation",
    "OperationArgumentMissing",
    "OperationArgumentUnknown",
    "OperationNotDefined",
    "OperationNotHeld",
    "Platform",
    "ProductKeys",
    "ProductMade",
    "PublishableKey",
    "PublishableKeyUnreadable",
    "Replay",
    "SealedAction",
    "SealedBlock",
    "SealedFact",
    "SecretKey",
    "SecretKeyAbsent",
    "SecretKeyUnreadable",
    "SignedHead",
    "StartedUnit",
    "Time",
    "TransactionOutcome",
    "HeldFact",
    "UnitFacts",
    "UnitVersion",
    "UnitVersions",
    "VersionFact",
    "WireError",
    "amount",
    "sreg",
    "decimal",
    "is_unique_list_refused",
    "is_value_held",
    "ledger",
    "platform",
    "time",
]
