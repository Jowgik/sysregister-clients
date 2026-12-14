"""The byte layer's parts that need no front: ids, the leaf formula, values, keys and claims, commands, names, and the definitions file.

That the engine reads these bytes as the SDK writes them is held by test_bytes.py (the engine's own fixtures) and by a live front.
"""

from __future__ import annotations

import hashlib
import struct

import pytest
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from sysregister.carried import ACT, BODY, CLASS, DECLARING, NAME, PROJECT, VERSION, CarriedVersion, Declared, Moved, carried_facts
from sysregister.claim import Signer, message
from sysregister.command import (
    Change,
    Content,
    NoSingleOperation,
    Operation,
    Start,
    Sides,
    KindVersion,
    Transfer,
    action_of,
    called,
    command_hash,
    empty_content,
    encode,
    sign_command_under,
    used,
)
from sysregister.declaration import FactDeclaration, TextClass, TextLimits, declaration_fields, put_declaration
from sysregister.definitions import DefinitionsUnreadable, compile_definitions
from sysregister.exactjson import ExactJsonUnreadable, parse_exact
from sysregister.fact import (
    ActFactAsk,
    AmountValue,
    BytesValue,
    DecimalValue,
    FactAsk,
    FactValue,
    NumberValue,
    TextValue,
    TimeValue,
    ValueMalformed,
    YesNoValue,
    decode_value,
    encode_value,
    fact_type_number,
)
from sysregister.ids import IdMalformed, id_at, id_bytes, id_from_bytes, id_micros, issue_id, parse_id
from sysregister.key import OriginKey, Place, SecretNotThirtyTwoBytes
from sysregister.leaf import Domain, f_absent, f_bytes, f_flag, f_id, f_int, f_leaf, f_text, f_time, leaf
from sysregister.names import FactNameMalformed, attribute_of
from sysregister.octets import Base64Malformed, NumberOutOfRange, from_base64, from_base64url_unpadded, i64, to_base64
from sysregister.put import Put

PROJECT_WALL = issue_id()


def test_an_id_is_a_uuid_version_7_issued_ones_parse_other_versions_and_text_are_refused() -> None:
    issued = issue_id()
    assert parse_id(issued) == issued
    assert parse_id(issued.upper()) == issued
    assert issued[14] == "7"
    for bad in ["", "not an id", "01950000-0000-4000-8000-000000000001", "01950000-0000-7000-c000-000000000001", "0195000000007000800000000000000001"]:
        with pytest.raises(IdMalformed):
            parse_id(bad)
    assert id_from_bytes(id_bytes(issued)) == issued
    with pytest.raises(IdMalformed):
        id_from_bytes(bytes(15))


def test_an_issued_id_holds_the_time_it_was_issued_at_in_microseconds() -> None:
    first = issue_id()
    assert id_micros(first) % 1000 == 0
    assert id_micros(id_at(1_700_000_000_123, bytes(10))) == 1_700_000_000_123_000


def test_each_operation_has_its_own_action_id_derived_from_its_number_alone() -> None:
    actions = {action_of(operation) for operation in Operation}
    assert len(actions) == len(Operation)
    assert id_bytes(action_of(Operation.START))[6:8] == bytes([0x70, 0x00])
    assert action_of(Operation.START) == action_of(Operation.START)


def test_a_leaf_is_the_sha256_of_its_domains_tag_then_each_field_as_its_tag_and_bytes() -> None:
    wall = issue_id()
    made = leaf(
        Domain.COMMAND,
        [f_id(wall), f_time(5), f_leaf(bytes(32)), f_int(-2), f_flag(True), f_text("é"), f_bytes(b"\x01\x02"), f_absent()],
    )
    by_hand = (
        bytes([0x14])
        + b"\x01" + id_bytes(wall)
        + b"\x02" + struct.pack(">q", 5)
        + b"\x03" + bytes(32)
        + b"\x04" + struct.pack(">q", -2)
        + b"\x05\x01"
        + b"\x06" + struct.pack(">I", 2) + "é".encode("utf-8")
        + b"\x07" + struct.pack(">I", 2) + b"\x01\x02"
        + b"\x08"
    )
    assert made == hashlib.sha256(by_hand).digest()


def test_numbers_that_do_not_fit_their_width_are_refused() -> None:
    assert i64(2**63 - 1) == bytes([0x7F]) + bytes([0xFF]) * 7
    for number in (2**63, -(2**63) - 1):
        with pytest.raises(NumberOutOfRange):
            i64(number)
    with pytest.raises(NumberOutOfRange):
        Put().count(-1)


def test_base64_is_read_whole_and_the_secret_keys_form_is_the_url_form_without_padding() -> None:
    assert from_base64(to_base64(b"\xfb\xff\x00")) == b"\xfb\xff\x00"
    for bad in ["abc", "a===", "ab=c", "a b=", "-_8="]:
        with pytest.raises(Base64Malformed):
            from_base64(bad)
    assert from_base64url_unpadded("-_8") == b"\xfb\xff"
    for bad in ["-_8=", "+/8", "-_9", "a"]:
        with pytest.raises(Base64Malformed):
            from_base64url_unpadded(bad)


def test_every_value_is_its_type_number_and_its_bytes_and_decodes_back() -> None:
    values: list[FactValue] = [TimeValue(-5), AmountValue(500), YesNoValue(True), YesNoValue(False), TextValue("é"), BytesValue(b"\x00\x01"), NumberValue(7), DecimalValue(1250, 2)]
    assert [fact_type_number(each) for each in values] == [1, 2, 3, 3, 4, 5, 6, 7]
    assert encode_value(DecimalValue(1250, 2)) == struct.pack(">qq", 1250, 2)
    assert encode_value(YesNoValue(True)) == b"\x01"
    for each in values:
        assert decode_value(fact_type_number(each), encode_value(each)) == each
    for number, content in [(1, b"\x00"), (3, b"\x02"), (3, b""), (7, bytes(8)), (4, b"\xff"), (9, b"")]:
        with pytest.raises(ValueMalformed):
            decode_value(number, content)


def test_a_key_is_ed25519_its_signature_verifies_under_its_public_half_only_and_it_never_shows_its_secret() -> None:
    key = OriginKey(bytes([7]) * 32)
    other = OriginKey(bytes([8]) * 32)
    signature = key.sign(b"message")
    assert len(signature) == 64
    assert key.sign(b"message") == signature, "Ed25519 is deterministic"
    Ed25519PublicKey.from_public_bytes(key.public_bytes).verify(signature, b"message")
    with pytest.raises(InvalidSignature):
        Ed25519PublicKey.from_public_bytes(other.public_bytes).verify(signature, b"message")
    assert "redacted" in repr(key)
    assert "07" not in repr(key)
    with pytest.raises(SecretNotThirtyTwoBytes):
        OriginKey(bytes(31))


def signer() -> Signer:
    place = Place(PROJECT_WALL, issue_id(), issue_id(), issue_id())
    return Signer(OriginKey(bytes([9]) * 32), place)


def test_a_proof_is_the_signature_over_the_leaf_of_the_claim_and_the_key_that_signs_it() -> None:
    one = signer()
    received = one.proof(hashlib.sha256(b"x").digest())
    assert received.claim.organization == PROJECT_WALL
    assert received.key == one.place.key_id
    assert received.claim.agent == one.place.agent
    Ed25519PublicKey.from_public_bytes(one.key.public_bytes).verify(received.signature, message(received.claim, received.key))
    again = one.proof(hashlib.sha256(b"x").digest())
    assert again.claim.id != received.claim.id and again.claim.action != received.claim.action
    claim_id, action = issue_id(), issue_id()
    assert one.proof_of_claim(claim_id, action, bytes(32)) == one.proof_of_claim(claim_id, action, bytes(32))


def test_a_command_calls_exactly_one_operation_none_and_several_are_refused_by_name() -> None:
    nothing = empty_content("nothing")
    assert used(nothing) == []
    with pytest.raises(NoSingleOperation):
        called(nothing)
    attribute = issue_id()
    both = Content(
        transaction=issue_id(),
        reason="both",
        changes=(Change(issue_id(), (FactAsk(attribute, TextValue("a"), "assert"), FactAsk(attribute, TextValue("a"), "retract"))),),
    )
    assert used(both) == [Operation.STATE, Operation.RETRACT]
    with pytest.raises(NoSingleOperation):
        called(both)


def test_a_commands_hash_covers_every_field_so_a_change_of_any_one_is_a_change_of_the_hash() -> None:
    unit, measure, attribute = issue_id(), issue_id(), issue_id()
    base = Content(
        transaction=issue_id(),
        reason="starts",
        starts=(Start(unit, Sides(True, False), KindVersion("Note", 1), attribute, (FactAsk(attribute, NumberValue(1), "assert"),)),),
    )
    variants = [
        Content(transaction=base.transaction, reason="other", starts=base.starts),
        Content(transaction=issue_id(), reason=base.reason, starts=base.starts),
        Content(transaction=base.transaction, reason=base.reason, starts=(Start(unit, Sides(True, True), KindVersion("Note", 1), attribute, base.starts[0].facts),)),
        Content(transaction=base.transaction, reason=base.reason, starts=(Start(unit, Sides(True, False), KindVersion("Note", 2), attribute, base.starts[0].facts),)),
        Content(transaction=base.transaction, reason=base.reason, starts=(Start(unit, Sides(True, False), KindVersion("Note", 1), attribute, (FactAsk(attribute, NumberValue(2), "assert"),)),)),
        Content(transaction=base.transaction, reason=base.reason, starts=base.starts, transfers=(Transfer(measure, 1, unit, unit),)),
    ]
    hashes = {command_hash(base)} | {command_hash(each) for each in variants}
    assert len(hashes) == len(variants) + 1


def test_a_signed_commands_bytes_hold_its_claim_whole_and_the_proof_is_over_its_hash() -> None:
    one = signer()
    attribute = issue_id()
    content = Content(
        transaction=issue_id(),
        reason="states",
        changes=(Change(issue_id(), (FactAsk(attribute, TextValue("hello"), "assert"),)),),
    )
    claim = issue_id()
    first = sign_command_under(one, content, claim)
    second = sign_command_under(one, content, claim)
    assert first.data == second.data
    assert first.operation == Operation.STATE
    received = one.prove_command_under(claim, command_hash(content), action_of(Operation.STATE))
    assert encode(content, received) == first.data
    assert id_bytes(claim) in first.data and b"hello" in first.data
    Ed25519PublicKey.from_public_bytes(one.key.public_bytes).verify(received.signature, message(received.claim, received.key))


def test_the_facts_an_act_carries_a_version_by_are_the_six_the_engine_states_in_its_order_and_a_move_adds_the_declaring_act() -> None:
    version = CarriedVersion(PROJECT_WALL, "Note", 3, 1, b"\x01\x02\x03\x04")
    declared = carried_facts(Declared(), version)
    assert [each.attribute for each in declared] == [ACT, PROJECT, NAME, VERSION, CLASS, BODY]
    assert [each.value for each in declared] == [NumberValue(1), BytesValue(id_bytes(PROJECT_WALL)), TextValue("Note"), NumberValue(3), NumberValue(1), BytesValue(b"\x01\x02\x03\x04")]
    moved = carried_facts(Moved(b"\x09\x09"), version)
    assert len(moved) == 7 and moved[0].value == NumberValue(2)
    assert moved[6] == ActFactAsk(DECLARING, BytesValue(b"\x09\x09"))
    content = Content(transaction=issue_id(), reason="declares", action_facts=tuple(declared))
    assert used(content) == [Operation.DECLARE]
    assert called(content) == Operation.DECLARE
    assert command_hash(content) != command_hash(empty_content("declares"))


def test_a_fact_name_is_one_id_in_one_project_and_a_malformed_name_is_refused() -> None:
    price = attribute_of(PROJECT_WALL, "price")
    assert attribute_of(PROJECT_WALL, "price") == price
    assert attribute_of(PROJECT_WALL, "stock") != price
    assert attribute_of(issue_id(), "price") != price
    assert price[14] == "7"
    for bad in ["", "Price", "1price", "pri ce", "price-1", "a" * 65, "é"]:
        with pytest.raises(FactNameMalformed):
            attribute_of(PROJECT_WALL, bad)
    attribute_of(PROJECT_WALL, "a" * 64)


def test_the_exact_reader_keeps_a_64_bit_whole_number_whole_and_refuses_what_the_file_does_not_take() -> None:
    assert parse_exact('{"a":[9223372036854775807,-9223372036854775808,0,"x",true,null]}') == {"a": [9223372036854775807, -9223372036854775808, 0, "x", True, None]}
    for bad in ["1.5", "1e3", "01", "[1,]", '{"a":1,"a":2}', "{", '"open', "1 2", "-", "NaN"]:
        with pytest.raises(ExactJsonUnreadable):
            parse_exact(bad)


def file_of(facts: list[str]) -> str:
    return '{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[' + ",".join(facts) + "]}]}"


STATUS = '{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter","space"],"choices":{"only":["published","draft"]}}}'
PRICE = '{"name":"price","sensitive":false,"required":false,"limits":{"type":"amount","least":0,"most":9223372036854775807}}'


def test_the_definitions_make_each_facts_declaration_the_names_attribute_the_need_and_the_limits_by_type() -> None:
    defined = compile_definitions(PROJECT_WALL, file_of([STATUS, PRICE]))
    assert [each.attribute for each in defined.declarations] == [attribute_of(PROJECT_WALL, "status"), attribute_of(PROJECT_WALL, "price")]
    status, price = defined.declarations
    assert status == FactDeclaration(attribute_of(PROJECT_WALL, "status"), TextLimits(1, 40, (TextClass.LETTER, TextClass.SPACE), ("published", "draft")), "required")
    assert price.need == "optional"
    assert [(kind.name, [fact.name for fact in kind.facts]) for kind in defined.kinds] == [("Note", ["status", "price"])]


def test_a_name_two_kinds_write_is_one_declaration_when_their_limits_agree_and_refused_when_they_differ() -> None:
    def second(fact: str) -> str:
        return '{"name":"Task","atom":"entity","access":"open","state":"status","first":"todo","steps":[],"facts":[' + fact + "]}"

    head = '{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[' + PRICE + "]},"
    assert len(compile_definitions(PROJECT_WALL, head + second(PRICE) + "]}").declarations) == 1
    with pytest.raises(DefinitionsUnreadable, match="other limits or another need"):
        compile_definitions(PROJECT_WALL, head + second(PRICE.replace("9223372036854775807", "100")) + "]}")


def test_every_limits_type_is_read_and_a_file_the_sdk_cannot_read_is_refused_naming_the_field() -> None:
    types = [
        '{"type":"time","earliest":0,"latest":100}',
        '{"type":"yes_no","low":0,"high":1}',
        '{"type":"bytes","shortest":0,"longest":8}',
        '{"type":"number","least":-5,"most":5}',
        '{"type":"decimal","scale":2,"least":0,"most":100000}',
        '{"type":"text","shortest":0,"longest":9,"format":["digit","punctuation"],"choices":"any"}',
    ]
    facts = ['{"name":"f' + str(at) + '","sensitive":true,"required":false,"limits":' + limits + "}" for at, limits in enumerate(types)]
    defined = compile_definitions(PROJECT_WALL, file_of(facts))
    assert [type(each.limits).__name__ for each in defined.declarations] == ["TimeLimits", "YesNoLimits", "BytesLimits", "NumberLimits", "DecimalLimits", "TextLimits"]
    refused = [
        (file_of(['{"name":"a","sensitive":false,"required":false,"limits":{"type":"colour"}}']), "kinds[0].facts[0].limits.type"),
        (file_of(['{"name":"a","sensitive":false,"required":false,"limits":{"type":"yes_no","low":0,"high":2}}']), "kinds[0].facts[0].limits"),
        (file_of(['{"name":"a","sensitive":false,"required":"yes","limits":{"type":"bytes","shortest":0,"longest":1}}']), "required"),
        ('{"kinds":{}}', "file.kinds"),
        ("[]", "file"),
    ]
    for text, field in refused:
        with pytest.raises(DefinitionsUnreadable) as failure:
            compile_definitions(PROJECT_WALL, text)
        assert field in failure.value.field, field


def text_declaration(allowed: tuple[str, ...] | None) -> FactDeclaration:
    return FactDeclaration(attribute_of(PROJECT_WALL, "status"), TextLimits(0, 9, (TextClass.LETTER,), allowed), "optional")


def stored(declaration: FactDeclaration) -> bytes:
    put = Put()
    put_declaration(put, declaration)
    return put.done()


def test_a_texts_allowed_values_are_part_of_its_declaration_in_the_engines_order_each_once() -> None:
    def hashed(declaration: FactDeclaration) -> list[object]:
        return [vars(each) for each in declaration_fields(declaration)]

    assert hashed(text_declaration(("b", "a"))) == hashed(text_declaration(("a", "b")))
    assert hashed(text_declaration(("a", "a", "b"))) == hashed(text_declaration(("a", "b")))
    assert hashed(text_declaration(("a", "b"))) != hashed(text_declaration(None))
    assert stored(text_declaration(("b", "a"))) == stored(text_declaration(("a", "b")))
    assert stored(text_declaration(("a",))) != stored(text_declaration(None))
    tail = stored(text_declaration(("é", "a")))[-(8 + 8 + (8 + 1) + (8 + 2)) :]
    assert tail == struct.pack(">QQQ", 2, 2, 1) + b"a" + struct.pack(">Q", 2) + "é".encode("utf-8")
