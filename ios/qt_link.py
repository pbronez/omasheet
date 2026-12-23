#!/usr/bin/env python3
"""Name the static Qt plugins and QML modules the app needs, for the linker.

    qt_link.py QTDIR HOSTQT OUTDIR QML...

Writes OUTDIR/imports.cpp (Q_IMPORT_PLUGIN lines), link.rsp (a linker response
file made of the plugins' .prl files) and includes.txt (header folders). This
is what qt_add_executable does in CMake; Cargo has nobody to do it.
"""
import json
import os
import subprocess
import sys

qt, host, out, *qml = sys.argv[1:]
os.makedirs(out, exist_ok=True)

# Plugins no QML import names: the platform, and SVG pictures for the plots.
FIXED = [("platforms", "qios", "QIOSIntegrationPlugin"),
         ("imageformats", "qsvg", "QSvgPlugin")]

scan = json.loads(subprocess.check_output(
    [f"{host}/libexec/qmlimportscanner", "-qmlFiles", *qml, "-importPath", f"{qt}/qml"]))
plugins = [(f"{qt}/plugins/{d}/lib{n}", c) for d, n, c in FIXED]
missing = []
for m in scan:
    if "plugin" not in m:
        if m.get("type") == "module" and "path" not in m:
            missing.append(m["name"])
        continue
    plugins.append((f"{m['path']}/lib{m['plugin']}", m["classname"]))

args, seen = [], set()


def add(arg):
    if arg not in seen:
        seen.add(arg)
        args.append(arg)


def expand(s):
    for name, path in (("QT_INSTALL_LIBS", "lib"), ("QT_INSTALL_PLUGINS", "plugins"),
                       ("QT_INSTALL_QML", "qml"), ("QT_INSTALL_PREFIX", "")):
        s = s.replace(f"$$[{name}]", f"{qt}/{path}".rstrip("/"))
    return s


for base, _ in plugins:
    add(base + ".a")
    for line in open(base + ".prl"):
        if not line.startswith("QMAKE_PRL_LIBS ="):
            continue
        words = expand(line.split("=", 1)[1]).split()
        i = 0
        while i < len(words):
            if words[i] in ("-framework", "-weak_framework"):
                add(f"{words[i]} {words[i + 1]}")
                i += 2
            else:
                add(words[i])
                i += 1

# The entry point: UIApplicationMain first, then main() on a stack of its own.
entry = f"{qt}/lib/libQt6EntryPoint.a"
if os.path.exists(entry):
    add(entry)
add("-Wl,-e,_qt_main_wrapper")

with open(f"{out}/imports.cpp", "w") as f:
    f.write("#include <QtPlugin>\n")
    for _, c in dict.fromkeys(plugins):
        f.write(f"Q_IMPORT_PLUGIN({c})\n")
with open(f"{out}/link.rsp", "w") as f:
    f.write("\n".join(args) + "\n")
with open(f"{out}/includes.txt", "w") as f:
    for m in ("QtCore", "QtGui"):
        framework = f"{qt}/lib/{m}.framework/Headers"
        f.write((framework if os.path.isdir(framework) else f"{qt}/include/{m}") + "\n")
    f.write(f"{qt}/include\n")
print(f"{len(plugins)} plugins, {len(args)} link arguments; not found: {missing or 'none'}")
