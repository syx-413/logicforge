"""Open the native IP dialog or select a captured waveform in a newly launched process.

The public Linux CLI doesn't expose CoreGen as a separate program. Only invoke
named accessibility actions in the requested PID. Never send global input,
confirm generation, accept warnings or press any programming/capture controls.
"""
import os
import sys
import time

import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi as A, GLib

A.set_timeout(650, 1200)
PID = int(sys.argv[1])
MODE = sys.argv[2]
DEADLINE = time.monotonic() + 19


def children(node):
    for i in range(min(node.get_child_count(), 100)):
        child = node.get_child_at_index(i)
        if child is not None:
            yield child


def find(node, predicate, levels):
    if predicate(node):
        return node
    if levels and node.get_role() not in (A.Role.TREE, A.Role.TABLE, A.Role.LIST,
                                          A.Role.MENU_BAR, A.Role.POPUP_MENU):
        for child in children(node):
            result = find(child, predicate, levels - 1)
            if result:
                return result
    return None


def wait(query):
    context = GLib.MainContext.default()
    while time.monotonic() < DEADLINE:
        os.kill(PID, 0)
        while context.pending():
            context.iteration(False)
        try:
            result = query()
            if result:
                return result
        except GLib.Error:
            pass  # a Qt splash screen or widget can disappear mid-query
        time.sleep(.15)
    raise TimeoutError("未定位到高云窗口控件")


def application():
    for app in children(A.get_desktop(0)):
        try:
            if app.get_process_id() == PID:
                return app
        except GLib.Error:
            continue


def ready(node):
    state = node.get_state_set()
    return state.contains(A.StateType.SHOWING) and state.contains(A.StateType.ENABLED)


def activate(node, modal=False):
    if node.get_process_id() != PID or not ready(node):
        raise RuntimeError("窗口状态已改变")
    try:
        if not node.do_action(0):
            raise RuntimeError("无法执行窗口操作")
    except GLib.Error:
        if not modal:
            raise
        # Qt modal dialogs can defer the accessibility reply until dismissal.
        # The caller checks for the expected dialog before continuing.


def toolbar(frame, names):
    for bar in children(frame):
        if bar.get_role() == A.Role.TOOL_BAR:
            for button in children(bar):
                if button.get_name() in names and ready(button):
                    return button


def open_file(app, button, file, ipc):
    if not os.path.isabs(file) or not os.path.isfile(file) or not file.lower().endswith(".ipc" if ipc else ".gprj"):
        raise ValueError("文件路径无效")
    titles = ("Select IP Config file", "选择IP配置文件") if ipc else ("Open File", "打开文件")
    activate(button, modal=True)
    dialog = wait(lambda: next((x for x in children(app) if x.get_role() == A.Role.DIALOG
                                and x.get_name() in titles and ready(x)), None))
    entry = wait(lambda: next((x for x in children(dialog) if x.get_role() == A.Role.TEXT and
                               x.get_name().startswith(("File name", "文件名")) and ready(x)), None))
    if not entry.set_text_contents(file):
        raise RuntimeError("无法填写文件名")
    button = wait(lambda: find(dialog, lambda x: x.get_role() == A.Role.PUSH_BUTTON and
                              x.get_name() in ("Open", "打开", "打开(O)") and ready(x), 3))
    if A.Text.get_text(entry, 0, -1) != file:
        raise RuntimeError("文件名已改变")
    activate(button, modal=True)


def main():
    app = wait(application)
    if MODE == "wave":
        tab = wait(lambda: find(app, lambda x: x.get_role() == A.Role.PAGE_TAB and
                                x.get_name().lower() == "core 0" and ready(x), 6))
        activate(tab)
        return
    frame = wait(lambda: next((x for x in children(app) if x.get_role() == A.Role.FRAME
                               and x.get_name().startswith("GOWIN FPGA Designer") and ready(x)), None))
    if MODE in ("project", "project-ip"):
        open_file(app, wait(lambda: toolbar(frame, ("Open", "打开(O)", "打开"))), sys.argv[3], False)
        wait(lambda: any(label in frame.get_name() for label in ("Design Summary", "设计摘要", "设计概要", "设计汇总")))
        if MODE == "project":
            return
    activate(wait(lambda: toolbar(frame, ("IP Core Generator",))))
    picker = wait(lambda: find(frame, lambda x: x.get_role() == A.Role.PUSH_BUTTON and
                               x.get_description() in ("Open IP config file", "打开IP配置文件") and ready(x), 8))
    if MODE == "ipc":
        open_file(app, picker, sys.argv[3], True)
        wait(lambda: any(x.get_name() == "IP Customization" and ready(x) for x in children(app)))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(str(exc))
