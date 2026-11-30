import argparse
import hashlib
import json
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'verification'
EXCLUDED = {'node_modules', 'build', '.gradle', '.git', 'verification', '__pycache__', 'out'}
ROOT_FILES = {'package.json', '.gitignore', 'LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.txt', 'SECURITY.md', 'CONTRIBUTING.md'}
ANDROID_FILES = {'.gitignore', 'build.gradle', 'settings.gradle', 'gradle.properties', 'gradlew', 'gradlew.bat'}


def included(file):
    rel = file.relative_to(ROOT)
    if any(part in EXCLUDED for part in rel.parts):
        return False
    if file.is_symlink():
        raise RuntimeError('Review symlink before archiving: ' + str(rel))
    if len(rel.parts) == 1:
        return rel.name in ROOT_FILES
    if rel.parts[0] in {'docs', '.github'}:
        return file.suffix in {'.md', '.yml'}
    if rel.parts[0] in {'web', 'scripts'}:
        return file.suffix in {'.html', '.css', '.js', '.mjs', '.json', '.py'}
    if rel.parts[0] == 'android':
        sub = rel.relative_to('android')
        if len(sub.parts) == 1:
            return sub.name in ANDROID_FILES
        if sub.as_posix() == 'app/build.gradle':
            return True
        if sub.parts[0] == 'gradle':
            return sub.as_posix() in {'gradle/APACHE-2.0.txt', 'gradle/wrapper/gradle-wrapper.jar', 'gradle/wrapper/gradle-wrapper.properties'}
        if sub.parts[0] == 'tests':
            return file.suffix == '.java'
        if sub.parts[:3] == ('app', 'src', 'main') and 'assets' not in sub.parts:
            return file.suffix in {'.java', '.xml'}
    return False


def main():
    OUT.mkdir(exist_ok=True)
    version = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['version']
    parser = argparse.ArgumentParser()
    parser.add_argument('--revision', type=int, default=0)
    options = parser.parse_args()
    if options.revision < 0:
        raise RuntimeError('Revision must be nonnegative')
    suffix = '-r' + str(options.revision) if options.revision else ''
    destination = OUT / ('home-hub-' + version + '-source-candidate' + suffix + '.zip')
    if destination.exists():
        raise RuntimeError('Refusing to overwrite source candidate')
    files = sorted(file for file in ROOT.rglob('*') if file.is_file() and included(file))
    manifest = []
    with zipfile.ZipFile(destination, 'x', zipfile.ZIP_DEFLATED) as archive:
        for file in files:
            relative = file.relative_to(ROOT).as_posix()
            data = file.read_bytes()
            archive.writestr('home-hub/' + relative, data)
            manifest.append({'path': relative, 'sha256': hashlib.sha256(data).hexdigest()})
        archive.writestr('home-hub/SOURCE_MANIFEST.json', json.dumps(manifest, indent=2) + '\n')
    print('Source candidate only; not published or certified release-ready.')
    print('Files:', len(manifest))
    print('SHA256:', hashlib.sha256(destination.read_bytes()).hexdigest())
    print('Archive:', destination)


if __name__ == '__main__':
    main()
