from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
target = root.parent / "readlater-todo-v1.1.0.zip"
release_files = [
    "manifest.json",
    "background.js",
    "storage.js",
    "content.js",
    "popup.js",
    "popup.css",
    "sidepanel.html",
    "options.html",
    "options.js",
    "_locales/en/messages.json",
    "_locales/zh_CN/messages.json",
    "icons/icon16.png",
    "icons/icon48.png",
    "icons/icon128.png",
]

for relative in release_files:
    source = root / relative
    if not source.is_file():
        raise FileNotFoundError(source)

with ZipFile(target, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
    for relative in release_files:
        archive.write(root / relative, relative)

with ZipFile(target, "r") as archive:
    assert archive.testzip() is None, "ZIP CRC 校验失败"
    assert archive.namelist() == release_files, "发布包文件清单或目录结构不符"
    manifest = json.loads(archive.read("manifest.json").decode("utf-8"))
    assert manifest["version"] == "1.1.0"
    assert manifest["manifest_version"] == 3
    for relative in release_files:
        assert archive.read(relative) == (root / relative).read_bytes(), f"文件内容不一致：{relative}"

result = {
    "path": str(target),
    "version": manifest["version"],
    "fileCount": len(release_files),
    "sizeBytes": target.stat().st_size,
    "sha256": sha256(target.read_bytes()).hexdigest(),
    "crcValid": True,
    "contentsMatchSources": True,
    "files": release_files,
}
print(json.dumps(result, ensure_ascii=False, indent=2))
