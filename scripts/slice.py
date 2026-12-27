#!/usr/bin/env python3
"""Bambu Studio の CLI で、A1 mini・PLA Basic 用にスライスする（検証用）。
使い方: BAMBU=/Applications/BambuStudio.app python3 scripts/slice.py 出力フォルダ a.stl b.stl ...
設定を変えるときは SET=enable_support=1,support_type=tree(auto) のように渡す。
CLI は設定の継承をたどらず温度などが既定値に落ちるので、先に1つにまとめてから渡す。"""
import json, os, pathlib, subprocess, sys, tempfile

app = pathlib.Path(os.environ.get('BAMBU', '/Applications/BambuStudio.app')) / 'Contents'
extra = dict(kv.split('=', 1) for kv in os.environ.get('SET', '').split(',') if kv)
base = app / 'Resources/profiles/BBL'

def flat(kind, name):
    j = json.loads((base / kind / f'{name}.json').read_text())
    parent = j.get('inherits')
    merged = {**(flat(kind, parent) if parent else {}), **j}
    for inc in j.get('include', []):
        merged = {**flat(kind, inc), **merged}
    return merged

out = pathlib.Path(sys.argv[1]).resolve(); out.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    paths = []
    for kind, name in [('machine', 'Bambu Lab A1 mini 0.4 nozzle'), ('process', '0.20mm Standard @BBL A1M'), ('filament', 'Bambu PLA Basic @BBL A1M')]:
        p = pathlib.Path(tmp) / f'{kind}.json'
        p.write_text(json.dumps({**flat(kind, name), **(extra if kind == 'process' else {}), 'from': 'system'})); paths.append(str(p))
    for stl in map(pathlib.Path, sys.argv[2:]):
        r = subprocess.run([str(app / 'MacOS/BambuStudio'), '--datadir', tmp + '/data', '--load-settings', f'{paths[0]};{paths[1]}',
                            '--load-filaments', paths[2], '--arrange', '1', '--slice', '0', '--export-3mf', f'{stl.stem}.gcode.3mf',
                            '--outputdir', tmp, str(stl.resolve())], capture_output=True, text=True)
        f = pathlib.Path(tmp) / f'{stl.stem}.gcode.3mf'
        if f.exists(): (out / f.name).write_bytes(f.read_bytes()); print('OK', f.name)
        else: print('NG', stl.name, (r.stdout + r.stderr)[-400:])
