"""Copy the job worker from a Core checkout into vendor/worker as compiled Python.

Usage: python3.13 scripts/vendor-worker.py ../core

Core is a private repository, so builds of this app use this copy and need no access to it.
The copy holds the committed files of the checkout's HEAD. Bytecode works only with the Python
minor version that made it, which must match the one in scripts/bundle-worker.js.
"""
import compileall
import gzip
import hashlib
import io
import json
import py_compile
import subprocess
import sys
import tarfile
import tempfile
import tomllib
from pathlib import Path

PYTHON = "3.13"
PACKAGE = "blasto_node"
OUT = Path(__file__).resolve().parents[1] / "vendor/worker"


def main(core):
    if "%d.%d" % sys.version_info[:2] != PYTHON:
        raise SystemExit(f"Run this with Python {PYTHON}")

    def git(*args):
        return subprocess.run(["git", "-C", core, *args], check=True, stdout=subprocess.PIPE).stdout

    commit = git("rev-parse", "HEAD").decode().strip()
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        with tarfile.open(fileobj=io.BytesIO(git("archive", "HEAD", PACKAGE, "pyproject.toml", "LICENSE"))) as source:
            source.extractall(root, filter="data")
        project = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf8"))
        package = root / PACKAGE
        # Core's setup.py makes the same module from its web pages. The worker does not start without it.
        pages = sorted(package.glob("*.js"))
        if pages:
            (package / "_pages.py").write_text("".join(
                f"{page.stem} = {page.read_text(encoding='utf8').split('`')[1]!r}\n" for page in pages), encoding="utf8")
        # Tracebacks name the module without the folder of the computer that compiled it.
        if not compileall.compile_dir(package, quiet=1, legacy=True, stripdir=tmp,
                                      invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH):
            raise SystemExit("The worker does not compile")
        files = [*package.rglob("*.pyc"), root / "LICENSE"]
        for pattern in project["tool"]["setuptools"]["package-data"][PACKAGE]:
            files += package.glob(pattern)
        archive = io.BytesIO()
        with gzip.GzipFile(fileobj=archive, mode="wb", mtime=0) as zipped, tarfile.open(fileobj=zipped, mode="w") as out:
            for file in sorted(files):
                name = file.relative_to(root).as_posix()
                info = tarfile.TarInfo(PACKAGE + "/LICENSE" if name == "LICENSE" else name)
                data = file.read_bytes()
                info.size = len(data)
                out.addfile(info, io.BytesIO(data))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "blasto-node.tar.gz").write_bytes(archive.getvalue())
    (OUT / "worker.json").write_text(json.dumps({
        "version": project["project"]["version"],
        "commit": commit,
        "python": PYTHON,
        "dependencies": project["project"]["dependencies"],
        "sha256": hashlib.sha256(archive.getvalue()).hexdigest(),
    }, indent=2) + "\n")
    print(f"Vendored {project['project']['version']} from {commit}, {len(files)} files")


if __name__ == "__main__":
    main(*sys.argv[1:])
