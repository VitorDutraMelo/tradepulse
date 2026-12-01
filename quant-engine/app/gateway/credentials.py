"""Where the IQ Option PRACTICE credentials come from.

Two sources, in this order:

1. the backend terminal's environment variables ``IQ_OPTION_DEMO_EMAIL`` and
   ``IQ_OPTION_DEMO_PASSWORD`` (both must be set);
2. the operating system's credential store, through ``keyring``. On Windows
   this is always the Windows Credential Manager (``WinVaultKeyring``),
   protected by the user's Windows login. The owner saves the credentials once
   with ``python -m app.cli.manage_iq_option_credentials set``.

``IQ_OPTION_CREDENTIAL_STORE=off`` disables the store (tests, replay).

Only secure system stores are accepted: plaintext or "null" keyring backends
are refused. Values are never logged, printed or returned by this module's
``describe`` helpers; callers must add them to the redaction list.
"""

from __future__ import annotations

import sys
from dataclasses import dataclass
from typing import Literal, Protocol

SERVICE_NAME = "TradePulse IQ Option PRACTICE"
EMAIL_ENTRY = "IQ_OPTION_DEMO_EMAIL"
PASSWORD_ENTRY = "IQ_OPTION_DEMO_PASSWORD"
STORE_SWITCH = "IQ_OPTION_CREDENTIAL_STORE"

# Secure system stores only. Anything else (keyrings.alt plaintext files,
# keyring's "fail"/"null" backends, chainers of unknown content) is refused.
SECURE_BACKENDS = {
    "keyring.backends.Windows.WinVaultKeyring": "Windows Credential Manager",
    "keyring.backends.macOS.Keyring": "macOS Keychain",
    "keyring.backends.SecretService.Keyring": "Secret Service",
    "keyring.backends.libsecret.Keyring": "libsecret",
}

CredentialSource = Literal["environment", "credential_store", "missing"]


class CredentialStore(Protocol):
    """The subset of a keyring backend used here."""

    def get_password(self, service: str, username: str) -> str | None: ...

    def set_password(self, service: str, username: str, password: str) -> None: ...

    def delete_password(self, service: str, username: str) -> None: ...


class CredentialStoreUnavailableError(RuntimeError):
    code = "CREDENTIAL_STORE_UNAVAILABLE"


@dataclass(frozen=True, slots=True)
class StoreHandle:
    store: CredentialStore
    name: str


@dataclass(frozen=True, slots=True)
class ResolvedCredentials:
    email: str
    password: str
    source: CredentialSource
    store_name: str | None = None
    # Safe, value-free reason when the store could not be used.
    store_issue: str | None = None

    def __repr__(self) -> str:  # never expose values in tracebacks or logs
        return (
            f"ResolvedCredentials(source={self.source!r}, store_name={self.store_name!r}, "
            f"store_issue={self.store_issue!r})"
        )

    @property
    def secrets(self) -> tuple[str, ...]:
        return tuple(value for value in (self.email.strip(), self.password.strip()) if value)

    def describe(self) -> dict[str, object]:
        """Value-free description, safe to log."""

        return {
            "source": self.source,
            "store": self.store_name,
            "storeIssue": self.store_issue,
        }


def _qualified_name(backend: object) -> str:
    kind = type(backend)
    return f"{kind.__module__}.{kind.__qualname__}"


def system_store() -> StoreHandle:
    """Return the secure system credential store or raise.

    On Windows the Credential Manager backend is chosen explicitly, so no
    keyring configuration file or environment variable can redirect it.
    """

    try:
        import keyring
    except ImportError as error:
        raise CredentialStoreUnavailableError("KEYRING_NOT_INSTALLED") from error

    if sys.platform == "win32":
        from keyring.backends.Windows import WinVaultKeyring

        backend: object = WinVaultKeyring()
    else:
        backend = keyring.get_keyring()

    name = SECURE_BACKENDS.get(_qualified_name(backend))

    if name is None:
        raise CredentialStoreUnavailableError("NO_SECURE_CREDENTIAL_STORE")

    return StoreHandle(store=backend, name=name)  # type: ignore[arg-type]


def store_enabled(env: dict[str, str]) -> bool:
    return env.get(STORE_SWITCH, "auto").strip().lower() not in {"off", "0", "false", "no"}


def resolve_credentials(
    env: dict[str, str],
    store_factory=system_store,
) -> ResolvedCredentials:
    email = env.get(EMAIL_ENTRY, "")
    password = env.get(PASSWORD_ENTRY, "")

    if email.strip() and password.strip():
        return ResolvedCredentials(email=email, password=password, source="environment")

    if not store_enabled(env):
        return ResolvedCredentials(
            email="", password="", source="missing", store_issue="CREDENTIAL_STORE_DISABLED"
        )

    try:
        handle = store_factory()
        stored_email = handle.store.get_password(SERVICE_NAME, EMAIL_ENTRY) or ""
        stored_password = handle.store.get_password(SERVICE_NAME, PASSWORD_ENTRY) or ""
    except CredentialStoreUnavailableError as error:
        return ResolvedCredentials(email="", password="", source="missing", store_issue=str(error))
    except Exception as error:  # never propagate a message that might hold data
        return ResolvedCredentials(
            email="",
            password="",
            source="missing",
            store_issue=f"CREDENTIAL_STORE_ERROR:{type(error).__name__}",
        )

    if stored_email.strip() and stored_password.strip():
        return ResolvedCredentials(
            email=stored_email,
            password=stored_password,
            source="credential_store",
            store_name=handle.name,
        )

    return ResolvedCredentials(
        email="",
        password="",
        source="missing",
        store_name=handle.name,
        store_issue="CREDENTIALS_NOT_STORED",
    )
