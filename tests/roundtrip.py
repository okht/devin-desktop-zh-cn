"""Exercise the Windows installer only against disposable copies of original files."""

import argparse
import os
import shutil
import sys
import tempfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import devin_zh


def checked_copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def check_state(install, field):
    for row in install.entries:
        if devin_zh.digest(install.path(row)) != row[field]:
            raise AssertionError((field, row["path"]))


def exercise(stock, root):
    app, extensions, data = root / "Devin/resources/app", root / "extensions", root / "profile"
    for row in stock.entries:
        if row["original"]:
            src = stock.path(row)
            if devin_zh.digest(src) != row["original"]:
                raise ValueError("Expected stock file: " + str(src))
            dest = extensions if row["type"] == "editor" else app
            checked_copy(src, devin_zh.under(dest, row["path"]))
    for name in ("out/nls.keys.json", "out/nls.messages.json"):
        checked_copy(stock.app / name, app / name)
    pack = extensions / stock.pack["path"]
    checked_copy(stock.pack_path.parent.parent / "package.json", pack.parent.parent / "package.json")
    install = devin_zh.Installation(argparse.Namespace(app=app, extensions=extensions, user_data=data))
    if not all(p.resolve().is_relative_to(root) for p in [install.app, install.data, install.extensions, install.backups]):
        raise RuntimeError("Test escaped its temporary directory")
    check_state(install, "original")
    # A foreign change must be rejected before the installer changes any other file.
    target = install.app / install.release["host"]
    original = target.read_bytes()
    try:
        target.write_bytes(b"foreign edit")
        before = install.states()
        try:
            install.change("apply")
        except ValueError as error:
            if install.release["host"] not in str(error):
                raise
        else:
            raise AssertionError("An unknown file was overwritten")
        if before != install.states():
            raise AssertionError("A rejected install changed other files")
    finally:
        target.write_bytes(original)
    atomic = devin_zh.atomic
    writes = 0

    def fail_once(path, contents):
        nonlocal writes
        if path.is_relative_to(app):
            writes += 1
            if writes == 8:
                raise OSError("injected write failure")
        atomic(path, contents)

    with devin_zh.lock(install.backups):
        with mock.patch.object(devin_zh, "atomic", fail_once):
            try:
                install.change("apply")
            except OSError as error:
                if str(error) != "injected write failure":
                    raise
            else:
                raise AssertionError("Fault injection did not run")
        check_state(install, "original")
        install.change("apply")
        check_state(install, "localized")
        registered = devin_zh.read_json(install.registry_file)["zh-cn"]["translations"]["vscode"]
        if Path(registered) != pack:
            raise AssertionError("Wrong language pack registration")
        stamp = target.stat().st_mtime_ns
        install.change("apply")
        check_state(install, "localized")
        if target.stat().st_mtime_ns != stamp:
            raise AssertionError("Repeated apply rewrote the localized host")
        install.change("restore")
        check_state(install, "original")
        install.change("restore")
        check_state(install, "original")
    print(install.release["appVersion"], "passed foreign-edit refusal, rollback, apply twice and restore twice.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, required=True)
    parser.add_argument("--extensions", type=Path, required=True)
    parser.add_argument("--scratch", type=Path)
    args = parser.parse_args()
    args.user_data = None
    source = devin_zh.Installation(args)
    with tempfile.TemporaryDirectory(dir=args.scratch, prefix="devin-zh-test-") as directory:
        root = Path(directory).resolve()
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": str(root / "local"), "APPDATA": str(root / "roaming"),
                                         "USERPROFILE": str(root / "user")}):
            exercise(source, root)


if __name__ == "__main__":
    main()
