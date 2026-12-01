"""Credential sources: environment, then the system store (Windows Credential Manager).

Only in-memory fake stores are used; nothing connects to IQ Option and the
real Windows Credential Manager is never touched.
"""

import importlib.util
import io
import json
import sys

import pytest

from app.cli import manage_iq_option_credentials as manage
from app.gateway import credentials as module
from app.gateway.credentials import (
    EMAIL_ENTRY,
    PASSWORD_ENTRY,
    SERVICE_NAME,
    CredentialStoreUnavailableError,
    StoreHandle,
    resolve_credentials,
    system_store,
)

EMAIL = "owner@example.com"
PASSWORD = "Str0ng-pass-XYZ"


class MemoryStore:
    def __init__(self, values=None):
        self.values = dict(values or {})
        self.reads = 0

    def get_password(self, service, username):
        self.reads += 1
        return self.values.get((service, username))

    def set_password(self, service, username, password):
        self.values[(service, username)] = password

    def delete_password(self, service, username):
        del self.values[(service, username)]


def stored(email=EMAIL, password=PASSWORD):
    return MemoryStore(
        {(SERVICE_NAME, EMAIL_ENTRY): email, (SERVICE_NAME, PASSWORD_ENTRY): password}
    )


def factory_for(store):
    return lambda: StoreHandle(store=store, name="Windows Credential Manager")


# ------------------------------------------------------------- resolution


def test_environment_variables_take_precedence_and_skip_the_store() -> None:
    store = stored("other@example.com", "other-pass")
    result = resolve_credentials(
        {EMAIL_ENTRY: EMAIL, PASSWORD_ENTRY: PASSWORD}, factory_for(store)
    )
    assert (result.email, result.password, result.source) == (EMAIL, PASSWORD, "environment")
    assert store.reads == 0


def test_store_is_used_when_the_environment_is_empty() -> None:
    result = resolve_credentials({}, factory_for(stored()))
    assert (result.email, result.password) == (EMAIL, PASSWORD)
    assert result.source == "credential_store"
    assert result.store_name == "Windows Credential Manager"
    assert set(result.secrets) == {EMAIL, PASSWORD}


def test_partial_environment_falls_back_to_the_store() -> None:
    result = resolve_credentials({EMAIL_ENTRY: EMAIL}, factory_for(stored()))
    assert result.source == "credential_store"


def test_values_never_appear_in_repr_or_description() -> None:
    result = resolve_credentials({}, factory_for(stored()))
    text = repr(result) + json.dumps(result.describe()) + str(result)
    assert EMAIL not in text and PASSWORD not in text


def test_store_can_be_disabled() -> None:
    store = stored()
    result = resolve_credentials({"IQ_OPTION_CREDENTIAL_STORE": "off"}, factory_for(store))
    assert result.source == "missing" and result.store_issue == "CREDENTIAL_STORE_DISABLED"
    assert store.reads == 0


def test_missing_entries_are_reported_without_values() -> None:
    result = resolve_credentials({}, factory_for(MemoryStore({(SERVICE_NAME, EMAIL_ENTRY): EMAIL})))
    assert result.source == "missing" and result.store_issue == "CREDENTIALS_NOT_STORED"
    assert (result.email, result.password) == ("", "")


def test_store_errors_never_leak_their_message() -> None:
    class Broken(MemoryStore):
        def get_password(self, service, username):
            raise OSError(f"cannot read {PASSWORD}")

    result = resolve_credentials({}, factory_for(Broken()))
    assert result.source == "missing"
    assert result.store_issue == "CREDENTIAL_STORE_ERROR:OSError"
    assert PASSWORD not in repr(result) + json.dumps(result.describe())


def test_unavailable_store_is_reported() -> None:
    def unavailable():
        raise CredentialStoreUnavailableError("KEYRING_NOT_INSTALLED")

    result = resolve_credentials({}, unavailable)
    assert result.source == "missing" and result.store_issue == "KEYRING_NOT_INSTALLED"


# ---------------------------------------------------------- system store


def test_system_store_without_keyring_is_unavailable(monkeypatch) -> None:
    monkeypatch.setitem(sys.modules, "keyring", None)
    with pytest.raises(CredentialStoreUnavailableError, match="KEYRING_NOT_INSTALLED"):
        system_store()


keyring_installed = importlib.util.find_spec("keyring") is not None


@pytest.mark.skipif(not keyring_installed, reason="keyring not installed")
def test_system_store_refuses_insecure_backends(monkeypatch) -> None:
    import keyring
    from keyring.backends import fail

    monkeypatch.setattr(module.sys, "platform", "linux")
    monkeypatch.setattr(keyring, "get_keyring", lambda: fail.Keyring())
    with pytest.raises(CredentialStoreUnavailableError, match="NO_SECURE_CREDENTIAL_STORE"):
        system_store()


@pytest.mark.skipif(not keyring_installed, reason="keyring not installed")
def test_system_store_on_windows_is_the_credential_manager(monkeypatch) -> None:
    import keyring

    monkeypatch.setattr(module.sys, "platform", "win32")
    # A redirected default keyring must not matter on Windows.
    monkeypatch.setattr(keyring, "get_keyring", lambda: pytest.fail("must not be used"))
    handle = system_store()
    assert type(handle.store).__name__ == "WinVaultKeyring"
    assert handle.name == "Windows Credential Manager"


# -------------------------------------------------------------- worker


def test_worker_reads_the_store_and_logs_only_the_source() -> None:
    from app.gateway.worker import build_worker

    logs = io.StringIO()
    worker = build_worker({}, logs, store_factory=factory_for(stored()))
    status = worker.session.snapshot()

    assert status["credentialsConfigured"] is True
    assert status["state"] == "DISCONNECTED"  # built only: no login attempted
    assert worker.session.counters.login_attempts == 0
    text = logs.getvalue()
    assert '"source": "credential_store"' in text
    assert EMAIL not in text and PASSWORD not in text


def test_worker_without_any_credential_stays_missing() -> None:
    from app.gateway.worker import build_worker

    worker = build_worker(
        {"IQ_OPTION_CREDENTIAL_STORE": "off"}, io.StringIO(), store_factory=factory_for(stored())
    )
    assert worker.session.snapshot()["credentialsConfigured"] is False


# ------------------------------------------------------------ manage CLI


def run_manage(action, store, answers=(), env=None):
    out = io.StringIO()
    replies = iter(answers)
    prompts = []

    def prompt(text):
        prompts.append(text)
        return next(replies)

    code = manage.main(
        [action], env=env or {}, store_factory=factory_for(store), prompt=prompt, out=out
    )
    return code, json.loads(out.getvalue()), out.getvalue(), prompts


def test_set_saves_both_entries_and_prints_no_value() -> None:
    store = MemoryStore()
    code, result, text, prompts = run_manage("set", store, (EMAIL, PASSWORD, PASSWORD))

    assert code == 0 and result["saved"] is True
    assert result["emailStored"] and result["passwordStored"]
    assert store.values[(SERVICE_NAME, EMAIL_ENTRY)] == EMAIL
    assert store.values[(SERVICE_NAME, PASSWORD_ENTRY)] == PASSWORD
    assert EMAIL not in text and PASSWORD not in text
    assert len(prompts) == 3


@pytest.mark.parametrize(
    ("answers", "code"),
    [
        (("not-an-email", PASSWORD, PASSWORD), "EMAIL_INVALID"),
        ((EMAIL, "  ", "  "), "PASSWORD_EMPTY"),
        ((EMAIL, PASSWORD, PASSWORD + "x"), "PASSWORD_CONFIRMATION_MISMATCH"),
    ],
)
def test_set_rejects_invalid_input_and_stores_nothing(answers, code) -> None:
    store = MemoryStore()
    exit_code, result, text, _ = run_manage("set", store, answers)
    assert exit_code == manage.EXIT_INVALID_INPUT and result["error"]["code"] == code
    assert store.values == {}
    assert PASSWORD not in text


def test_status_reports_presence_only() -> None:
    code, result, text, prompts = run_manage("status", stored())
    assert code == 0 and prompts == []
    assert result["emailStored"] and result["passwordStored"]
    assert result["environmentOverride"] is False
    assert EMAIL not in text and PASSWORD not in text


def test_status_flags_an_environment_override() -> None:
    _, result, _, _ = run_manage(
        "status", stored(), env={EMAIL_ENTRY: "a@b.cd", PASSWORD_ENTRY: "x"}
    )
    assert result["environmentOverride"] is True


def test_delete_removes_both_entries() -> None:
    store = stored()
    code, result, _, _ = run_manage("delete", store)
    assert code == 0 and store.values == {}
    assert result["removed"] == [EMAIL_ENTRY, PASSWORD_ENTRY]
    assert not result["emailStored"] and not result["passwordStored"]


def test_manage_reports_an_unavailable_store() -> None:
    def unavailable():
        raise CredentialStoreUnavailableError("NO_SECURE_CREDENTIAL_STORE")

    out = io.StringIO()
    code = manage.main(["status"], env={}, store_factory=unavailable, out=out)
    assert code == manage.EXIT_STORE_UNAVAILABLE
    assert json.loads(out.getvalue())["error"]["reason"] == "NO_SECURE_CREDENTIAL_STORE"


def test_manage_cli_never_imports_the_iq_transport() -> None:
    source = open(manage.__file__, encoding="utf-8").read()
    assert "transport" not in source and "IqSession" not in source and "iqoptionapi" not in source


# -------------------------------------------------------- history collector


def test_collector_uses_the_store_and_logs_no_value(tmp_path, capsys) -> None:
    from app.cli import collect_iq_option_history as collector

    received = []

    def session_factory(user, secret, log):
        received.append((user, secret))
        raise SystemExit(0)  # stop before any page is requested

    with pytest.raises(SystemExit):
        collector.main(
            [
                "--symbol", "GBPUSD-OTC", "--timeframe", "5m", "--mode", "measure-depth",
                "--end", "2026-11-30T12:00:00Z", "--work-dir", str(tmp_path),
                "--i-authorize-real-iq-option-read",
            ],
            env={},
            session_factory=session_factory,
            store_factory=factory_for(stored()),
        )

    output = capsys.readouterr()
    assert received == [(EMAIL, PASSWORD)]
    assert '"source": "credential_store"' in output.err
    assert EMAIL not in output.err + output.out and PASSWORD not in output.err + output.out


def test_collector_without_flag_never_reads_the_store(tmp_path) -> None:
    from app.cli import collect_iq_option_history as collector

    store = stored()
    code = collector.main(
        [
            "--symbol", "GBPUSD-OTC", "--timeframe", "5m", "--mode", "measure-depth",
            "--end", "2026-11-30T12:00:00Z", "--work-dir", str(tmp_path),
        ],
        env={},
        store_factory=factory_for(store),
    )
    assert code == collector.EXIT_BLOCKED and store.reads == 0
