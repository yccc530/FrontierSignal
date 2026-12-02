"""Install the pinned EN -> ZH reading model on explicit request."""

import argparse
import hashlib
import shutil
import tempfile
import zipfile
from pathlib import Path
from urllib.request import urlopen

URL = "https://argos-net.com/v1/translate-en_zh-1_9.argosmodel"
SHA256 = "433e7c4f034d87fbe2353161e05f18646d7999452f801a4e1f0378522b9850ab"
ROOT = Path(__file__).resolve().parents[1] / ".runtime" / "translation"
FILES = (
    "metadata.json",
    "README.md",
    "sentencepiece.model",
    "model/config.json",
    "model/shared_vocabulary.json",
    "model/model.bin",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Use an already downloaded package")
    args = parser.parse_args()
    destination = ROOT / "en-zh-1.9"
    if destination.is_dir():
        if all((destination / name).is_file() for name in FILES):
            print(f"Already installed at {destination}")
            return
        raise SystemExit(f"Incomplete installation at {destination}")
    ROOT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as temporary:
        workspace = Path(temporary)
        archive = args.archive or workspace / "package.zip"
        if not args.archive:
            with urlopen(URL, timeout=90) as response, archive.open("wb") as output:
                shutil.copyfileobj(response, output)
        with archive.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != SHA256:
                raise SystemExit("Translation package digest mismatch")
        content = workspace / "content"
        with zipfile.ZipFile(archive) as package:
            for name in FILES:
                target = content / name
                target.parent.mkdir(parents=True, exist_ok=True)
                with package.open(f"translate-en_zh-1_9/{name}") as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
        content.rename(destination)
    print(f"Installed OPUS-MT English to Chinese at {destination}")


if __name__ == "__main__":
    main()
