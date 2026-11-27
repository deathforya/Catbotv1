"""Bound the combined memory of the worker and its native child processes."""
import ctypes as c
from ctypes import wintypes as w


def apply():
    class Basic(c.Structure):
        _fields_ = [("ProcessTime",c.c_int64),("JobTime",c.c_int64),("LimitFlags",w.DWORD),
                    ("MinWorkingSet",c.c_size_t),("MaxWorkingSet",c.c_size_t),("ActiveProcessLimit",w.DWORD),
                    ("Affinity",c.c_size_t),("PriorityClass",w.DWORD),("SchedulingClass",w.DWORD)]

    class Extended(c.Structure):
        _fields_ = [("BasicLimitInformation",Basic),("IoInfo",c.c_uint64 * 6),
                    ("ProcessMemoryLimit",c.c_size_t),("JobMemoryLimit",c.c_size_t),
                    ("PeakProcessMemoryUsed",c.c_size_t),("PeakJobMemoryUsed",c.c_size_t)]

    kernel = c.WinDLL("kernel32",use_last_error=True)
    kernel.CreateJobObjectW.argtypes = [c.c_void_p,w.LPCWSTR]
    kernel.CreateJobObjectW.restype = w.HANDLE
    kernel.SetInformationJobObject.argtypes = [w.HANDLE,c.c_int,c.c_void_p,w.DWORD]
    kernel.AssignProcessToJobObject.argtypes = [w.HANDLE,w.HANDLE]
    job = kernel.CreateJobObjectW(None,None)
    config = Extended()
    config.BasicLimitInformation.LimitFlags = 0x200 | 0x2000  # job memory, kill descendants on close
    config.JobMemoryLimit = 1536 * 1024**2
    if not job or not kernel.SetInformationJobObject(job,9,c.byref(config),c.sizeof(config)):
        raise c.WinError(c.get_last_error())
    if not kernel.AssignProcessToJobObject(job,w.HANDLE(-1)):
        raise c.WinError(c.get_last_error())
    # The OS closes this process-owned handle on worker exit.
