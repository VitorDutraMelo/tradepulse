"""Save, check or remove the IQ Option PRACTICE credentials in the system store.

On Windows the store is the Windows Credential Manager. This command never
connects to IQ Option and never prints a credential: input is read with
``getpass`` (nothing is echoed) and the output only says whether each entry
exists.

    python -m app.cli.manage_iq_option_credentials set
    python -m app.cli.manage_iq_option_credentials status
    python -m app.cli.manage_iq_option_credentials delete
"""

from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
from collections.abc import Callable, Sequence

from app.gateway.credentials import (
    EMAIL_ENTRY,
    PASSWORD_ENTRY,
    SERVICE_NAME,
    CredentialStoreUnavailableError,
    StoreHandle,
    system_store,
)

EXIT_STORE_UNAVAILABLE = 5
EXIT_INVALID_INPUT = 2


def _write(stream, payload: dict[str, object]) -> None:
    stream.write(json.dumps(payload, ensure_ascii=False) + "\n")
    stream.flush()


def _status(handle: StoreHandle, env: dict[str, str]) -> dict[str, object]:
    def stored(entry: str) -> bool:
        return bool((handle.store.get_password(SERVICE_NAME, entry) or "").strip())

    return {
        "store": handle.name,
        "service": SERVICE_NAME,
        "emailStored": stored(EMAIL_ENTRY),
        "passwordStored": stored(PASSWORD_ENTRY),
        # Environment variables in this terminal take precedence over the store.
        "environmentOverride": bool(
            env.get(EMAIL_ENTRY, "").strip() and env.get(PASSWORD_ENTRY, "").strip()
        ),
    }


def main(
    argv: Sequence[str] | None = None,
    *,
    env: dict[str, str] | None = None,
    store_factory: Callable[[], StoreHandle] = system_store,
    prompt: Callable[[str], str] = getpass.getpass,
    out=None,
) -> int:
    out = out or sys.stdout
    environment = dict(os.environ if env is None else env)
    arguments_parser = argparse.ArgumentParser(
        description="IQ Option PRACTICE credentials in the system credential store "
        "(Windows Credential Manager). Never connects to IQ Option."
    )
    arguments_parser.add_argument("action", choices=("set", "status", "delete"))
    arguments = arguments_parser.parse_args(argv)

    try:
        handle = store_factory()
    except CredentialStoreUnavailableError as error:
        _write(out, {"ok": False, "error": {"code": error.code, "reason": str(error)}})
        return EXIT_STORE_UNAVAILABLE

    if arguments.action == "status":
        _write(out, {"ok": True, **_status(handle, environment)})
        return 0

    if arguments.action == "delete":
        removed = []
        for entry in (EMAIL_ENTRY, PASSWORD_ENTRY):
            if handle.store.get_password(SERVICE_NAME, entry) is not None:
                handle.store.delete_password(SERVICE_NAME, entry)
                removed.append(entry)
        _write(out, {"ok": True, "removed": removed, **_status(handle, environment)})
        return 0

    # set: nothing typed is echoed or printed.
    email = prompt("E-mail da conta IQ Option (PRACTICE) [oculto]: ").strip()
    password = prompt("Senha [oculta]: ")
    confirmation = prompt("Confirme a senha [oculta]: ")

    problem = None
    if "@" not in email or len(email) < 5 or any(character.isspace() for character in email):
        problem = "EMAIL_INVALID"
    elif not password.strip():
        problem = "PASSWORD_EMPTY"
    elif password != confirmation:
        problem = "PASSWORD_CONFIRMATION_MISMATCH"

    if problem is not None:
        _write(out, {"ok": False, "error": {"code": problem}})
        return EXIT_INVALID_INPUT

    handle.store.set_password(SERVICE_NAME, EMAIL_ENTRY, email)
    handle.store.set_password(SERVICE_NAME, PASSWORD_ENTRY, password)
    _write(out, {"ok": True, "saved": True, **_status(handle, environment)})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
