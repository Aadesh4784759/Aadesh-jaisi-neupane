import os
import filecmp
import subprocess
import shutil

repo_dir = 'temp_repo'
work_dir = '.'

excluded_files = {
    'public/sitemap.xml',
    'public/sitemap.txt',
    'public/robots.txt',
    'firestore.rules',
    'firebase-blueprint.json',
    'firebase-applet-config.json',
    'server.js',
    'generate_patch.py'
}

excluded_dirs = {
    'node_modules',
    'dist',
    '.git',
    '.aistudio',
    'temp_repo'
}

work_files = {}
for root, dirs, files in os.walk(work_dir):
    # Do not skip all dot dirs, only .git and .aistudio
    dirs[:] = [d for d in dirs if d not in excluded_dirs and not d.startswith('.git') and not d.startswith('.aistudio') and d != 'temp_repo']
    for file in files:
        full_path = os.path.join(root, file)
        rel_path = os.path.relpath(full_path, work_dir).replace(os.sep, '/')
        if rel_path.startswith('./'):
            rel_path = rel_path[2:]
        if rel_path in excluded_files:
            continue
        if '.env' in rel_path or rel_path.endswith('.log') or rel_path.endswith('.py'):
            continue
        work_files[rel_path] = full_path

repo_files = {}
for root, dirs, files in os.walk(repo_dir):
    dirs[:] = [d for d in dirs if d != '.git']
    for file in files:
        full_path = os.path.join(root, file)
        rel_path = os.path.relpath(full_path, repo_dir).replace(os.sep, '/')
        if rel_path.startswith('./'):
            rel_path = rel_path[2:]
        if rel_path in excluded_files:
            continue
        repo_files[rel_path] = full_path

added = []
modified = []
deleted = []

all_paths = set(work_files.keys()).union(set(repo_files.keys()))

for p in sorted(all_paths):
    if p in excluded_files:
        continue
    if any(ed in p.split('/') for ed in excluded_dirs):
        continue
    if '.env' in p or p.endswith('.log'):
        continue

    in_work = p in work_files
    in_repo = p in repo_files

    if in_work and not in_repo:
        added.append(p)
    elif not in_work and in_repo:
        deleted.append(p)
    else:
        if not filecmp.cmp(work_files[p], repo_files[p], shallow=False):
            modified.append(p)

print(f'Added: {len(added)}')
print(f'Modified: {len(modified)}')
print(f'Deleted: {len(deleted)}')

for p in added + modified:
    dest_path = os.path.join(repo_dir, p)
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    shutil.copy2(work_files[p], dest_path)

for p in deleted:
    dest_path = os.path.join(repo_dir, p)
    if os.path.exists(dest_path):
        os.remove(dest_path)

artifact_dir = '/.aistudio/artifacts/brain/88ff5984-29b9-44b0-9b14-9da3ab0ca07a'
os.makedirs(artifact_dir, exist_ok=True)
patch_path = os.path.join(artifact_dir, 'sync_patch.diff')

subprocess.run(['git', '-C', repo_dir, 'add', '-A'])
diff_res = subprocess.run(['git', '-C', repo_dir, 'diff', '--cached'], capture_output=True, text=True)

with open(patch_path, 'w') as f:
    f.write(diff_res.stdout)

print(f'Corrected Patch saved to {patch_path}')
print(f'Added files: {added}')
print(f'Modified files: {modified}')
print(f'Deleted files: {deleted}')
