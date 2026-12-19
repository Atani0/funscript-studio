"""Verify distributable archives contain code/runtime, not user source media."""
import json
import sys
import zipfile


def check(portable,source):
    for file,is_source in [(portable,False),(source,True)]:
        with zipfile.ZipFile(file) as archive:
            assert archive.testzip() is None, 'ZIP CRC failed'
            names=archive.namelist();root=names[0].split('/')[0]+'/'
            assert all(name.startswith(root) and '\\' not in name and '..' not in name.split('/') for name in names)
            assert len(names)==len({name.casefold() for name in names}), 'Duplicate ZIP entry'
            paths={name.removeprefix(root) for name in names}
            for rel in paths:
                if not rel or rel.endswith('/'):
                    continue
                parts=rel.lower().split('/')
                assert not any(p.startswith('.env') or p in {'.git','.venv','covers','preview-cache','generated','.npmrc'} for p in parts),rel
                assert 'data' not in parts or rel.startswith('resources/app/python/Lib/site-packages/cv2/data/'),rel
                assert not parts[-1].endswith(('.p12','.db-wal','.db-shm','.log','.bak','.mov','.mkv','.webm','.flv','.m4v','.avi','.jpeg','.jpg')),rel
                assert '.sqlite' not in parts[-1],rel
                assert not parts[-1].endswith('.zip') or rel=='resources/app/python/python312.zip',rel
                if is_source:
                    assert parts[0]!='python' and 'node_modules' not in parts,rel
                if rel.startswith('resources/app/docs/'):
                    assert parts[-1] in {'个人版6.0操作说明.md','6.0媒体库与本地助手.md','learning-guide.html','third-party.md'},rel
                if '/bindings-cpp/prebuilds/' in rel:
                    assert '/win32-x64/' in rel,rel
            assert 'resources/default_app.asar' not in paths
            if not is_source:
                page=archive.read(root+'resources/app/dist-electron/preview.html')
                assert b'file://' not in page and b'onPreviewState' in page
                assert any('/bindings-cpp/prebuilds/win32-x64/' in rel and rel.endswith('.node') for rel in paths)
            else:
                assert {'AGENTS.md','scripts/build-preview-page.cjs','scripts/package-policy.cjs','tests/package_policy_test.cjs','.github/workflows/ci.yml'}.issubset(paths)
            assert not any(name.lower().endswith(('.mp4','.funscript','.sqlite3','.db','.pyc')) for name in paths)
            assert not any('/training_datasets/' in name or '/perception_outputs/' in name for name in paths)
            assert not any(name.lower().endswith(('/ffmpeg-static/install.js','/site-packages/bin/f2py.exe',
                '/site-packages/bin/numpy-config.exe','.pfx','.pem','.key','.fslearn.zip')) for name in paths)
            if not is_source:
                assert {'THIRD-PARTY.txt','resources/app/notices/Funscript-Studio.txt',
                        'resources/app/node_modules/ffmpeg-static/LICENSE'}.issubset(paths)
            required=(['tests/media_files_test.cjs','tests/shelf_test.py','src/ui/MediaLibrary.tsx',
                'src/ui/MediaRow.tsx','src/ui/library.css','src/app/media_catalog.ts','electron/media_files.ts',
                'backend/media_shelf.py','backend/library_agent.py','tests/ratings_test.py','docs/6.0媒体库与本地助手.md','docs/个人版6.0操作说明.md','backend/generation/script_audit.py','src/core/future_sources.ts','src/learning/ScriptRatings.tsx','backend/learning/ratings.py','backend/studio_assistant.py','electron/main.ts','electron/preload.ts','src/app/generation_service.ts','src/core/funscript_parser.ts',
                'src/learning/libraryTypes.ts','backend/learning/library_db.py','backend/learning/task_service.py','docs/learning-guide.html','package-lock.json'] if is_source else
                ['6.0媒体库与本地助手.txt','resources/app/dist-electron/media_files.js',
                 'resources/app/backend/media_shelf.py','resources/app/backend/library_agent.py','resources/app/backend/generation/script_audit.py','Funscript Studio.exe','resources/app/python/python.exe','resources/app/backend/learning/library_db.py',
                 'resources/app/backend/learning/task_service.py','resources/app/dist/index.html','resources/app/dist-electron/main.js',
                 'resources/app/node_modules/ffmpeg-static/ffmpeg.exe','个人版6.0操作说明.txt','resources/app/backend/studio_assistant.py','resources/app/backend/learning/ratings.py','resources/app/docs/learning-guide.html'])
            assert all(name in paths for name in required),str(set(required)-paths)
            package=json.loads(archive.read(root+('package.json' if is_source else 'resources/app/package.json')))
            assert package['version']=='6.0.0-personal.1'
            print(json.dumps({'archive':str(file),'entries':len(paths),'typescript':sum(p.endswith('.ts') for p in paths),
                'version':package['version'],'ok':True},ensure_ascii=False))


if __name__=='__main__':check(*sys.argv[1:])
