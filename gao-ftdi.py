"""Temporarily lend FT2232 interface A to an explicitly requested GAO session."""
import os
from pathlib import Path
import signal
import subprocess
import sys

import usb.core
import usb.util


def run():
    bus, address, tty, lib, tool, *args = sys.argv[1:]
    if Path(tool).name not in ("gao_sh", "gao_analyzer") or not os.path.isabs(tool):
        raise ValueError("仅允许 GAO 采集工具")
    dev = usb.core.find(idVendor=0x0403, idProduct=0x6010, bus=int(bus), address=int(address))
    if dev is None:
        raise RuntimeError("下载器连接已改变，请重新检测")
    sysfs = Path("/sys/class/tty", tty, "device").resolve().parent
    if not sysfs.name.endswith(":1.0") or not tty.startswith("ttyUSB") or not tty[6:].isdigit():
        raise RuntimeError("未找到 FT2232 的 A 通道")
    for name, value in (("busnum", bus), ("devnum", address)):
        if (sysfs.parent / name).read_text().strip() != value:
            raise RuntimeError("下载器地址已改变，请重新检测")
    if (sysfs / "driver").resolve().name != "ftdi_sio":
        raise RuntimeError("A 通道驱动已改变，请重新检测")
    ret = subprocess.run(["/usr/bin/fuser", "/dev/" + tty], capture_output=True, timeout=3)
    if ret.returncode != 1 or ret.stderr or ret.stdout:
        raise RuntimeError("串口正在使用或无法确认占用情况，请关闭 " + tty + " 后重试")
    child = None

    def stop(signum, frame):
        if child is not None:
            child.terminate()
            signal.alarm(3)
        else:
            raise InterruptedError("取消连接")

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGALRM, lambda *_: child.kill() if child else None)
    try:
        dev.detach_kernel_driver(0)
        env = {**os.environ, "LD_LIBRARY_PATH": lib}
        child = subprocess.Popen([tool, *args], env=env, stdin=subprocess.DEVNULL)
        print("HDL_GAO_PID=" + str(child.pid), flush=True)
        code = child.wait()
        # Closing a detached analyzer via the window manager may send SIGTERM.
        return 0 if Path(tool).name == "gao_analyzer" and code == -signal.SIGTERM else code
    finally:
        signal.alarm(0)
        try:
            if not dev.is_kernel_driver_active(0):
                dev.attach_kernel_driver(0)
        except usb.core.USBError as exc:
            print("无法恢复 A 通道串口，请检查连接并重新插拔下载器。", exc, file=sys.stderr)
        usb.util.dispose_resources(dev)


if __name__ == "__main__":
    try:
        sys.exit(run())
    except Exception as exc:
        sys.exit(str(exc))
