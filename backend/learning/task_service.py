"""Durable local jobs. Isolated worker owns CV/FFmpeg; cancellation kills only its tree."""
from __future__ import annotations
import json
import os
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4
from . import library_db as db
from .data_contract import dataset_name

KINDS={'scan','validate','analyze','train','backup','restore'}


def enqueue(kind, name, payload):
    if kind not in KINDS: raise ValueError('未知任务')
    name=dataset_name(name);db.ensure_dataset(name)
    job=uuid4().hex;now=time.time()
    with db.connect() as conn:
        conn.execute('BEGIN IMMEDIATE')
        if conn.execute("SELECT 1 FROM tasks WHERE status IN ('queued','running') AND dataset=?",(name,)).fetchone():
            raise ValueError('该样本库已有任务，请等待完成或取消')
        conn.execute('INSERT INTO tasks(id,kind,dataset,payload,status,created,updated) VALUES(?,?,?,?,?,?,?)',
                     (job,kind,name,db.dump(payload),'queued',now,now))
    return {'ok':True,'taskId':job}


def cancel(job):
    with db.connect() as conn:
        conn.execute("UPDATE tasks SET cancel_requested=1,updated=? WHERE id=? AND status IN ('queued','running')",(time.time(),job))
        conn.execute("UPDATE tasks SET status='canceled',message='排队任务已取消' WHERE id=? AND status='queued'",(job,))
    return {'ok':True}


def retry(job):
    with db.connect() as conn:
        row=conn.execute('SELECT * FROM tasks WHERE id=?',(job,)).fetchone()
    if not row or row['status'] not in ('failed','canceled','interrupted'): raise ValueError('仅失败、取消或中断任务可重试')
    return enqueue(row['kind'],row['dataset'],json.loads(row['payload']))


@contextmanager
def worker_lock():
    file=(db.base_dir()/'learning-worker.lock').open('a+b')
    try:
        if file.tell()==0:file.write(b'0');file.flush()
        file.seek(0)
        if os.name=='nt':
            import msvcrt
            msvcrt.locking(file.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(file,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield
    finally:
        file.close() # OS releases lock even after a forced termination.


def recover():
    # Caller must own the worker lock: another live worker must never be recovered.
    with db.connect() as conn:
        conn.execute("UPDATE tasks SET status=CASE WHEN cancel_requested=1 THEN 'canceled' ELSE 'interrupted' END, message='任务中断，原模型未被未完成结果替换；可重试',updated=? WHERE status='running'",(time.time(),))
        conn.execute("UPDATE tasks SET status='canceled',message='排队任务已取消',updated=? WHERE status='queued' AND cancel_requested=1",(time.time(),))


def claim():
    with db.connect() as conn:
        conn.execute('BEGIN IMMEDIATE')
        row=conn.execute("SELECT * FROM tasks WHERE status='queued' AND cancel_requested=0 ORDER BY created LIMIT 1").fetchone()
        if row:
            conn.execute("UPDATE tasks SET status='running',message='正在准备',updated=? WHERE id=?",(time.time(),row['id']))
            return dict(row)
    return None


def kill_own_tree():
    if os.name=='nt':
        subprocess.run(['taskkill.exe','/PID',str(os.getpid()),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                       creationflags=subprocess.CREATE_NO_WINDOW)
    else:
        import signal
        os.killpg(os.getpid(),signal.SIGKILL)
    os._exit(130)


def worker_main(ffmpeg):
    db.initialize()
    if os.environ.get('FS_TASK_DEBUG')=='1':
        import faulthandler
        diagnostic=(db.base_dir()/'worker-debug.log').open('a',encoding='utf-8')
        faulthandler.enable(diagnostic)
        faulthandler.dump_traceback_later(15,repeat=True,file=diagnostic)
    active=[None]
    def parent_watch():
        # Never hold a blocking Windows CRT stdin lock while NumPy loads its DLLs.
        # Poll pipe liveness through Win32; no reads or writes to the user's console.
        if os.name=='nt':
            import ctypes
            import msvcrt
            kernel=ctypes.WinDLL('kernel32',use_last_error=True)
            peek=kernel.PeekNamedPipe
            peek.argtypes=[ctypes.c_void_p,ctypes.c_void_p,ctypes.c_ulong,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p]
            peek.restype=ctypes.c_int
            handle=msvcrt.get_osfhandle(sys.stdin.fileno())
            while True:
                if not peek(handle,None,0,None,None,None):kill_own_tree()
                time.sleep(.25)
        else:
            import select
            while True:
                ready,_,_=select.select([sys.stdin.fileno()],[],[],.25)
                if ready and not os.read(sys.stdin.fileno(),1):kill_own_tree()
    def cancel_watch():
        while True:
            time.sleep(.25)
            if active[0]:
                with db.connect() as conn:
                    row=conn.execute('SELECT status,cancel_requested FROM tasks WHERE id=?',(active[0],)).fetchone()
                if row and row['status']=='running' and row['cancel_requested']:kill_own_tree()
    try:
        with worker_lock():
            recover()
            threading.Thread(target=parent_watch,daemon=True).start()
            threading.Thread(target=cancel_watch,daemon=True).start()
            while job:=claim():
                active[0]=job['id'];last=[0.0]
                def progress(value, message):
                    now=time.monotonic()
                    if now-last[0]<.25:return
                    last[0]=now
                    with db.connect() as conn:
                        conn.execute("UPDATE tasks SET progress=?,message=?,updated=? WHERE id=? AND status='running'",
                            (min(.99,max(0,float(value))),message,time.time(),job['id']))
                try:
                    result=execute(job,ffmpeg,progress)
                    if isinstance(result.get('examples'),list):result['examples']=len(result['examples'])
                    with db.connect() as conn:
                        conn.execute("UPDATE tasks SET status='succeeded',progress=1,message='完成',result=?,updated=? WHERE id=? AND status IN ('running','succeeded')",
                            (db.dump(result),time.time(),job['id']))
                except Exception as error:
                    with db.connect() as conn:
                        conn.execute("UPDATE tasks SET status=CASE WHEN cancel_requested=1 THEN 'canceled' ELSE 'failed' END,error=?,message='任务结束，旧模型保持不变',updated=? WHERE id=? AND status='running'",
                            (str(error),time.time(),job['id']))
                finally:active[0]=None
    except OSError: return # Another backend's worker already owns this local library.


def execute(job, ffmpeg, progress):
    from .training_dataset import scan_directory,validate_dataset
    from .training_service import train_dataset
    from .library_backup import backup,restore
    name=job['dataset'];p=json.loads(job['payload']);kind=job['kind'];task_id=job['id']
    if kind=='scan': return scan_directory(name,p['directory'],progress,task_id)
    if kind=='validate': return validate_dataset(name,progress,task_id)
    if kind in ('analyze','train'):return train_dataset(name,ffmpeg,progress,task_id,analyze_only=kind=='analyze')
    if kind=='backup':return backup(name,p['file'],progress)
    if kind=='restore':return restore(p['file'],progress,task_id)
    raise ValueError('未知任务')


class TaskSupervisor:
    def __init__(self,ffmpeg,python_executable=None):
        self.ffmpeg=ffmpeg; self.python_executable=python_executable or sys.executable
        self.closed=threading.Event();self.child=None
        db.initialize()
        self.thread=threading.Thread(target=self.run,daemon=True);self.thread.start()

    def run(self):
        first=True
        while not self.closed.is_set():
            try:
                if self.child and self.child.poll() is not None:
                    self.child.stdin.close();self.child=None
                with db.connect() as conn:
                    needed=conn.execute("SELECT 1 FROM tasks WHERE status IN ('running','queued') LIMIT 1").fetchone()
                if not self.child and (first or needed):
                    first=False
                    args=[self.python_executable]
                    if not getattr(sys,'frozen',False):args.append(str(Path(__file__).resolve().parents[1]/'main.py'))
                    args+=['--learning-worker','--ffmpeg',self.ffmpeg]
                    self.child=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                        creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0,start_new_session=os.name!='nt')
            except Exception as error:
                # Fail visibly instead of leaving a non-starting task queued forever.
                with db.connect() as conn:
                    conn.execute("UPDATE tasks SET status='failed',error=?,message='无法启动任务进程',updated=? WHERE status='queued'",
                                 (str(error),time.time()))
                time.sleep(1)
            self.closed.wait(.5)

    def close(self):
        self.closed.set();self.thread.join(timeout=3)
        if self.child and self.child.stdin:self.child.stdin.close()


def request(action,payload):
    name=str(payload.get('datasetName') or 'default')
    if action=='catalog':return db.catalog(name,int(payload.get('offset',0)),int(payload.get('limit',50)))
    if action=='create':db.ensure_dataset(name);return {'ok':True}
    if action=='submit':return enqueue(str(payload['kind']),name,payload)
    if action=='cancel':return cancel(payload['taskId'])
    if action=='retry':return retry(payload['taskId'])
    if action=='split':db.set_split(payload['videoHash'],payload['split']);return {'ok':True}
    if action=='remove':
        from .training_dataset import remove_example
        remove_example(name,payload['exampleId']);return {'ok':True}
    raise ValueError('未知学习操作')
