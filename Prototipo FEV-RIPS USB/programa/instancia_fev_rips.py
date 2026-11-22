import msvcrt
import os
from pathlib import Path
from typing import BinaryIO


class PrototypeAlreadyRunningError(RuntimeError):
    """Raised when another Prototipo FEV-RIPS server owns the instance lock."""


class PrototypeInstanceLock:
    def __init__(self, lock_file: Path, pid_file: Path) -> None:
        self.lock_file = Path(lock_file)
        self.pid_file = Path(pid_file)
        self._handle: BinaryIO | None = None
        self._pid = os.getpid()

    def acquire(self) -> None:
        if self._handle is not None:
            return
        self.lock_file.parent.mkdir(parents=True, exist_ok=True)
        descriptor = os.open(self.lock_file, os.O_RDWR | os.O_CREAT)
        handle = os.fdopen(descriptor, "r+b", buffering=0)
        try:
            handle.seek(0, os.SEEK_END)
            if handle.tell() == 0:
                handle.write(b"0")
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            handle.close()
            raise PrototypeAlreadyRunningError(
                "Prototipo FEV-RIPS ya se está ejecutando en este computador."
            ) from exc

        self._handle = handle
        self.pid_file.write_text(f"{self._pid}\n", encoding="ascii")

    def release(self) -> None:
        handle = self._handle
        if handle is None:
            return
        try:
            try:
                current_pid = int(self.pid_file.read_text(encoding="ascii").strip())
            except (OSError, ValueError):
                current_pid = None
            if current_pid == self._pid:
                self.pid_file.unlink(missing_ok=True)
        finally:
            try:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            finally:
                handle.close()
                self._handle = None

    def __enter__(self) -> "PrototypeInstanceLock":
        self.acquire()
        return self

    def __exit__(self, _exc_type, _exc_value, _traceback) -> None:
        self.release()
