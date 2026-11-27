import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const venv = path.join(root, '.venv');
const requirements = path.join(root, 'workers', 'requirements.txt');
const venvPython = process.platform === 'win32'
    ? path.join(venv, 'Scripts', 'python.exe')
    : path.join(venv, 'bin', 'python');

const run = (command, args) => {
    try {
        return spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 300_000 });
    } catch (error) {
        return { status: null, error, stdout: '', stderr: String(error.message || error) };
    }
};

const basePython = () => {
    const configured = process.env.UTILITY_PYTHON;
    if (configured && fs.existsSync(configured)) return configured;
    for (const name of ['python3', 'python']) {
        const probe = run(name, ['--version']);
        if (probe.status === 0) return name;
    }
    return null;
};

const REQUIRED = 'import pymupdf, PIL, docx, pyzipper';
const OPTIONAL = [
    'import os',
    'from pathlib import Path',
    'root = os.environ.get("SystemRoot")',
    'dll = Path(root) / "System32" / "archiveint.dll" if root else None',
    'if dll and dll.is_file():',
    '    os.environ["LIBARCHIVE"] = str(dll)',
    'import libarchive'
].join('\n');

function report(status, message) {
    const prefix = status === 'ok' ? '[python-setup]' : '[python-setup] WARNING:';
    console.log(`${prefix} ${message}`);
}

if (!fs.existsSync(requirements)) {
    report('warn', `${path.relative(root, requirements)} is missing; utility jobs will be unavailable.`);
    process.exit(0);
}

const python = basePython();
if (!python) {
    report('warn', 'No Python interpreter found. Music, media, groups and the dashboard still work; utility jobs will report a missing dependency.');
    process.exit(0);
}

let interpreter = fs.existsSync(venvPython) ? venvPython : null;
if (!interpreter) {
    const created = run(python, ['-m', 'venv', venv]);
    if (created.status !== 0) {
        report('warn', `Could not create an isolated environment in .venv: ${String(created.stderr || '').trim().slice(-200)}`);
        process.exit(0);
    }
    interpreter = venvPython;
}

if (!fs.existsSync(interpreter)) {
    report('warn', `The environment was created but ${interpreter} is missing.`);
    process.exit(0);
}

if (run(interpreter, ['-B', '-c', REQUIRED]).status === 0) {
    report('ok', 'Worker dependencies are already installed.');
} else {
    report('ok', `Installing worker dependencies from ${path.relative(root, requirements)}…`);
    const installed = run(interpreter, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-cache-dir', '-r', requirements]);
    if (installed.status !== 0) {
        report('warn', `Dependency installation failed: ${String(installed.stderr || '').trim().slice(-300)}`);
        report('warn', 'Utility jobs will report a missing dependency. The bot itself will still start.');
        process.exit(0);
    }
}

if (run(interpreter, ['-B', '-c', REQUIRED]).status !== 0) {
    report('warn', 'Required Python modules still cannot be imported after installation. Utility jobs will fail clearly.');
} else {
    report('ok', 'Required worker dependencies verified.');
}

if (run(interpreter, ['-B', '-c', OPTIONAL]).status === 0) {
    report('ok', 'libarchive binding is importable; verify that the native library loads before using 7Z or RAR.');
} else {
    report('warn', 'libarchive is unavailable; 7Z and RAR operations will report the missing dependency.');
}
